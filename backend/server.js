import dns from 'dns';
dns.setDefaultResultOrder('ipv4first'); // Forzar IPv4 (Railway no soporta IPv6)

// Fix SSL certificate verification for Google APIs in local development
if (process.env.NODE_ENV !== 'production') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
}

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { sequelize } from './src/config/database.js';
import { registrarError, ultimosErrores } from './src/utils/diagnostico.js';
import { encenderMedidor, medidor } from './src/utils/medicion.js';
import './src/models/index.js'; // Importar modelos y relaciones
import { iniciarCronJobs } from './src/utils/cronJobs.js';
import { ejecutarAutoMigracion } from './src/utils/autoMigrate.js';
import { verificarToken, esAdministrador, verificarTokenOpcional } from './src/middleware/auth.middleware.js';
import { avisarConfigAlArrancar, cerrarSiFalta, cerrarTerminalSiFalta, cuerpoSalud, puertaConector } from './src/utils/revisarConfig.js';
import crearPuertas, { PREFIJO_CONECTOR, errorCuerpoConector } from './src/routes/sistemas/index.js';
import { crearRutasCalidad, PREFIJO_CALIDAD } from './src/routes/calidad.routes.js';
import { crearRutasVistaUnica, PREFIJO_VISTA_UNICA } from './src/routes/vistaUnica.routes.js';

// Cargar variables de entorno solo en desarrollo
// En producción (Railway, Heroku), las variables están en process.env directamente
if (process.env.NODE_ENV !== 'production') {
    dotenv.config();
}

const app = express();
const PORT = process.env.PORT || 5000;

// La pantalla llama directo a Railway, que pone un proxy delante (A10 · PLA-02):
// confiar en ese único salto hace que req.ip sea la del cliente y no la del
// proxy. Sin esto, el límite de intentos al entrar contaría a todos como uno.
app.set('trust proxy', 1);

// 29-dic-2026 · Peticiones, tiempos, fallas y uso de la IA para el panel de Sistemas del Inicio. Antes de atender nada.
await encenderMedidor();
app.use(medidor.medir);

// Middlewares

// Lista de orígenes permitidos
const allowedOrigins = [
    'http://localhost:5173', // Desarrollo local
    'http://localhost:5174',
    'http://localhost:5175',
    'http://192.168.100.26:5173', // Acceso desde red local (móviles)
    'https://inventario-3-g.vercel.app', // Producción Vercel (explícito)
    // Dominio propio de Planta (el mismo proyecto de Vercel). Va aquí y no en FRONTEND_URL,
    // porque FRONTEND_URL arma los enlaces de los correos y avisos.
    'https://planta.3gvelarias.com',
];

// Agregar URL de producción si existe en env
if (process.env.FRONTEND_URL) {
    allowedOrigins.push(process.env.FRONTEND_URL);
    // Agregar también la versión con https
    if (process.env.FRONTEND_URL.startsWith('http://')) {
        allowedOrigins.push(process.env.FRONTEND_URL.replace('http://', 'https://'));
    }
}

console.log('🔒 CORS - Orígenes permitidos:', allowedOrigins);

app.use(cors({
    origin: function (origin, callback) {
        // Permite peticiones sin origen (ej: Postman, curl)
        if (!origin) {
            return callback(null, true);
        }

        // Permite si está en la lista explícita
        if (allowedOrigins.includes(origin)) {
            return callback(null, true);
        }

        // Permite cualquier URL de Vercel (*.vercel.app)
        if (origin.endsWith('.vercel.app')) {
            console.log('✅ CORS - Origen de Vercel permitido:', origin);
            return callback(null, true);
        }

        // Permite cualquier URL de Railway (*.railway.app) - para testing
        if (origin.endsWith('.railway.app')) {
            console.log('✅ CORS - Origen de Railway permitido:', origin);
            return callback(null, true);
        }

        console.log('❌ CORS - Origen rechazado:', origin);
        console.log('❌ CORS - Lista permitida:', allowedOrigins);
        callback(new Error('CORS no permitido para este origen'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    // X-Codigo-Area: el código de la terminal de producción (A4 · PLA-04). Sin esto el navegador corta la petición.
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Codigo-Area']
}));

if (process.env.PANEL_OFICINA === '1') {
    const { oficinaPlanta } = await import('./src/oficina.js');
    app.post('/api/oficina/v1', ...oficinaPlanta());
}
if (process.env.PANEL_ALMACEN_CONSULTA === '1') {
    const { panelAlmacen } = await import('./src/panelAlmacen/panel.js');
    app.post('/api/almacen/v1', ...panelAlmacen());
}
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// 23-dic-2026 · Un JSON inválido del Conector debe pasar por el candado sin ir al registro general de errores.
if (puertaConector()) app.use(PREFIJO_CONECTOR, errorCuerpoConector);

// Servir archivos estáticos ANTES de otros middlewares (QR, imágenes)
app.use('/uploads', express.static('uploads'));

// Middleware para asegurar UTF-8 en todas las respuestas JSON y desactivar cache
// Solo aplica a rutas que NO sean archivos estáticos
app.use((req, res, next) => {
    // No aplicar estos headers a archivos estáticos
    if (!req.path.startsWith('/uploads')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }
    next();
});

// A15 · PLA-08: con FALLA_CERRADA=1, cada llave que falta cierra SOLO lo que protege (503 «configuración
// incompleta»); el proceso no se apaga. Sin la bandera todo sigue como hoy (ver src/utils/revisarConfig.js).
// JWT_SECRET: la entrada (aquí) y todo lo que pide sesión (en verificarToken). TERMINAL_CODIGOS: la terminal.
// OC_CORREO_SECRETO: las ligas del correo de órdenes. WHATSAPP_PUENTE_TOKEN: el puente ya responde 503 sin ella.
app.use('/api/auth/login', cerrarSiFalta('sesion'));
app.use('/api/produccion', cerrarTerminalSiFalta);
app.use(['/api/ordenes-compra/aprobar-email', '/api/ordenes-compra/rechazar-email'], cerrarSiFalta('correo', { html: true }));

// Puertas entre sistemas (D2, D3, B8 · PLA-13): /api/inicio3g/v1 y /api/sistemas/v1, con su propia llave por origen
// (huella SHA-256 y alcances en variables). Van antes de todas las rutas con sesión: ninguna pasa por verificarToken.
// Sin llaves configuradas responden 503 «puerta sin configurar»; lo demás de Planta no cambia.
app.use(crearPuertas());

// 28-oct · Panel de calidad (3G Calidad): la tableta de Charly (token propio) y la web (sesión de administración o
// almacén). Con PANEL_CALIDAD apagada todo /api/calidad responde 404. Va antes de las rutas montadas en /api con sesión.
app.use(PREFIJO_CALIDAD, crearRutasCalidad());

// 28-nov · Vista única (Inicio por perfil): solo lectura. Con PLANTA_VISTA_UNICA apagada todo /api/vista-unica responde
// 404 sin pedir sesión. Va antes de las rutas montadas en /api con sesión (ver src/routes/vistaUnica.routes.js).
app.use(PREFIJO_VISTA_UNICA, crearRutasVistaUnica());

// Importar rutas
import authRoutes from './src/routes/auth.routes.js';
import articulosRoutes from './src/routes/articulos.routes.js';
import movimientosRoutes from './src/routes/movimientos.routes.js';
import categoriasRoutes from './src/routes/categorias.routes.js';
import seccionesRoutes from './src/routes/secciones.routes.js';
import limpiezaHerramientasRoutes from './src/routes/limpiezaHerramientas.routes.js';
import ubicacionesRoutes from './src/routes/ubicaciones.routes.js';
import pedidosRoutes from './src/routes/pedidos.routes.js';
import proveedoresRoutes from './src/routes/proveedores.routes.js';
import camionetasRoutes from './src/routes/camionetas.routes.js';
import usuariosRoutes from './src/routes/usuarios.routes.js';
import ordenesCompraRoutes from './src/routes/ordenesCompra.routes.js';
import notificacionesRoutes from './src/routes/notificaciones.routes.js';
import calendarioRoutes from './src/routes/calendario.routes.js';
import herramientasRentaRoutes from './src/routes/herramientasRenta.routes.js';
import anunciosRoutes from './src/routes/anuncios.routes.js';
import miEquipoRoutes from './src/routes/miEquipo.routes.js';
import produccionRoutes from './src/routes/produccion.routes.js';
import campanaControlRoutes from './src/routes/campanaControlRoutes.js';
import conteosCiclicosRoutes from './src/routes/conteosCiclicos.routes.js';
import descontarAlmacenRoutes from './src/routes/descontarAlmacen.routes.js';
import almacenesRoutes from './src/routes/almacenes.routes.js';
import rollosMembrana from './src/routes/rollosMembrana.routes.js';
import checklistRoutes from './src/routes/checklist.routes.js';
import solicitudesCambioRoutes from './src/routes/solicitudesCambio.routes.js';
// 11-dic-2026 · Dirección autoriza las salidas sin ticket cuando la bandera está encendida.
import salidasSinTicketRoutes from './src/routes/salidasSinTicket.routes.js';
import pedidosEncargadosRoutes from './src/routes/pedidosEncargados.routes.js';
import seguimientoRoutes from './src/routes/seguimiento.routes.js'; // 6-nov-2026: pendientes de Planta y tickets por día
import configuracionRoutes from './src/routes/configuracion.routes.js';
import reportesRoutes from './src/routes/reportes.routes.js';
import avisosWhatsappRoutes from './src/routes/avisosWhatsapp.routes.js';

// Ruta de prueba
app.get('/', (req, res) => {
    res.json({
        message: 'API Inventario 3G',
        version: '1.0.0',
        status: 'running',
        endpoints: {
            auth: '/api/auth',
            articulos: '/api/articulos',
            movimientos: '/api/movimientos',
            categorias: '/api/categorias',
            ubicaciones: '/api/ubicaciones',
            pedidos: '/api/pedidos',
            proveedores: '/api/proveedores',
            camionetas: '/api/camionetas',
            usuarios: '/api/usuarios',
            ordenesCompra: '/api/ordenes-compra',
            solicitudesCompra: '/api/solicitudes-compra',
            notificaciones: '/api/notificaciones',
            calendario: '/api/calendario',
            herramientasRenta: '/api/herramientas-renta',
            anuncios: '/api/anuncios',
            miEquipo: '/api/mi-equipo',
            miEquipo: '/api/mi-equipo',
            produccion: '/api/produccion',
            campanaControl: '/api/campana-control',
            conteosCiclicos: '/api/conteos-ciclicos',
            descontarAlmacen: '/api/descontar-almacen',
            almacenes: '/api/almacenes',
            rollosMembrana: '/api/rollos-membrana',
            checklist: '/api/checklist'
        }
    });
});

/**
 * Estado del sistema sin sesión (A16 · PLA-01): solo dice que el servidor
 * está arriba. Si no responde, está abajo.
 */
app.get('/api/estado-sistema', (req, res) => {
    res.json({ ok: true });
});

/**
 * Salud de Planta (A15 · PLA-08), forma del contrato del Inicio v2 (§2.1 y plan §7.3).
 * Sin sesión: solo sistema, versión, estado (ok · aviso · mal), mensaje y hora; basta para un vigilante.
 * Con sesión de administración: además config { completa, faltan } (solo nombres), banderas [{ nombre, encendida }],
 * piezas y los conteos de la terminal (A4). Nunca un valor, una llave ni un código.
 */
app.get('/salud', verificarTokenOpcional, async (req, res) => {
    try {
        const detalle = !!(req.usuario && req.usuario.activo && req.usuario.rol === 'administrador');
        res.json(await cuerpoSalud({ detalle }));
    } catch (error) {
        res.status(500).json({ sistema: 'planta', estado: 'mal', mensaje: 'No se pudo revisar la salud' });
    }
});

/**
 * Diagnóstico del backend, con sesión de administración (A16 · PLA-01):
 * sirve para saber si el sistema está sano cuando alguien reporta que
 * "todo se queda cargando".
 *
 * Lo que importa es `conexiones`: si `libres` es 0 y hay peticiones
 * `esperando`, el pool está agotado y NADA que escriba en la base va a
 * terminar (completar un ticket, palomear, crear una orden). No expone
 * ningún dato del negocio, pero sí los últimos errores del servidor:
 * por eso ya no es público.
 */
app.get('/api/estado-sistema/detalle', verificarToken, esAdministrador, (req, res) => {
    const pool = sequelize?.connectionManager?.pool;
    res.json({
        version: (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7) || 'desconocida',
        arriba_desde_segundos: Math.round(process.uptime()),
        conexiones: pool ? {
            en_uso: pool.using,
            libres: pool.available,
            esperando: pool.waiting,
            maximo: pool.maxSize
        } : null,
        ultimos_errores: ultimosErrores()
    });
});

// Rutas de API
app.use('/api/auth', authRoutes);
app.use('/api/articulos', articulosRoutes);
app.use('/api/movimientos', movimientosRoutes);
// Prueba del correo general (A16 · PLA-01): solo administración.
// GET solo dice si cada dato está configurado (sí/no), nunca la cuenta, partes
// de la contraseña ni su longitud. El correo de prueba se manda con POST.
const correoGeneralConfigurado = () => ({
    EMAIL_USER: process.env.EMAIL_USER ? 'sí' : 'no',
    EMAIL_PASS: process.env.EMAIL_PASS ? 'sí' : 'no',
    BACKEND_URL: process.env.BACKEND_URL ? 'sí' : 'no'
});

app.get('/api/test-email', verificarToken, esAdministrador, (req, res) => {
    res.json({
        message: 'Para mandar el correo de prueba usa POST en esta misma ruta.',
        configurado: correoGeneralConfigurado()
    });
});

app.post('/api/test-email', verificarToken, esAdministrador, async (req, res) => {
    const configurado = correoGeneralConfigurado();

    try {
        const nodemailer = (await import('nodemailer')).default;
        const transporter = nodemailer.createTransport({
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            auth: { user: process.env.EMAIL_USER || '3gvelarias@gmail.com', pass: process.env.EMAIL_PASS },
            family: 4,
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 10000
        });
        const info = await transporter.sendMail({
            from: `"3G Test" <${process.env.EMAIL_USER || '3gvelarias@gmail.com'}>`,
            to: 'direccion@3gvelarias.com, 3gvelarias@gmail.com',
            subject: '🧪 Email de prueba - Inventario 3G',
            html: '<h1>✅ Funciona!</h1><p>La configuración de email está correcta.</p>'
        });
        return res.json({ success: true, messageId: info.messageId, configurado });
    } catch (error) {
        return res.json({ success: false, error: error.message, configurado });
    }
});

app.use('/api/categorias', categoriasRoutes);
app.use('/api/secciones', seccionesRoutes);
app.use('/api/admin', limpiezaHerramientasRoutes);
app.use('/api/ubicaciones', ubicacionesRoutes);
app.use('/api/pedidos', pedidosRoutes);
app.use('/api/proveedores', proveedoresRoutes);
app.use('/api/camionetas', camionetasRoutes);
app.use('/api/usuarios', usuariosRoutes);
app.use('/api/calendario', calendarioRoutes);
app.use('/api/herramientas-renta', herramientasRentaRoutes);
app.use('/api/anuncios', anunciosRoutes);
app.use('/api/mi-equipo', miEquipoRoutes);
app.use('/api/produccion', produccionRoutes);
app.use('/api/campana-control', campanaControlRoutes);
app.use('/api/conteos-ciclicos', conteosCiclicosRoutes);
app.use('/api/descontar-almacen', descontarAlmacenRoutes);
app.use('/api/almacenes', almacenesRoutes);
app.use('/api/rollos-membrana', rollosMembrana);
app.use('/api/checklist', checklistRoutes);
app.use('/api/solicitudes-cambio', solicitudesCambioRoutes);
// 11-dic-2026 · Con la bandera apagada se responde antes de pedir sesión.
app.use('/api/salidas-sin-ticket', salidasSinTicketRoutes);
app.use('/api/pedidos-encargados', pedidosEncargadosRoutes); // 23-oct: pedidos de los encargados a Almacén
app.use('/api/seguimiento', seguimientoRoutes); // 6-nov-2026: pendientes de Planta y tickets de salida por día (administrador)
app.use('/api/configuracion', configuracionRoutes);
app.use('/api/reportes', reportesRoutes);
app.use('/api/avisos-whatsapp', avisosWhatsappRoutes);
app.use('/api', ordenesCompraRoutes);
app.use('/api', notificacionesRoutes);

// ===== Limpieza de espacio en BD (A16 · PLA-01) =====
// Antes bastaba abrir la liga (GET ?limpiar=1) con cualquier sesión. Ahora es
// POST, con sesión de administración y el cuerpo {"confirmar":"LIMPIAR"}.
app.get('/api/admin/limpiar-db', (req, res) => {
    res.set('Allow', 'POST').status(405).json({
        success: false,
        message: 'La limpieza ya no se lanza abriendo una liga. Usa POST con sesión de administración y el cuerpo {"confirmar":"LIMPIAR"}.'
    });
});

app.post('/api/admin/limpiar-db', verificarToken, esAdministrador, async (req, res) => {
    if (req.body?.confirmar !== 'LIMPIAR') {
        return res.status(400).json({
            success: false,
            message: 'Falta confirmar: manda {"confirmar":"LIMPIAR"} en el cuerpo.'
        });
    }

    try {
        const resultado = { diagnostico: {}, limpieza: null };

        // 1. Tamaño total
        const [dbSize] = await sequelize.query(
            "SELECT pg_size_pretty(pg_database_size(current_database())) as total"
        );
        resultado.diagnostico.tamano_total = dbSize[0].total;

        // 2. Top tablas por tamaño
        const [tablas] = await sequelize.query(`
            SELECT 
                tablename as tabla,
                pg_size_pretty(pg_total_relation_size('public.' || tablename)) as total,
                pg_total_relation_size('public.' || tablename) as bytes
            FROM pg_tables WHERE schemaname = 'public'
            ORDER BY pg_total_relation_size('public.' || tablename) DESC
            LIMIT 15
        `);
        resultado.diagnostico.tablas = tablas;

        // 3. Conteos
        const conteos = {};
        for (const t of ['notificaciones', 'image_processing_queue', 'movimientos', 'detalle_movimientos', 'fcm_tokens']) {
            try {
                const [c] = await sequelize.query(`SELECT COUNT(*) as total FROM ${t}`);
                conteos[t] = parseInt(c[0].total);
            } catch (e) { }
        }
        resultado.diagnostico.conteos = conteos;

        // 4. Notificaciones antiguas
        try {
            const [antiguas] = await sequelize.query("SELECT COUNT(*) as total FROM notificaciones WHERE created_at < NOW() - INTERVAL '30 days'");
            const [leidas] = await sequelize.query("SELECT COUNT(*) as total FROM notificaciones WHERE leida = true");
            resultado.diagnostico.notificaciones = {
                leidas: parseInt(leidas[0].total),
                antiguas_30d: parseInt(antiguas[0].total)
            };
        } catch (e) { }

        // 5. Cola de imágenes por estado
        try {
            const [queue] = await sequelize.query("SELECT status, COUNT(*) as total FROM image_processing_queue GROUP BY status");
            resultado.diagnostico.image_queue = queue;
        } catch (e) { }

        // 6. Dead tuples
        try {
            const [dead] = await sequelize.query(`
                SELECT relname as tabla, n_dead_tup as muertas, n_live_tup as vivas
                FROM pg_stat_user_tables WHERE n_dead_tup > 50
                ORDER BY n_dead_tup DESC LIMIT 10
            `);
            resultado.diagnostico.dead_tuples = dead;
        } catch (e) { }

        // LIMPIEZA (ya confirmada)
        resultado.limpieza = {};

        // Limpiar notificaciones
        try {
            const [r] = await sequelize.query(`
                DELETE FROM notificaciones 
                WHERE (leida = true AND created_at < NOW() - INTERVAL '7 days')
                   OR created_at < NOW() - INTERVAL '60 days'
            `);
            resultado.limpieza.notificaciones_eliminadas = r?.rowCount || 'ejecutado';
        } catch (e) { resultado.limpieza.notificaciones_error = e.message; }

        // Limpiar cola de imágenes
        try {
            const [r] = await sequelize.query(`
                DELETE FROM image_processing_queue 
                WHERE status IN ('completed', 'failed', 'error')
                   OR created_at < NOW() - INTERVAL '30 days'
            `);
            resultado.limpieza.image_queue_eliminados = r?.rowCount || 'ejecutado';
        } catch (e) { resultado.limpieza.image_queue_error = e.message; }

        // Limpiar JSON de proyectos completados antiguos
        try {
            const [r] = await sequelize.query(`
                UPDATE produccion_proyectos 
                SET archivos_manufactura = '[]'::jsonb, archivos_herreria = '[]'::jsonb
                WHERE etapa_actual = 'completado' 
                  AND fecha_completado < NOW() - INTERVAL '90 days'
                  AND (jsonb_array_length(COALESCE(archivos_manufactura, '[]'::jsonb)) > 0
                       OR jsonb_array_length(COALESCE(archivos_herreria, '[]'::jsonb)) > 0)
            `);
            resultado.limpieza.proyectos_json_limpiados = r?.[1]?.rowCount || 'ejecutado';
        } catch (e) { resultado.limpieza.proyectos_error = e.message; }

        // VACUUM
        try {
            await sequelize.query('VACUUM');
            resultado.limpieza.vacuum = 'completado';
        } catch (e) { resultado.limpieza.vacuum_error = e.message; }

        // Tamaño final
        const [finalSize] = await sequelize.query(
            "SELECT pg_size_pretty(pg_database_size(current_database())) as total"
        );
        resultado.limpieza.tamano_final = finalSize[0].total;

        res.json({ success: true, data: resultado });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ===== Ensayo del cierre de obras (A6 · PLA-05) =====
// Solo lectura y solo administración: por cada ticket abierto de una obra, qué pasaría hoy al cerrarse su obra
// (se anula y regresa todo al almacén) y qué pasaría con CIERRE_OBRA_RESPETA_ENTREGADO (por revisar si ya
// tenía material entregado o compras recibidas). No escribe nada.
app.get('/api/admin/ensayo-cierre-obras', verificarToken, esAdministrador, async (req, res) => {
    try {
        const { ensayoCierreObras } = await import('./src/services/pedidosCleanup.service.js');
        const { getNombresProyectosAbiertos } = await import('./src/controllers/pedidos.controller.js');
        const data = await ensayoCierreObras(await getNombresProyectosAbiertos());
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error en el ensayo de cierre de obras:', error);
        res.status(500).json({ success: false, message: 'Error al armar el ensayo de cierre de obras' });
    }
});

// ===== Ensayo de la cancelación programada de órdenes (D6 · PLA-18) =====
// Solo lectura y solo administración: qué cancelaría y a cuáles avisaría hoy la tarea de las 8:15 con
// CANCELACION_PROGRAMADA, y si la regla de siempre (al abrir la lista) funciona en esta base. No escribe nada.
app.get('/api/admin/ensayo-cancelacion-ordenes', verificarToken, esAdministrador, async (req, res) => {
    try {
        const { ensayoCancelacionProgramada } = await import('./src/controllers/ordenesCompra.controller.js');
        res.json({ success: true, data: await ensayoCancelacionProgramada() });
    } catch (error) {
        console.error('Error en el ensayo de la cancelación programada:', error);
        res.status(500).json({ success: false, message: 'Error al armar el ensayo de la cancelación programada' });
    }
});

// ===== Ensayo del ID 3G (C1 · PLA-19) =====
// Solo lectura y solo administración: lee el libro de obras como lo haría la sincronización con EMPATE_POR_OBRA
// (columna «ID 3G» por su encabezado), comprueba que lo de B a K sale igual que hoy y dice qué guardaría, qué ID
// copiaría un ticket nuevo y qué cambiaría al cerrar cada obra. No escribe nada. `limpio: true` = se puede encender.
app.get('/api/admin/ensayo-id3g', verificarToken, esAdministrador, async (req, res) => {
    try {
        const { ensayoId3g } = await import('./src/services/obraId.service.js');
        const { leerMesParaEnsayoId3g, mesesDeLaSincronizacion } = await import('./src/services/produccionSheets.service.js');
        const data = await ensayoId3g({ leerHoja: leerMesParaEnsayoId3g, meses: mesesDeLaSincronizacion() });
        res.json({ success: true, data });
    } catch (error) {
        console.error('Error en el ensayo del ID 3G:', error);
        res.status(500).json({ success: false, message: 'Error al armar el ensayo del ID 3G' });
    }
});

// Manejo de errores
app.use((err, req, res, next) => {
    console.error(err.stack);
    registrarError(`${req.method} ${req.originalUrl}`, err);
    res.status(500).json({
        message: 'Algo salió mal!',
        error: process.env.NODE_ENV === 'development' ? err.message : {}
    });
});

// Función para iniciar el servidor
const startServer = async () => {
    // A15 · PLA-08: qué llaves faltan (solo nombres) y qué queda cerrado con FALLA_CERRADA. Nunca apaga el proceso.
    await avisarConfigAlArrancar();
    try {
        // Verificar conexión a base de datos con reintentos
        let retries = 5;
        while (retries > 0) {
            try {
                await sequelize.authenticate();
                console.log('✅ Conexión a base de datos establecida correctamente');
                break;
            } catch (error) {
                retries -= 1;
                console.error(`❌ Error de conexión (intentos restantes: ${retries}):`, error.message);
                if (retries === 0) throw error;
                await new Promise(resolve => setTimeout(resolve, 5000)); // Esperar 5s
            }
        }

        // Sincronizar modelos
        if (process.env.NODE_ENV === 'development') {
            // await sequelize.sync({ alter: false });
            console.log('✅ Modelos sincronizados con la base de datos (sync deshabilitado)');

            // Verificar columna tipo_proyecto en desarrollo también
            try {
                const [tipoProyectoCheck] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'produccion_proyectos' AND column_name = 'tipo_proyecto'"
                );

                if (parseInt(tipoProyectoCheck[0]?.count || 0) === 0) {
                    console.log('🔄 Agregando columna tipo_proyecto...');
                    await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS tipo_proyecto VARCHAR(20)");
                    console.log('✅ Columna tipo_proyecto agregada');
                }
            } catch (e) {
                console.log('⚠️ No se pudo verificar/agregar tipo_proyecto:', e.message);
            }

            // Verificar columna es_extensivo en desarrollo también
            try {
                const [esExtensivoCheck] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'produccion_proyectos' AND column_name = 'es_extensivo'"
                );

                if (parseInt(esExtensivoCheck[0]?.count || 0) === 0) {
                    console.log('🔄 Agregando columna es_extensivo...');
                    await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS es_extensivo BOOLEAN DEFAULT FALSE NOT NULL");
                    console.log('✅ Columna es_extensivo agregada');
                }
            } catch (e) {
                console.log('⚠️ No se pudo verificar/agregar es_extensivo:', e.message);
            }

            // Verificar columna es_premium
            try {
                const [esPremiumCheck] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'produccion_proyectos' AND column_name = 'es_premium'"
                );

                if (parseInt(esPremiumCheck[0]?.count || 0) === 0) {
                    console.log('🔄 Agregando columna es_premium...');
                    await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS es_premium BOOLEAN DEFAULT FALSE NOT NULL");
                    console.log('✅ Columna es_premium agregada');
                }
            } catch (e) {
                console.log('⚠️ No se pudo verificar/agregar es_premium:', e.message);
            }

            // Verificar columnas herreria_armado_completado / herreria_pintado_completado
            try {
                await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS herreria_armado_completado BOOLEAN DEFAULT FALSE NOT NULL");
                await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS herreria_pintado_completado BOOLEAN DEFAULT FALSE NOT NULL");
                // Backfill: si herreria ya estaba completada en proyectos viejos, marcar ambos subpasos como true
                await sequelize.query("UPDATE produccion_proyectos SET herreria_armado_completado = TRUE, herreria_pintado_completado = TRUE WHERE herreria_completado = TRUE AND (herreria_armado_completado = FALSE OR herreria_pintado_completado = FALSE)");
                console.log('✅ Columnas herreria_armado/pintado verificadas');
            } catch (e) {
                console.log('⚠️ No se pudo verificar/agregar herreria_armado/pintado:', e.message);
            }

            // Regla de negocio: artículos con stock_minimo = 0 quedan desactivados.
            // El hook beforeCreate/beforeUpdate del modelo cubre los futuros;
            // este UPDATE alinea los existentes al arrancar (idempotente).
            try {
                const [, meta] = await sequelize.query(
                    "UPDATE articulos SET activo = false WHERE stock_minimo = 0 AND activo = true"
                );
                if (meta?.rowCount > 0) {
                    console.log(`✅ Regla stock_minimo=0: ${meta.rowCount} artículos desactivados`);
                } else {
                    console.log('✅ Regla stock_minimo=0: nada que desactivar');
                }
            } catch (e) {
                console.log('⚠️ No se pudo aplicar regla stock_minimo=0:', e.message);
            }

            // Auto-crear tablas de checklist si no existen
            try {
                await sequelize.query(`
                    CREATE TABLE IF NOT EXISTS checklist_items (
                        id SERIAL PRIMARY KEY,
                        nombre VARCHAR(200) NOT NULL,
                        especificacion VARCHAR(200),
                        seccion VARCHAR(100),
                        tipo VARCHAR(20) NOT NULL DEFAULT 'herramienta',
                        cantidad_requerida INTEGER NOT NULL DEFAULT 1,
                        activo BOOLEAN NOT NULL DEFAULT TRUE,
                        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                    )
                `);
                await sequelize.query(`
                    CREATE TABLE IF NOT EXISTS checklist_item_articulos (
                        id SERIAL PRIMARY KEY,
                        checklist_item_id INTEGER NOT NULL REFERENCES checklist_items(id) ON DELETE CASCADE,
                        articulo_id INTEGER NOT NULL REFERENCES articulos(id) ON DELETE CASCADE,
                        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        UNIQUE(checklist_item_id, articulo_id)
                    )
                `);
                await sequelize.query(`
                    CREATE TABLE IF NOT EXISTS checklist_equipos (
                        id SERIAL PRIMARY KEY,
                        equipo_id INTEGER NOT NULL REFERENCES camionetas(id) ON DELETE CASCADE,
                        checklist_item_id INTEGER NOT NULL REFERENCES checklist_items(id) ON DELETE CASCADE,
                        cantidad_requerida INTEGER NOT NULL DEFAULT 1,
                        notas TEXT,
                        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        UNIQUE(equipo_id, checklist_item_id)
                    )
                `);
                console.log('✅ Tablas de checklist verificadas/creadas');

                // Agregar columnas de cumplimiento si no existen
                try {
                    await sequelize.query(`ALTER TABLE checklist_equipos ADD COLUMN IF NOT EXISTS cantidad_actual INTEGER NOT NULL DEFAULT 0`);
                    await sequelize.query(`ALTER TABLE checklist_equipos ADD COLUMN IF NOT EXISTS cumplido BOOLEAN NOT NULL DEFAULT FALSE`);
                    console.log('✅ Columnas de cumplimiento verificadas');
                } catch (colErr) {
                    // Las columnas ya existen, OK
                }
            } catch (checklistErr) {
                console.log('⚠️ Error con tablas de checklist:', checklistErr.message);
            }
        } else {
            // En producción, ejecutar setup automático si no hay tablas
            const [results] = await sequelize.query(
                "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'usuarios'"
            );

            const tablaExiste = parseInt(results[0].count) > 0;

            if (!tablaExiste) {
                console.log('🔄 Primera ejecución detectada. Ejecutando setup automático...');
                await sequelize.sync({ force: false, alter: true });
                console.log('✅ Tablas creadas');
            } else {
                console.log('✅ Base de datos ya inicializada');
            }

            // El estado de un movimiento es un ENUM de Postgres. Si a la base le
            // falta alguno de los valores que usa el código —pasa cuando una
            // migración vieja no se aplicó completa—, la lectura funciona pero
            // escribirlo truena: cerrar una Orden de Salida daba 500 mientras
            // todo lo demás se veía bien. Los ALTER son idempotentes y van
            // fuera de transacción (Postgres lo exige) y con su propio try:
            // si algo falla, el sistema arranca igual.
            try {
                const ESTADOS_MOVIMIENTO = [
                    'pendiente', 'pendiente_aprobacion', 'aprobado', 'rechazado',
                    'listo_para_entrega', 'entregado', 'completado', 'cancelado'
                ];
                for (const valor of ESTADOS_MOVIMIENTO) {
                    await sequelize.query(
                        `ALTER TYPE "enum_movimientos_estado" ADD VALUE IF NOT EXISTS '${valor}'`
                    );
                }
                console.log('✅ Valores de estado de movimientos verificados');
            } catch (e) {
                console.log('⚠️ No se pudieron verificar los estados de movimientos:', e.message);
            }

            // Regla stock_minimo = 0 → SKU desactivado. El UPDATE de arriba solo
            // corría en desarrollo, así que en producción seguían activos y
            // salían en Stock Bajo y en las compras. Se aplica UNA vez (queda
            // marcada en `configuracion`) para no volver a apagar en cada deploy
            // un SKU que alguien reactive a propósito. Las herramientas no se
            // tocan: su stock va ligado a las unidades de renta.
            try {
                const CLAVE_REGLA = 'regla_minimo_cero_aplicada_20260917';
                const { Configuracion } = await import('./src/models/index.js');
                await Configuracion.sync(); // crea la tabla solo si no existe
                const [ya] = await sequelize.query(
                    'SELECT 1 FROM configuracion WHERE clave = :clave',
                    { replacements: { clave: CLAVE_REGLA } }
                );
                if (ya.length === 0) {
                    const [desactivados] = await sequelize.query(
                        `UPDATE articulos SET activo = false, updated_at = NOW()
                         WHERE activo = true AND es_herramienta = false AND COALESCE(stock_minimo, 0) = 0
                         RETURNING id`
                    );
                    await sequelize.query(
                        `INSERT INTO configuracion (clave, valor, descripcion, created_at, updated_at)
                         VALUES (:clave, :valor, :descripcion, NOW(), NOW())
                         ON CONFLICT (clave) DO NOTHING`,
                        {
                            replacements: {
                                clave: CLAVE_REGLA,
                                valor: String(desactivados.length),
                                descripcion: 'SKUs activos con stock_minimo = 0 desactivados (una sola vez). Valor = cuántos.'
                            }
                        }
                    );
                    console.log(`✅ Regla stock_minimo=0: ${desactivados.length} SKUs desactivados`);
                }
            } catch (e) {
                console.log('⚠️ No se pudo aplicar regla stock_minimo=0:', e.message);
            }

            // Migración: conteos_ciclicos schema v2 (agregar fecha, total_asignados)
            try {
                const [fechaCol] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'conteos_ciclicos' AND column_name = 'fecha'"
                );
                const tieneFecha = parseInt(fechaCol[0]?.count || 0) > 0;

                const [tablaExisteCC] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'conteos_ciclicos'"
                );
                const existeTabla = parseInt(tablaExisteCC[0]?.count || 0) > 0;

                if (existeTabla && !tieneFecha) {
                    console.log('🔄 Migrando conteos_ciclicos a schema v2...');
                    await sequelize.query('DROP TABLE IF EXISTS conteo_articulos CASCADE');
                    await sequelize.query('DROP TABLE IF EXISTS conteos_ciclicos CASCADE');
                    await sequelize.sync({ force: false });
                    console.log('✅ Tablas conteos_ciclicos y conteo_articulos recreadas con nuevo schema');
                } else if (!existeTabla) {
                    await sequelize.sync({ force: false });
                    console.log('✅ Tablas nuevas creadas (conteos_ciclicos, conteo_articulos)');
                }
            } catch (e) {
                console.log('⚠️ Migración conteos_ciclicos:', e.message);
            }

            // Verificar/crear usuario administrador (solo si no existe)
            const { Usuario } = await import('./src/models/index.js');

            const adminExiste = await Usuario.findOne({ where: { email: 'admin@3g.com' } });

            if (!adminExiste) {
                console.log('🔄 Creando usuario administrador...');
                // NO hashear aquí, el hook beforeSave del modelo lo hará
                await Usuario.create({
                    nombre: 'Administrador',
                    email: 'admin@3g.com',
                    password: 'admin123', // Password en texto plano, el modelo lo hasheará
                    rol: 'administrador',
                    activo: true,
                    telefono: '0000000000',
                    puesto: 'Administrador del Sistema'
                });

                console.log('✅ Usuario administrador creado');
                console.log('📧 Email: admin@3g.com');
                console.log('🔑 Password: admin123');
                console.log('⚠️  IMPORTANTE: Cambiar la contraseña después del primer login');
            } else {
                console.log('✅ Usuario administrador ya existe');
            }

            // Verificar/crear tabla de cola de procesamiento de imágenes
            console.log('🔍 Verificando tabla image_processing_queue...');
            const [queueTableCheck] = await sequelize.query(
                "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'image_processing_queue'"
            );

            const queueTableExists = parseInt(queueTableCheck[0].count) > 0;

            if (!queueTableExists) {
                console.log('🔄 Creando tabla image_processing_queue...');

                // Leer y ejecutar el archivo de migración
                const fs = await import('fs');
                const path = await import('path');
                const { fileURLToPath } = await import('url');

                const __filename = fileURLToPath(import.meta.url);
                const __dirname = path.dirname(__filename);
                const migrationPath = path.join(__dirname, 'migrations', '20250120_create_image_processing_queue.sql');

                const migrationSQL = fs.readFileSync(migrationPath, 'utf8');

                // Ejecutar el SQL de migración
                await sequelize.query(migrationSQL);

                console.log('✅ Tabla image_processing_queue creada exitosamente');
            } else {
                console.log('✅ Tabla image_processing_queue ya existe');
            }

            // Verificar/crear tabla de solicitudes_cambio
            try {
                const [scTableCheck] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'solicitudes_cambio'"
                );
                const scTableExists = parseInt(scTableCheck[0].count) > 0;
                if (!scTableExists) {
                    console.log('🔄 Creando tabla solicitudes_cambio...');
                    const { SolicitudCambio } = await import('./src/models/index.js');
                    await SolicitudCambio.sync({ force: false });
                    console.log('✅ Tabla solicitudes_cambio creada exitosamente');
                } else {
                    console.log('✅ Tabla solicitudes_cambio ya existe');
                }
            } catch (scErr) {
                console.error('⚠️ Error verificando tabla solicitudes_cambio:', scErr.message);
            }

            // Verificar/crear tabla de anuncios
            console.log('🔍 Verificando tabla anuncios...');
            const [anunciosTableCheck] = await sequelize.query(
                "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'anuncios'"
            );

            const anunciosTableExists = parseInt(anunciosTableCheck[0].count) > 0;

            if (!anunciosTableExists) {
                console.log('🔄 Creando tabla anuncios...');

                // Leer y ejecutar el archivo de migración de anuncios
                const fs = await import('fs');
                const path = await import('path');
                const { fileURLToPath } = await import('url');

                const __filename = fileURLToPath(import.meta.url);
                const __dirname = path.dirname(__filename);
                const migrationPath = path.join(__dirname, 'migrations', 'create-tabla-anuncios.sql');

                try {
                    const migrationSQL = fs.readFileSync(migrationPath, 'utf8');
                    await sequelize.query(migrationSQL);
                    console.log('✅ Tabla anuncios creada exitosamente');
                } catch (migrationError) {
                    console.error('⚠️ Error al crear tabla anuncios (puede que ya exista parcialmente):', migrationError.message);
                }
            } else {
                console.log('✅ Tabla anuncios ya existe');
            }

            // Verificar/crear tabla de produccion_proyectos
            console.log('🔍 Verificando tabla produccion_proyectos...');
            const [produccionTableCheck] = await sequelize.query(
                "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'produccion_proyectos'"
            );

            const produccionTableExists = parseInt(produccionTableCheck[0].count) > 0;

            if (!produccionTableExists) {
                console.log('🔄 Creando tabla produccion_proyectos...');

                const fs = await import('fs');
                const path = await import('path');
                const { fileURLToPath } = await import('url');

                const __filename = fileURLToPath(import.meta.url);
                const __dirname = path.dirname(__filename);
                const migrationPath = path.join(__dirname, 'migrations', 'create-tabla-produccion-proyectos.sql');

                try {
                    const migrationSQL = fs.readFileSync(migrationPath, 'utf8');
                    await sequelize.query(migrationSQL);
                    console.log('✅ Tabla produccion_proyectos creada exitosamente');
                } catch (migrationError) {
                    console.error('⚠️ Error al crear tabla produccion_proyectos:', migrationError.message);
                }
            } else {
                console.log('✅ Tabla produccion_proyectos ya existe');

                // Verificar si existe la columna tipo_proyecto
                const [tipoProyectoCheck] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'produccion_proyectos' AND column_name = 'tipo_proyecto'"
                );

                if (parseInt(tipoProyectoCheck[0].count) === 0) {
                    console.log('🔄 Agregando columna tipo_proyecto...');
                    await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN tipo_proyecto VARCHAR(20)");
                    console.log('✅ Columna tipo_proyecto agregada');
                }

                // Verificar si existe la columna es_extensivo
                const [esExtensivoCheck] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'produccion_proyectos' AND column_name = 'es_extensivo'"
                );

                if (parseInt(esExtensivoCheck[0].count) === 0) {
                    console.log('🔄 Agregando columna es_extensivo...');
                    await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN es_extensivo BOOLEAN DEFAULT FALSE NOT NULL");
                    console.log('✅ Columna es_extensivo agregada');
                }

                // Verificar si existe la columna es_premium
                const [esPremiumCheckProd] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'produccion_proyectos' AND column_name = 'es_premium'"
                );

                if (parseInt(esPremiumCheckProd[0].count) === 0) {
                    console.log('🔄 Agregando columna es_premium...');
                    await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN es_premium BOOLEAN DEFAULT FALSE NOT NULL");
                    console.log('✅ Columna es_premium agregada');
                }

                // Verificar columnas herreria_armado_completado / herreria_pintado_completado
                try {
                    await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS herreria_armado_completado BOOLEAN DEFAULT FALSE NOT NULL");
                    await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS herreria_pintado_completado BOOLEAN DEFAULT FALSE NOT NULL");
                    await sequelize.query("UPDATE produccion_proyectos SET herreria_armado_completado = TRUE, herreria_pintado_completado = TRUE WHERE herreria_completado = TRUE AND (herreria_armado_completado = FALSE OR herreria_pintado_completado = FALSE)");
                    console.log('✅ Columnas herreria_armado/pintado verificadas');
                } catch (e) {
                    console.log('⚠️ No se pudo verificar/agregar herreria_armado/pintado:', e.message);
                }
            }

            // Verificar/crear tablas de checklist
            try {
                console.log('🔍 Verificando tablas de checklist...');
                await sequelize.query(`
                    CREATE TABLE IF NOT EXISTS checklist_items (
                        id SERIAL PRIMARY KEY,
                        nombre VARCHAR(200) NOT NULL,
                        especificacion VARCHAR(200),
                        seccion VARCHAR(100),
                        tipo VARCHAR(20) NOT NULL DEFAULT 'herramienta',
                        cantidad_requerida INTEGER NOT NULL DEFAULT 1,
                        activo BOOLEAN NOT NULL DEFAULT TRUE,
                        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                    )
                `);
                await sequelize.query(`
                    CREATE TABLE IF NOT EXISTS checklist_item_articulos (
                        id SERIAL PRIMARY KEY,
                        checklist_item_id INTEGER NOT NULL REFERENCES checklist_items(id) ON DELETE CASCADE,
                        articulo_id INTEGER NOT NULL REFERENCES articulos(id) ON DELETE CASCADE,
                        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        UNIQUE(checklist_item_id, articulo_id)
                    )
                `);
                await sequelize.query(`
                    CREATE TABLE IF NOT EXISTS checklist_equipos (
                        id SERIAL PRIMARY KEY,
                        equipo_id INTEGER NOT NULL REFERENCES camionetas(id) ON DELETE CASCADE,
                        checklist_item_id INTEGER NOT NULL REFERENCES checklist_items(id) ON DELETE CASCADE,
                        cantidad_requerida INTEGER NOT NULL DEFAULT 1,
                        notas TEXT,
                        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        UNIQUE(equipo_id, checklist_item_id)
                    )
                `);
                console.log('✅ Tablas de checklist verificadas/creadas');

                // Agregar columnas de cumplimiento si no existen
                try {
                    await sequelize.query(`ALTER TABLE checklist_equipos ADD COLUMN IF NOT EXISTS cantidad_actual INTEGER NOT NULL DEFAULT 0`);
                    await sequelize.query(`ALTER TABLE checklist_equipos ADD COLUMN IF NOT EXISTS cumplido BOOLEAN NOT NULL DEFAULT FALSE`);
                    console.log('✅ Columnas de cumplimiento verificadas');
                } catch (colErr) {
                    // Las columnas ya existen, OK
                }
            } catch (checklistErr) {
                console.log('⚠️ Error con tablas de checklist:', checklistErr.message);
            }

            // Auto-migración de herramientas de renta
            await ejecutarAutoMigracion();

            // Verificar/crear tabla de almacenes
            console.log('🔍 Verificando tabla almacenes...');
            try {
                const [almacenesTableCheck] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'almacenes'"
                );
                const almacenesTableExists = parseInt(almacenesTableCheck[0].count) > 0;

                if (!almacenesTableExists) {
                    console.log('🔄 Creando sistema de almacenes...');

                    const fs = await import('fs');
                    const path = await import('path');
                    const { fileURLToPath } = await import('url');

                    const __filename = fileURLToPath(import.meta.url);
                    const __dirname = path.dirname(__filename);
                    const migrationPath = path.join(__dirname, 'migrations', 'create-tabla-almacenes.sql');

                    try {
                        const migrationSQL = fs.readFileSync(migrationPath, 'utf8');
                        // Strip comment lines first, then split by semicolons
                        const cleanedSQL = migrationSQL
                            .split('\n')
                            .filter(line => !line.trim().startsWith('--'))
                            .join('\n');
                        const statements = cleanedSQL
                            .split(';')
                            .map(s => s.trim())
                            .filter(s => s.length > 0);

                        for (const stmt of statements) {
                            try {
                                await sequelize.query(stmt);
                                console.log(`  ✅ OK`);
                            } catch (stmtErr) {
                                console.log(`  ⚠️ Statement skipped: ${stmtErr.message.substring(0, 100)}`);
                            }
                        }
                        console.log('✅ Sistema de almacenes creado exitosamente');
                    } catch (migrationError) {
                        console.error('⚠️ Error al crear tabla almacenes:', migrationError.message);
                    }
                } else {
                    console.log('✅ Tabla almacenes ya existe');

                    // Fix: renombrar columnas camelCase a snake_case si existen
                    try {
                        await sequelize.query('ALTER TABLE almacenes RENAME COLUMN "createdAt" TO created_at');
                        console.log('  ✅ Renombrada createdAt → created_at en almacenes');
                    } catch (e) { /* ya renombrada o no existe */ }
                    try {
                        await sequelize.query('ALTER TABLE almacenes RENAME COLUMN "updatedAt" TO updated_at');
                        console.log('  ✅ Renombrada updatedAt → updated_at en almacenes');
                    } catch (e) { /* ya renombrada o no existe */ }

                    // Verificar si la tabla está vacía
                    const [countCheck] = await sequelize.query('SELECT COUNT(*) FROM almacenes');
                    if (parseInt(countCheck[0].count) === 0) {
                        console.log('🔄 Tabla almacenes vacía, poblando desde ubicaciones...');
                        await sequelize.query(`
                            INSERT INTO almacenes (nombre, descripcion, created_at, updated_at)
                            SELECT DISTINCT almacen, CONCAT('Almacén ', almacen, ' (migrado automáticamente)'), NOW(), NOW()
                            FROM ubicaciones
                            WHERE almacen IS NOT NULL AND almacen != ''
                            ON CONFLICT (nombre) DO NOTHING
                        `);
                        console.log('✅ Almacenes poblados');
                    }

                    // Verificar si almacen_id existe en ubicaciones
                    const [colCheck] = await sequelize.query(
                        "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'ubicaciones' AND column_name = 'almacen_id'"
                    );
                    if (parseInt(colCheck[0].count) === 0) {
                        console.log('🔄 Agregando columna almacen_id a ubicaciones...');
                        await sequelize.query('ALTER TABLE ubicaciones ADD COLUMN IF NOT EXISTS almacen_id INTEGER REFERENCES almacenes(id)');
                    }

                    // Siempre intentar poblar almacen_id
                    await sequelize.query('UPDATE ubicaciones u SET almacen_id = a.id FROM almacenes a WHERE u.almacen = a.nombre AND u.almacen_id IS NULL');
                    console.log('✅ almacen_id sincronizado');

                    // Verificar y crear tabla almacen_categorias si no existe
                    const [pivotCheck] = await sequelize.query(
                        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'almacen_categorias'"
                    );
                    if (parseInt(pivotCheck[0].count) === 0) {
                        console.log('🔄 Creando tabla almacen_categorias...');
                        await sequelize.query(`
                            CREATE TABLE IF NOT EXISTS almacen_categorias (
                                id SERIAL PRIMARY KEY,
                                almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
                                categoria_id INTEGER NOT NULL REFERENCES categorias(id) ON DELETE CASCADE,
                                created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
                                updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
                                UNIQUE(almacen_id, categoria_id)
                            )
                        `);
                        await sequelize.query(`
                            INSERT INTO almacen_categorias (almacen_id, categoria_id, created_at, updated_at)
                            SELECT a.id, c.id, NOW(), NOW()
                            FROM almacenes a CROSS JOIN categorias c
                            ON CONFLICT (almacen_id, categoria_id) DO NOTHING
                        `);
                        console.log('✅ Tabla almacen_categorias creada y poblada');
                    } else {
                        // Fix: renombrar columnas camelCase a snake_case
                        try { await sequelize.query('ALTER TABLE almacen_categorias RENAME COLUMN "createdAt" TO created_at'); } catch (e) { }
                        try { await sequelize.query('ALTER TABLE almacen_categorias RENAME COLUMN "updatedAt" TO updated_at'); } catch (e) { }

                        const [pivotCountCheck] = await sequelize.query('SELECT COUNT(*) FROM almacen_categorias');
                        if (parseInt(pivotCountCheck[0].count) === 0) {
                            console.log('🔄 Poblando almacen_categorias...');
                            await sequelize.query(`
                                INSERT INTO almacen_categorias (almacen_id, categoria_id, created_at, updated_at)
                                SELECT a.id, c.id, NOW(), NOW()
                                FROM almacenes a CROSS JOIN categorias c
                                ON CONFLICT (almacen_id, categoria_id) DO NOTHING
                            `);
                            console.log('✅ almacen_categorias poblada');
                        }
                    }

                    // Crear índices
                    try {
                        await sequelize.query('CREATE INDEX IF NOT EXISTS idx_ubicaciones_almacen_id ON ubicaciones(almacen_id)');
                        await sequelize.query('CREATE INDEX IF NOT EXISTS idx_almacen_categorias_almacen_id ON almacen_categorias(almacen_id)');
                        await sequelize.query('CREATE INDEX IF NOT EXISTS idx_almacen_categorias_categoria_id ON almacen_categorias(categoria_id)');
                    } catch (idxErr) { }
                }
            } catch (almacenesError) {
                console.error('⚠️ Error con tabla almacenes:', almacenesError.message);
            }

            // Migración: agregar tipos faltantes al enum de notificaciones
            try {
                console.log('🔍 Verificando enum de notificaciones...');
                const tiposFaltantes = [
                    'solicitud_cancelada',
                    'solicitud_creada',
                    'orden_creada',
                    'orden_enviada',
                    'orden_recibida',
                    'orden_anulada',
                    'pedido_creado',
                    'orden_completada_manual'
                ];
                for (const tipo of tiposFaltantes) {
                    try {
                        await sequelize.query(`ALTER TYPE "enum_notificaciones_tipo" ADD VALUE IF NOT EXISTS '${tipo}'`);
                    } catch (e) {
                        // Ignorar si ya existe
                    }
                }
                console.log('✅ Enum de notificaciones actualizado');
            } catch (enumError) {
                console.log('⚠️ Error al actualizar enum notificaciones:', enumError.message);
            }

            // Migración: agregar estados pendiente_aprobacion y rechazada al enum de ordenes_compra
            try {
                console.log('🔍 Verificando enum de ordenes_compra...');
                const estadosFaltantes = ['pendiente_aprobacion', 'rechazada'];
                for (const estado of estadosFaltantes) {
                    try {
                        await sequelize.query(`ALTER TYPE "enum_ordenes_compra_estado" ADD VALUE IF NOT EXISTS '${estado}'`);
                    } catch (e) {
                        // Ignorar si ya existe
                    }
                }
                // Agregar columnas nuevas si no existen
                await sequelize.query(`ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS motivo_rechazo TEXT`);
                await sequelize.query(`ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS aprobado_por_id INTEGER REFERENCES usuarios(id)`);
                await sequelize.query(`ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS fecha_aprobacion TIMESTAMP WITH TIME ZONE`);
                console.log('✅ Enum y columnas de ordenes_compra actualizados');
            } catch (ordenError) {
                console.log('⚠️ Error al actualizar ordenes_compra:', ordenError.message);
            }

            // Verificar/crear tabla de rollos_membrana
            console.log('🔍 Verificando tabla rollos_membrana...');
            try {
                const [rollosTableCheck] = await sequelize.query(
                    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'rollos_membrana'"
                );
                const rollosTableExists = parseInt(rollosTableCheck[0].count) > 0;

                let needsRecreate = false;

                if (rollosTableExists) {
                    // Verificar si el tipo de la columna estado es correcto
                    const [colCheck] = await sequelize.query(
                        "SELECT data_type, udt_name FROM information_schema.columns WHERE table_name = 'rollos_membrana' AND column_name = 'estado'"
                    );
                    const colType = colCheck[0]?.udt_name || '';

                    // Verificar si tiene columna created_at (snake_case, requerido por underscored:true)
                    const [tsCheck] = await sequelize.query(
                        "SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'rollos_membrana' AND column_name = 'created_at'"
                    );
                    const hasCreatedAt = parseInt(tsCheck[0].count) > 0;

                    if (colType !== 'enum_rollos_membrana_estado') {
                        console.log(`🔄 Columna estado tiene tipo '${colType}', necesita ENUM. Recreando tabla...`);
                        needsRecreate = true;
                    } else if (!hasCreatedAt) {
                        console.log('🔄 Tabla tiene timestamps camelCase, necesita snake_case. Recreando...');
                        needsRecreate = true;
                    } else {
                        console.log('✅ Tabla rollos_membrana ya existe con schema correcto');
                    }
                } else {
                    needsRecreate = true;
                    console.log('🔄 Tabla rollos_membrana no existe, creando...');
                }

                if (needsRecreate) {
                    // Paso 1: Limpiar tabla y tipo existentes
                    await sequelize.query('DROP TABLE IF EXISTS rollos_membrana CASCADE');
                    await sequelize.query('DROP TYPE IF EXISTS "enum_rollos_membrana_estado" CASCADE');

                    // Paso 2: Crear tipo ENUM
                    await sequelize.query("CREATE TYPE \"enum_rollos_membrana_estado\" AS ENUM ('disponible', 'en_uso', 'agotado')");

                    // Paso 3: Crear tabla
                    await sequelize.query(`
                        CREATE TABLE rollos_membrana (
                            id SERIAL PRIMARY KEY,
                            articulo_id INTEGER NOT NULL REFERENCES articulos(id),
                            identificador VARCHAR(100) NOT NULL UNIQUE,
                            metraje_total DECIMAL(10, 2) NOT NULL,
                            metraje_restante DECIMAL(10, 2) NOT NULL,
                            color VARCHAR(100),
                            estado "enum_rollos_membrana_estado" NOT NULL DEFAULT 'disponible',
                            fecha_ingreso DATE NOT NULL DEFAULT CURRENT_DATE,
                            observaciones TEXT,
                            activo BOOLEAN NOT NULL DEFAULT TRUE,
                            created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                            updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                        )
                    `);

                    // Paso 4: Crear índices
                    await sequelize.query('CREATE INDEX IF NOT EXISTS idx_rollos_membrana_articulo_id ON rollos_membrana(articulo_id)');
                    await sequelize.query('CREATE INDEX IF NOT EXISTS idx_rollos_membrana_estado ON rollos_membrana(estado)');
                    await sequelize.query('CREATE INDEX IF NOT EXISTS idx_rollos_membrana_activo ON rollos_membrana(activo)');

                    console.log('✅ Tabla rollos_membrana creada exitosamente');
                }

                // Migración de datos: crear rollos iniciales para artículos existentes
                const [rollosCount] = await sequelize.query("SELECT COUNT(*) FROM rollos_membrana");
                const totalRollos = parseInt(rollosCount[0].count);

                if (totalRollos === 0) {
                    console.log('🔄 Migrando stock existente de membranas a rollos...');

                    // Obtener artículos del almacén Membranas con stock > 0
                    const [articulosMembrana] = await sequelize.query(`
                        SELECT a.id, a.nombre, a.stock_actual
                        FROM articulos a
                        JOIN ubicaciones u ON a.ubicacion_id = u.id
                        WHERE u.almacen = 'Membranas'
                          AND a.activo = true
                          AND a.stock_actual > 0
                        ORDER BY a.id
                    `);

                    if (articulosMembrana.length > 0) {
                        let contador = 1;
                        for (const art of articulosMembrana) {
                            const identificador = `R-${String(contador).padStart(3, '0')}`;
                            const metraje = parseFloat(art.stock_actual);
                            try {
                                await sequelize.query(`
                                    INSERT INTO rollos_membrana (articulo_id, identificador, metraje_total, metraje_restante, estado, fecha_ingreso, activo, created_at, updated_at)
                                    VALUES ($1, $2, $3, $3, 'disponible', CURRENT_DATE, true, NOW(), NOW())
                                `, {
                                    bind: [art.id, identificador, metraje]
                                });
                                console.log(`  ✅ Rollo "${identificador}" → ${art.nombre} (${metraje}m)`);
                                contador++;
                            } catch (insertErr) {
                                console.error(`  ⚠️ Error creando rollo para ${art.nombre}:`, insertErr.message);
                            }
                        }
                        console.log(`✅ ${contador - 1} rollos iniciales creados desde stock existente`);
                    } else {
                        console.log('ℹ️ No hay artículos de membrana con stock para migrar');
                    }
                }
            } catch (rollosError) {
                console.error('⚠️ Error con tabla rollos_membrana:', rollosError.message);
            }
        }

        // Cola de avisos de WhatsApp (la consume el bot contable) — dev y prod
        try {
            const { AvisoWhatsApp } = await import('./src/models/index.js');
            await AvisoWhatsApp.sync({ force: false });
            // sync no agrega columnas a una tabla que ya existe
            await sequelize.query("ALTER TABLE avisos_whatsapp ADD COLUMN IF NOT EXISTS tipo VARCHAR(30) NOT NULL DEFAULT 'informativo'");
            await sequelize.query("ALTER TABLE avisos_whatsapp ADD COLUMN IF NOT EXISTS referencia_id INTEGER");
            // A9 · PLA-06: el aviso de autorización que reemplazó a este (la orden se editó y se volvió a pedir)
            await sequelize.query("ALTER TABLE avisos_whatsapp ADD COLUMN IF NOT EXISTS reemplazado_por_id INTEGER");
            // D7 · PLA-18: los avisos que pasan de noche y en domingo con HORARIO_AVISOS (AVISOS_URGENTES vacía = ninguno)
            await sequelize.query("ALTER TABLE avisos_whatsapp ADD COLUMN IF NOT EXISTS urgente BOOLEAN NOT NULL DEFAULT FALSE");
            // C4 paso 3 · PLA-16: datos del aviso «Llegó material» (orden, folio de la factura y foto) con LLEGADA_CON_DATOS
            await sequelize.query("ALTER TABLE avisos_whatsapp ADD COLUMN IF NOT EXISTS datos JSONB");
            console.log('✅ Tabla avisos_whatsapp verificada');
        } catch (avisosErr) {
            console.error('⚠️ Error verificando tabla avisos_whatsapp:', avisosErr.message);
        }

        // Puertas entre sistemas (PLA-13): tablas nuevas, cada una con su propio sync (crea si no existe; nunca alter).
        try {
            const { default: LlaveSistema } = await import('./src/models/LlaveSistema.js');
            const { default: Idempotencia } = await import('./src/models/Idempotencia.js');
            await LlaveSistema.sync();
            await Idempotencia.sync();
            console.log('✅ Tablas de las puertas entre sistemas verificadas (llaves_sistemas, idempotencia_sistemas)');
        } catch (puertasErr) {
            console.error('⚠️ Error verificando las tablas de las puertas entre sistemas:', puertasErr.message);
        }

        // B1 · PLA-14: bitácora de los avisos de Carla y Julia a Producción (su propio sync: crea si no existe; nunca alter)
        try {
            const { default: BitacoraAviso } = await import('./src/models/BitacoraAviso.js');
            await BitacoraAviso.sync();
            console.log('✅ Tabla bitacora_avisos verificada');
        } catch (bitacoraErr) {
            console.error('⚠️ Error verificando la tabla bitacora_avisos:', bitacoraErr.message);
        }

        // 23-oct: pedidos de los encargados a Almacén (su propio sync: crea si no existe; nunca alter)
        try {
            const { default: SolicitudAlmacen } = await import('./src/models/SolicitudAlmacen.js');
            await SolicitudAlmacen.sync();
            console.log('✅ Tabla solicitudes_almacen verificada');
        } catch (almacenErr) {
            console.error('⚠️ Error verificando la tabla solicitudes_almacen:', almacenErr.message);
        }

        // 27-oct: el ticket de cada orden de salida lo sube el servidor a Drive (su propio sync: crea si no existe; nunca alter)
        try {
            const { default: TicketDrive } = await import('./src/models/TicketDrive.js');
            await TicketDrive.sync();
            console.log('✅ Tabla tickets_drive verificada');
        } catch (ticketDriveErr) {
            console.error('⚠️ Error verificando la tabla tickets_drive:', ticketDriveErr.message);
        }

        // 28-oct: panel de calidad (3G Calidad). Seis tablas, cada una con su propio sync (crea si no existe; nunca alter).
        // Se crean siempre; con PANEL_CALIDAD apagada nada las escribe.
        try {
            const { MODELOS_CALIDAD } = await import('./src/models/Calidad.js');
            for (const modelo of MODELOS_CALIDAD) await modelo.sync();
            console.log('✅ Tablas de calidad verificadas');
        } catch (calidadErr) {
            console.error('⚠️ Error verificando las tablas de calidad:', calidadErr.message);
        }

        // C4 · PLA-16: la historia de la orden de compra (su propio sync: crea si no existe; nunca alter)
        try {
            const { default: OrdenSeguimiento } = await import('./src/models/OrdenSeguimiento.js');
            await OrdenSeguimiento.sync();
            console.log('✅ Tabla orden_seguimiento verificada');
        } catch (seguimientoErr) {
            console.error('⚠️ Error verificando la tabla orden_seguimiento:', seguimientoErr.message);
        }

        // B3 · PLA-20: ficha maestra de proveedores y crédito de CTAS CRÉDITO (su propio sync: crea si no existe; nunca alter)
        try {
            const { ProveedorFicha, ProveedorCredito } = await import('./src/models/Proveedor.js');
            await ProveedorFicha.sync();
            await ProveedorCredito.sync();
            console.log('✅ Tablas proveedores_ficha y proveedores_credito verificadas');
        } catch (fichaErr) {
            console.error('⚠️ Error verificando las tablas de la ficha de proveedores:', fichaErr.message);
        }

        // 20-dic-2026: órdenes al proveedor por el WhatsApp de Oficina (su propio sync: crea si no existe; nunca alter)
        try {
            const { ProveedorEnvio, OrdenEnvio } = await import('./src/models/EnvioProveedor.js');
            await ProveedorEnvio.sync();
            await OrdenEnvio.sync();
            console.log('✅ Tablas proveedores_envio y ordenes_envio verificadas');
        } catch (envioErr) {
            console.error('⚠️ Error verificando las tablas de envío a proveedores:', envioErr.message);
        }

        // 23-dic-2026: artículos que Almacén agregó al conteo cíclico (su propio sync: crea si no existe; nunca alter)
        try {
            const { default: ConteoCicloExtra } = await import('./src/models/ConteoCicloExtra.js');
            await ConteoCicloExtra.sync();
            console.log('✅ Tabla conteo_ciclo_extras verificada');
        } catch (cicloErr) {
            console.error('⚠️ Error verificando la tabla conteo_ciclo_extras:', cicloErr.message);
        }

        // D1 · PLA-15: último latido de la línea del contable (su propio sync: crea si no existe; nunca alter)
        try {
            const { default: LatidoSistema } = await import('./src/models/LatidoSistema.js');
            await LatidoSistema.sync();
            console.log('✅ Tabla latidos_sistemas verificada');
        } catch (latidoErr) {
            console.error('⚠️ Error verificando la tabla latidos_sistemas:', latidoErr.message);
        }

        // E1 · PLA-23: entrar con Cuentas 3G. Con CUENTAS3G_MODO apagado (o incompleto) solo lo dice en el registro; si
        // está encendido crea sus dos tablas (su propio sync, nunca alter), carga la última lista de versiones guardada y
        // la pide cada minuto sin detener el arranque. Nunca tumba el servidor.
        try {
            const { iniciarCuentas3g } = await import('./src/services/cuentas3g.service.js');
            await iniciarCuentas3g();
        } catch (c3gErr) {
            console.error('⚠️ Error preparando la entrada con Cuentas 3G:', c3gErr.message);
        }

        // Tickets de salida ya vistos en la carpeta del proyecto — aplica en dev y prod.
        // Sirve para no repetir el aviso 🎫 al grupo de PRODUCCIÓN en cada barrido.
        try {
            await sequelize.query(
                "ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS archivos_ticket JSON"
            );
            console.log('✅ Columna archivos_ticket verificada en produccion_proyectos');
        } catch (ticketColErr) {
            console.error('⚠️ Error verificando archivos_ticket:', ticketColErr.message);
        }

        // C7 · PLA-17: el sí o el no de Producción por WhatsApp (la manda Finanzas). Fuera del modelo: el JSON de los
        // proyectos no cambia; solo el tablero lo suma cuando hay uno vigente.
        try {
            await sequelize.query(
                "ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS pronostico_whatsapp JSONB"
            );
            console.log('✅ Columna pronostico_whatsapp verificada en produccion_proyectos');
        } catch (pronosticoErr) {
            console.error('⚠️ Error verificando pronostico_whatsapp:', pronosticoErr.message);
        }

        // 11-nov-2026: historial de reaperturas de Manufactura por falla de instalación (lista que solo crece). Fuera del
        // modelo, como pronostico_whatsapp: el JSON de los proyectos no cambia.
        try {
            await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS reaperturas JSONB");
            console.log('✅ Columna reaperturas verificada en produccion_proyectos');
        } catch (reaperturasErr) {
            console.error('⚠️ Error verificando reaperturas:', reaperturasErr.message);
        }

        // C1 · PLA-19: el ID 3G de la obra (dato, nunca llave) en el proyecto y en sus tickets. Fuera de los modelos: el
        // JSON de proyectos y tickets no cambia. Sin EMPATE_POR_OBRA quedan vacías.
        try {
            await sequelize.query("ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS obra_id VARCHAR(16)");
            await sequelize.query("ALTER TABLE movimientos ADD COLUMN IF NOT EXISTS obra_id VARCHAR(16)");
            const { empatePorObra } = await import('./src/services/obraId.service.js');
            console.log(`✅ Columnas obra_id (ID 3G) verificadas en produccion_proyectos y movimientos (EMPATE_POR_OBRA ${empatePorObra() ? 'encendida' : 'apagada'})`);
        } catch (obraIdErr) {
            console.error('⚠️ Error verificando las columnas obra_id:', obraIdErr.message);
        }

        // Ventana de conteo de 7 días en órdenes de compra — aplica en dev y prod
        try {
            await sequelize.query(
                "ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS conteo_hasta TIMESTAMP WITH TIME ZONE"
            );
            await sequelize.query(
                "ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS conteo_cerrado BOOLEAN NOT NULL DEFAULT false"
            );
            await sequelize.query(
                "ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS cierre_incompleto JSONB"
            );
            // D6 · PLA-18: cuándo se avisó en Compras que la orden se cancela al día siguiente (CANCELACION_PROGRAMADA).
            // No está en el modelo: solo la lee y la escribe la tarea programada, así el JSON de las órdenes no cambia.
            await sequelize.query(
                "ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS cancelacion_avisada_at TIMESTAMP WITH TIME ZONE"
            );
            console.log('✅ Columnas de ventana de conteo verificadas en ordenes_compra');
        } catch (conteoErr) {
            console.error('⚠️ Error verificando columnas de conteo:', conteoErr.message);
        }

        // Tipos nuevos de solicitud de cambio — aplica en dev y prod
        // (el ENUM de Postgres no se actualiza solo al cambiar el modelo)
        try {
            for (const tipo of ['reactivar_articulo', 'cambio_codigo']) {
                await sequelize.query(
                    `ALTER TYPE "enum_solicitudes_cambio_tipo" ADD VALUE IF NOT EXISTS '${tipo}'`
                );
            }
            console.log('✅ Tipos de solicitudes_cambio verificados');
        } catch (scEnumErr) {
            console.error('⚠️ Error verificando tipos de solicitudes_cambio:', scEnumErr.message);
        }

        // Destino de los movimientos rápidos (camioneta/área) — aplica en dev y prod
        try {
            await sequelize.query(
                "ALTER TABLE movimientos ADD COLUMN IF NOT EXISTS destino_tipo VARCHAR(20)"
            );
            await sequelize.query(
                "ALTER TABLE movimientos ADD COLUMN IF NOT EXISTS destino_area VARCHAR(50)"
            );
            console.log('✅ Columnas destino_tipo/destino_area verificadas en movimientos');
        } catch (destErr) {
            console.error('⚠️ Error verificando columnas de destino en movimientos:', destErr.message);
        }

        // Tickets «Por revisar · cierre de obra» (A6 · PLA-05) — aplica en dev y prod.
        // Solo agrega columnas (nunca alter): sin la bandera CIERRE_OBRA_RESPETA_ENTREGADO quedan en false/null.
        try {
            await sequelize.query(
                "ALTER TABLE movimientos ADD COLUMN IF NOT EXISTS revision_requerida BOOLEAN NOT NULL DEFAULT FALSE"
            );
            await sequelize.query(
                "ALTER TABLE movimientos ADD COLUMN IF NOT EXISTS revision_motivo TEXT"
            );
            await sequelize.query(
                "ALTER TABLE movimientos ADD COLUMN IF NOT EXISTS revision_desde TIMESTAMP WITH TIME ZONE"
            );
            const { cierreRespetaEntregado } = await import('./src/services/pedidosCleanup.service.js');
            console.log(`✅ Columnas de revisión por cierre de obra verificadas en movimientos (CIERRE_OBRA_RESPETA_ENTREGADO ${cierreRespetaEntregado() ? 'encendida' : 'apagada'})`);
        } catch (revErr) {
            console.error('⚠️ Error verificando columnas de revisión en movimientos:', revErr.message);
        }

        // Aislamiento por almacén (categorías y ubicaciones) — aplica en dev y prod
        try {
            console.log('🔍 Verificando aislamiento por almacén (categorías/ubicaciones)...');
            const fs = await import('fs');
            const path = await import('path');
            const { fileURLToPath } = await import('url');
            const __filename = fileURLToPath(import.meta.url);
            const __dirname = path.dirname(__filename);
            const migrationPath = path.join(__dirname, 'migrations', '20260507_aislamiento_almacenes.sql');
            const migrationSQL = fs.readFileSync(migrationPath, 'utf8');
            await sequelize.query(migrationSQL);
            console.log('✅ Aislamiento por almacén aplicado/verificado');
        } catch (aisErr) {
            console.error('⚠️ Error aplicando aislamiento por almacén:', aisErr.message);
        }

        // Tabla de configuración global (interruptores del sistema) — aplica en dev y prod
        try {
            console.log('🔍 Verificando tabla configuracion...');
            await sequelize.query(`
                CREATE TABLE IF NOT EXISTS configuracion (
                    id SERIAL PRIMARY KEY,
                    clave VARCHAR(100) NOT NULL UNIQUE,
                    valor TEXT,
                    descripcion TEXT,
                    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
            `);
            // Sembrar el interruptor de ajuste directo de almacén (apagado por defecto)
            await sequelize.query(`
                INSERT INTO configuracion (clave, valor, descripcion, created_at, updated_at)
                VALUES ('almacen_ajuste_directo', 'false',
                        'Permite que el rol almacen aplique entradas/salidas de stock sin aprobación del administrador',
                        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                ON CONFLICT (clave) DO NOTHING;
            `);
            console.log('✅ Tabla configuracion lista');
        } catch (configErr) {
            console.error('⚠️ Error con tabla configuracion:', configErr.message);
        }

        // Tarea de UNA SOLA VEZ: dejar en cero las solicitudes pendientes (aprobar o eliminar).
        // Protegida con la marca 'pendientes_procesadas_v1' para no repetirse en cada arranque.
        try {
            const [marca] = await sequelize.query(
                "SELECT valor FROM configuracion WHERE clave = 'pendientes_procesadas_v1'"
            );
            const yaProcesado = marca[0]?.valor === 'true';
            if (!yaProcesado) {
                console.log('🧹 Ejecutando limpieza única de solicitudes pendientes...');
                const { procesarPendientesUnaVez } = await import('./src/utils/procesarPendientes.js');
                await procesarPendientesUnaVez();
                await sequelize.query(`
                    INSERT INTO configuracion (clave, valor, descripcion, created_at, updated_at)
                    VALUES ('pendientes_procesadas_v1', 'true',
                            'Marca: ya se procesaron (aprobar/eliminar) las solicitudes pendientes una vez',
                            CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    ON CONFLICT (clave) DO UPDATE SET valor = 'true', updated_at = CURRENT_TIMESTAMP;
                `);
                console.log('✅ Marca pendientes_procesadas_v1 establecida (no se repetirá)');
            }
        } catch (procErr) {
            console.error('⚠️ Error procesando pendientes (no crítico):', procErr.message);
        }

        // ⚠️ DESACTIVADO: la reparación reasignaba categorías de SKUs modificados manualmente.
        // Si necesita reactivarse, evaluar primero si los SKUs ya están consistentes.
        // try {
        //     console.log('🔧 Verificando reparación de aislamiento (categorías por SKU)...');
        //     const fs = await import('fs');
        //     const path = await import('path');
        //     const { fileURLToPath } = await import('url');
        //     const __filename = fileURLToPath(import.meta.url);
        //     const __dirname = path.dirname(__filename);
        //     const repairPath = path.join(__dirname, 'migrations', '20260507_reparar_aislamiento.sql');
        //     const repairSQL = fs.readFileSync(repairPath, 'utf8');
        //     await sequelize.query(repairSQL);
        //     console.log('✅ Reparación de aislamiento aplicada/verificada');
        // } catch (repErr) {
        //     console.error('⚠️ Error en reparación de aislamiento:', repErr.message);
        // }

        // ⚠️ DESACTIVADAS — movieron SKUs incorrectamente, no se ejecutan más en arranques.
        // Las migraciones siguen disponibles en backend/migrations/ para uso manual si se requiere.
        //
        // 20260508_almacen_herramientas.sql  → creó almacén "Herramientas" y movió es_herramienta=true.
        //   ⚠️ Posibles SKUs movidos por error: los que tenían es_herramienta=true sin serlo realmente.
        //
        // 20260508_convertir_unidades_a_skus.sql → convirtió cada unidad_herramienta_renta en SKU.
        //   ⚠️ Pudo crear SKUs duplicados en almacén Herramientas.

        // Tabla secciones (CRUD por almacén) + FK seccion_id en articulos
        try {
            console.log('🔍 Verificando tabla secciones...');
            const fs = await import('fs');
            const path = await import('path');
            const { fileURLToPath } = await import('url');
            const __filename = fileURLToPath(import.meta.url);
            const __dirname = path.dirname(__filename);
            const seccionesPath = path.join(__dirname, 'migrations', '20260507_secciones.sql');
            const seccionesSQL = fs.readFileSync(seccionesPath, 'utf8');
            await sequelize.query(seccionesSQL);
            console.log('✅ Tabla secciones verificada');
        } catch (secErr) {
            console.error('⚠️ Error con tabla secciones:', secErr.message);
        }

        // ⚠️ DESACTIVADO: la deduplicación borraba categorías/ubicaciones consideradas
        // duplicadas y reasignaba SKUs, lo cual sobrescribió cambios manuales.
        // Solo reactivar cuando se sepa que NO hay edits manuales pendientes.
        // try {
        //     console.log('🧹 Verificando deduplicación (categorías/ubicaciones por almacén)...');
        //     const fs = await import('fs');
        //     const path = await import('path');
        //     const { fileURLToPath } = await import('url');
        //     const __filename = fileURLToPath(import.meta.url);
        //     const __dirname = path.dirname(__filename);
        //     const dedupPath = path.join(__dirname, 'migrations', '20260507_dedup_aislamiento.sql');
        //     const dedupSQL = fs.readFileSync(dedupPath, 'utf8');
        //     await sequelize.query(dedupSQL);
        //     console.log('✅ Deduplicación aplicada/verificada');
        // } catch (dedErr) {
        //     console.error('⚠️ Error en deduplicación:', dedErr.message);
        // }

        // Iniciar servidor
        app.listen(PORT, async () => {
            console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
            console.log(`📦 Ambiente: ${process.env.NODE_ENV || 'development'}`);

            // Iniciar cron jobs
            iniciarCronJobs();

            // Iniciar worker de procesamiento de imágenes
            const { iniciarWorker } = await import('./src/workers/imageProcessingWorker.js');
            iniciarWorker();
        });
    } catch (error) {
        console.error('❌ Error al iniciar el servidor:', error);
        process.exit(1);
    }
};

startServer();

export default app;
