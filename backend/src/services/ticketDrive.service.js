/**
 * El ticket de cada Orden de salida se sube solo a la carpeta de Drive de su proyecto (27-oct-2026, pedido del dueño:
 * «automático por servidor, siempre después de crear un pedido, sin tener que presionar otro botón»).
 *
 * Antes lo subía el navegador de quien creaba la orden (PedidoPage › uploadTicketDrive): si cerraba la pestaña, se
 * caía la señal o el PDF fallaba, el ticket no llegaba a Drive. Ahora:
 * 1. crearPedido, ya guardada la orden, llama a encolarTicketDrive: anota el ticket en tickets_drive y lo sube en
 *    seguida, sin hacer esperar a quien creó la orden.
 * 2. El servidor arma el MISMO PDF que se descarga (utils/ticketPDF.js), busca la carpeta del proyecto como siempre
 *    (drive_folder_id del proyecto; si no, la busca en Drive por nombre) y lo sube con la cuenta dueña de la carpeta
 *    PRODUCCION (las credenciales GOOGLE_OAUTH_* que ya usa uploadTicket). Avisa al grupo de PRODUCCIÓN una sola vez.
 * 3. Si falla (Drive caído, permiso vencido, el proyecto todavía sin carpeta), lo reintenta cada 10 minutos con
 *    espera creciente, hasta 7 días. Si a la hora no ha llegado, /api/inicio3g/v1/salud lo avisa con el motivo.
 *
 * Bandera TICKET_DRIVE_DESDE_SERVIDOR: viene ENCENDIDA (lo pidió el dueño); con `0` se regresa a como era: el servidor
 * no sube nada y la pantalla lo vuelve a subir desde el navegador (lo sabe por `ticket_drive` en la respuesta).
 *
 * TAL-01 (10-dic-2026): con TALLER_TICKETS_B2 y TALLER_PRODUCCION_B2, los tickets de obras de 2027 se guardan en B2
 * y se abren con sesión desde la ventana de la obra. Los tickets de obras de 2026 siguen en Drive.
 * Con nombre repetido y alguna obra de 2027, el ticket espera «sin carpeta» en vez de adivinar la carpeta de Drive.
 */
import { Op } from 'sequelize';
import { Movimiento, DetalleMovimiento, Articulo, Usuario, Categoria, Ubicacion, ProduccionProyecto } from '../models/index.js';
import TicketDrive from '../models/TicketDrive.js';
import { buscarCarpetaProyecto, uploadTicket, driveEscrituraConfigurada, carpetaEstable } from './googleDrive.service.js';
import { sequelize } from '../config/database.js';
import { leerLlave, ANIO_BASE } from '../utils/aniosTaller.js';
import { mismosProyectos } from './pedidosCleanup.service.js';
import { avisarTicketSubido } from './avisosProduccion.service.js';
import { generarTicketPDF } from '../utils/ticketPDF.js';
import { anotarCorrida } from '../utils/agendaPlanta.js';
// TAL-01 (10-dic-2026): los tickets de 2027 usan el mismo almacén que sus planos.
import { configB2, esObraDe2027, guardarPDFEnObraB2, produccionB2Encendida } from './produccionB2.service.js';
// 10-dic-2026 · Los tickets nuevos del corte conservan la obra original y solo se guardan en B2.
import { taller2027SinDrive, driveNoEntra } from '../config/taller2027.js';

const MINUTOS_ENTRE_VUELTAS = 10;
const DIAS_REINTENTANDO = 7;
const POR_VUELTA = 20;
// Un ticket que lleva más de esto sin llegar a Drive (por error o porque su proyecto no tiene carpeta) levanta aviso en
// /salud: la pantalla ya no enseña el error, y así alguien revisa el nombre o la carpeta (o lo sube a mano).
const MINUTOS_PARA_AVISAR = 60;

/** Encendida salvo que diga 0 (o no / false / off). */
export const ticketDriveDesdeServidor = () =>
    !['0', 'no', 'false', 'off'].includes(String(process.env.TICKET_DRIVE_DESDE_SERVIDOR ?? '').trim().toLowerCase());

// TAL-01 (10-dic-2026): solo se guarda en B2 si la ventana de la obra también lo puede leer.
export const BANDERA_TICKETS_B2 = 'TALLER_TICKETS_B2';
export const ticketsB2Encendida = (env = process.env) =>
    taller2027SinDrive(env) || (
        ['1', 'true', 'si', 'sí', 'on', 'encendida'].includes(String(env[BANDERA_TICKETS_B2] ?? '').trim().toLowerCase())
        && produccionB2Encendida(env)
    );

// 10-dic-2026 · Sin una obra inequívoca, la cola espera y la pantalla explica qué falta.
export const motivoTicketSinObra = 'No se encontró una sola obra para este ticket. Revisa el nombre y si hay obras repetidas.';

/** Desde cuándo se reintenta tras `intentos` fallidos: 10, 20, 40, 80, 160 minutos y luego cada 3 horas. */
export const siguienteIntento = (intentos, ahora = new Date()) => {
    const minutos = Math.min(MINUTOS_ENTRE_VUELTAS * 2 ** Math.max(0, intentos - 1), 180);
    return new Date(ahora.getTime() + minutos * 60000);
};

/** Por qué no se subió, en palabras (sin datos de la cuenta ni llaves). */
export const motivoLegible = (error) => {
    const texto = String(error?.message || error || '');
    if (error?.code === 'DRIVE_OAUTH_EXPIRADO' || texto.includes('invalid_grant')) {
        return 'El permiso de Google Drive caducó: hay que volver a autorizarlo (scripts/autorizar-drive.mjs)';
    }
    if (texto.includes('no está autorizado') || texto.includes('storage quota')) {
        return 'Drive no está autorizado con la cuenta dueña de la carpeta PRODUCCION (scripts/autorizar-drive.mjs)';
    }
    if (texto.includes('invalid_client') || texto.includes('unauthorized_client')) {
        return 'Google no reconoce GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET: revisar el cliente OAuth';
    }
    return texto.slice(0, 300) || 'Error desconocido al subir a Drive';
};

/** El pedido con lo que pide el PDF (la misma forma que GET /api/pedidos/:id). null si no existe. */
export const cargarPedidoParaTicket = async (movimientoId) => {
    const pedido = await Movimiento.findOne({
        where: { id: movimientoId, tipo: 'pedido' },
        include: [
            { model: Usuario, as: 'usuario', attributes: ['id', 'nombre', 'email', 'rol', 'puesto'] },
            { model: Usuario, as: 'supervisor', attributes: ['id', 'nombre', 'email'] },
            {
                model: DetalleMovimiento,
                as: 'detalles',
                include: [{
                    model: Articulo,
                    as: 'articulo',
                    include: [
                        { model: Categoria, as: 'categoria' },
                        { model: Ubicacion, as: 'ubicacion' }
                    ]
                }]
            }
        ]
    });
    return pedido ? pedido.toJSON() : null;
};

/**
 * La carpeta de Drive del proyecto: primero el drive_folder_id guardado (más rápido que Drive); si no hay, la busca en
 * Drive por nombre y la guarda para la próxima. { carpetaId | null, proyectoObj | null }.
 * Es la misma búsqueda que hacía POST /api/pedidos/ticket-drive (que ahora también la usa).
 *
 * Frente 03 · Con TALLER_CARPETA_ESTABLE y la llave de la obra anotada al crear el ticket (`obraLlave`: «MES_fila» u
 * «OPE_<pedido>»), primero va por la obra. «OPE_<pedido>» es fija: su carpeta aunque la obra ya se llame distinto, y si
 * todavía no tiene, espera (nunca se busca por nombre). «MES_fila» es el renglón del ÍNDICE y cambia de dueño si el
 * renglón se mueve: solo se usa si la obra se sigue llamando como el ticket (mismosProyectos); si no, lo de siempre.
 * Sin llave, o sin la bandera, lo de siempre.
 */
export const carpetaDelProyecto = async (proyecto, { buscar = buscarCarpetaProyecto, obraLlave = null, buscarPorLlave = obraPorLlave } = {}) => {
    if (obraLlave && carpetaEstable()) {
        const obra = await buscarPorLlave(obraLlave);
        const deOperacion = leerLlave(obraLlave)?.origen === 'operacion';
        if (obra && (deOperacion || mismosProyectos(proyecto, obra.nombre))) {
            if (obra.drive_folder_id) return { carpetaId: obra.drive_folder_id, proyectoObj: obra };
            if (deOperacion) return { carpetaId: null, proyectoObj: obra };
        }
    }
    const proyectoObj = await ProduccionProyecto.findOne({
        where: { nombre: proyecto, activo: true },
        attributes: ['id', 'nombre', 'drive_folder_id', 'archivos_ticket', 'spreadsheet_row_id']
    });

    let carpetaId = proyectoObj?.drive_folder_id || null;
    if (!carpetaId) {
        // Frente 03, con cualquier valor de TALLER_CARPETA_ESTABLE: una obra de Operación («OPE_») nunca se busca por
        // nombre; espera la carpeta que Operación le liga (si no, se quedaría para siempre con una carpeta de PRODUCCION
        // 2026). Una obra «AAAA-MES_fila» busca solo en la PRODUCCION de su año. Las de 2026 («MES_fila»), lo de siempre.
        const llave = leerLlave(proyectoObj?.spreadsheet_row_id);
        if (llave?.origen === 'operacion') return { carpetaId: null, proyectoObj };
        const carpeta = llave?.origen === 'indice' && llave.anio !== ANIO_BASE
            ? await buscar(proyecto, null, { anio: llave.anio })
            : await buscar(proyecto);
        if (carpeta) {
            carpetaId = carpeta.id;
            // 2-ene-2027 · La búsqueda sirve para entregar el PDF, sin ligar la obra por nombre.
            if (proyectoObj && !driveNoEntra()) await proyectoObj.update({ drive_folder_id: carpeta.id });
        }
    }
    return { carpetaId, proyectoObj };
};

/**
 * La obra por su llave, activa o no (una obra que ya salió del ÍNDICE o se cerró conserva su carpeta). Para «MES_fila»,
 * carpetaDelProyecto revisa además que el nombre siga cuadrando con el del ticket.
 */
export const obraPorLlave = (llave) => ProduccionProyecto.findOne({
    where: { spreadsheet_row_id: llave },
    attributes: ['id', 'nombre', 'drive_folder_id', 'archivos_ticket']
});

// TAL-01 (10-dic-2026): para B2 se busca la obra en la base, con los datos que indican su año.
const atributosObraDelTicket = ['id', 'nombre', 'drive_folder_id', 'archivos_ticket', 'spreadsheet_row_id', 'fecha_entrada'];
export const obraDelTicket = async (proyecto, {
    obraLlave = null,
    buscarPorLlave = (llave) => ProduccionProyecto.findOne({ where: { spreadsheet_row_id: llave }, attributes: atributosObraDelTicket }),
    buscarPorNombre = (nombre) => ProduccionProyecto.findAll({ where: { nombre, activo: true }, attributes: atributosObraDelTicket, limit: 2 })
} = {}) => {
    if (obraLlave) {
        const obra = await buscarPorLlave(obraLlave);
        const origen = leerLlave(obraLlave)?.origen;
        if (obra && (origen === 'operacion' || (origen === 'indice' && mismosProyectos(proyecto, obra.nombre)))) return obra;
    }
    const obras = await buscarPorNombre(proyecto);
    return obras.length === 1 ? obras[0] : null;
};

// TAL-01 (10-dic-2026): con nombres repetidos se revisan más de dos obras porque una de 2027 puede venir después.
export const homonimosCon2027 = async (proyecto, {
    buscarPorNombre = (nombre) => ProduccionProyecto.findAll({ where: { nombre, activo: true }, attributes: atributosObraDelTicket, limit: 20 })
} = {}) => {
    const obras = await buscarPorNombre(proyecto);
    return obras.length >= 2 && obras.some(esObraDe2027) ? obras.length : 0;
};

// TAL-01 (10-dic-2026): la cola y la pantalla explican cómo resolver el nombre repetido.
export const motivoNombreRepetido = (proyecto, n) =>
    `Hay ${n} obras activas que se llaman "${proyecto}" y al menos una es de 2027: no se sabe a cuál va el ticket. ` +
    'Hay que cambiarle el nombre a una (o cerrar la que ya terminó); el ticket se vuelve a intentar solo';

/* ── Frente 03 · la llave de la obra de cada ticket (columna tickets_drive.obra_llave, fuera del modelo) ── */

let columnaObraLlave = null;
/** Crea la columna la primera vez que hace falta (solo con TALLER_CARPETA_ESTABLE). Aditiva: ADD COLUMN IF NOT EXISTS. */
const asegurarColumnaObraLlave = () => {
    if (!columnaObraLlave) {
        columnaObraLlave = sequelize.query('ALTER TABLE tickets_drive ADD COLUMN IF NOT EXISTS obra_llave VARCHAR(60)')
            .catch((e) => { columnaObraLlave = null; throw e; });
    }
    return columnaObraLlave;
};

/**
 * La llave de la obra a la que va el ticket: la del ÚNICO proyecto activo con ese nombre exacto al crearlo. Con dos o
 * ninguno no se adivina (queda la búsqueda de siempre). Pura.
 */
export const llaveParaTicket = (obras = []) => (obras.length === 1 && obras[0]?.spreadsheet_row_id ? obras[0].spreadsheet_row_id : null);

/** Anota en el ticket la llave de su obra (con la bandera). Nunca lanza: si no se puede, el ticket sigue como siempre. */
export const anotarObraDelTicket = async (movimientoId, proyecto) => {
    // 10-dic-2026 · Se reutiliza la llave ya prevista en la cola para mantener la identidad en el reintento.
    if ((!carpetaEstable() && !taller2027SinDrive()) || !movimientoId || !proyecto) return null;
    try {
        const obras = await ProduccionProyecto.findAll({ where: { nombre: proyecto, activo: true }, attributes: ['id', 'spreadsheet_row_id'], limit: 2 });
        const llave = llaveParaTicket(obras);
        if (!llave) return null;
        await asegurarColumnaObraLlave();
        await sequelize.query('UPDATE tickets_drive SET obra_llave = :llave WHERE movimiento_id = :id AND obra_llave IS NULL', { replacements: { llave, id: movimientoId } });
        return llave;
    } catch (error) {
        console.error(`⚠️ Ticket del pedido ${movimientoId}: no se pudo anotar su obra (${error.message}); se busca por nombre`);
        return null;
    }
};

/** La llave anotada del ticket (con la bandera); null si no hay o si la columna aún no existe. */
export const obraLlaveDelTicket = async (movimientoId) => {
    if (!carpetaEstable() && !taller2027SinDrive()) return null;
    try {
        await asegurarColumnaObraLlave();
        const [filas] = await sequelize.query('SELECT obra_llave FROM tickets_drive WHERE movimiento_id = :id', { replacements: { id: movimientoId } });
        return filas[0]?.obra_llave || null;
    } catch {
        return null;
    }
};

/**
 * Avisa al grupo de PRODUCCIÓN que el ticket ya está en la carpeta y lo anota como visto en el proyecto, para que el
 * barrido de Drive de cada 10 minutos no lo vuelva a avisar. Si ese mismo archivo ya estaba anotado (lo subió la
 * pantalla o el barrido ya lo vio), no avisa otra vez. Regresa true si avisó. Nunca lanza.
 */
export const avisarYAnotarTicket = async ({ proyecto, proyectoObj, archivo, fileName, avisar = avisarTicketSubido }) => {
    try {
        if (proyectoObj && archivo?.id) await proyectoObj.reload({ attributes: ['id', 'archivos_ticket'] }).catch(() => {});
        const vistos = proyectoObj?.archivos_ticket || [];
        if (archivo?.id && vistos.some(t => t.id === archivo.id)) return false;

        await avisar({ proyecto })
            .catch(err => console.error('⚠️ No se pudo avisar el ticket al grupo:', err.message));

        if (proyectoObj && archivo?.id) {
            await proyectoObj.update({
                archivos_ticket: [...vistos, { id: archivo.id, nombre: archivo.name || fileName }]
            }).catch(err => console.error('⚠️ No se pudo anotar el ticket:', err.message));
        }
        return true;
    } catch (error) {
        console.error('⚠️ Ticket: no se pudo avisar ni anotar:', error.message);
        return false;
    }
};

/**
 * Un intento de subir el ticket de un pedido. { estado: 'subido' | 'sin_carpeta' | 'no_aplica', motivo?, archivo? }.
 * Lanza si Drive falla (lo atrapa procesarTicketDrive y lo cuenta como error para reintentar).
 * Las piezas se pueden cambiar para probar sin base ni Drive.
 */
export const subirTicketADrive = async (movimientoId, piezas = {}) => {
    const {
        cargarPedido = cargarPedidoParaTicket,
        buscarCarpeta = carpetaDelProyecto,
        generarPDF = generarTicketPDF,
        subir = uploadTicket,
        avisarYAnotar = avisarYAnotarTicket,
        escrituraConfigurada = driveEscrituraConfigurada,
        // TAL-01 (10-dic-2026): piezas para probar B2 sin base ni red.
        ticketsB2 = ticketsB2Encendida,
        buscarObra = obraDelTicket,
        homonimos = homonimosCon2027,
        guardarEnB2 = guardarPDFEnObraB2,
        obraLlave = null // frente 03: la llave de la obra anotada al crear el ticket (solo con TALLER_CARPETA_ESTABLE)
    } = piezas;

    const pedido = await cargarPedido(movimientoId);
    if (!pedido) return { estado: 'no_aplica', motivo: 'El pedido ya no existe' };
    if (!pedido.proyecto) return { estado: 'no_aplica', motivo: 'El pedido no tiene proyecto' };
    if (pedido.estado === 'cancelado') return { estado: 'no_aplica', motivo: 'El pedido se canceló antes de subirlo' };

    // TAL-01 (10-dic-2026): una obra de 2027 en B2 no necesita permiso de Drive.
    // 10-dic-2026 · Un error de identidad o B2 no debe abrir el camino de escritura en Drive.
    const corte = taller2027SinDrive();
    if (corte || ticketsB2()) {
        const obra = await buscarObra(pedido.proyecto, { obraLlave });
        if (obra && (corte || esObraDe2027(obra))) {
            const fileName = `Ticket-${pedido.ticket_id}.pdf`;
            const pdf = await generarPDF(pedido);
            const guardado = await guardarEnB2(obra, fileName, pdf);
            const archivo = { id: guardado.id, name: fileName, almacen: 'b2' };
            await avisarYAnotar({ proyecto: pedido.proyecto, proyectoObj: obra, archivo, fileName });
            return { estado: 'subido', archivo };
        }
        if (corte) return { estado: 'sin_carpeta', motivo: motivoTicketSinObra };
        // TAL-01 (10-dic-2026): si el nombre repetido incluye una obra de 2027, la cola espera antes de tocar Drive.
        if (!obra) {
            const n = await homonimos(pedido.proyecto);
            if (n > 0) return { estado: 'sin_carpeta', motivo: motivoNombreRepetido(pedido.proyecto, n) };
        }
    }

    // Sin el permiso para subir no tiene caso bajar las imágenes y armar el PDF en cada reintento.
    if (!escrituraConfigurada()) throw new Error('Drive no está autorizado para subir archivos');

    const { carpetaId, proyectoObj } = obraLlave ? await buscarCarpeta(pedido.proyecto, { obraLlave }) : await buscarCarpeta(pedido.proyecto);
    if (!carpetaId) return { estado: 'sin_carpeta', motivo: `Carpeta del proyecto "${pedido.proyecto}" no encontrada en Drive` };

    const fileName = `Ticket-${pedido.ticket_id}.pdf`;
    const pdf = await generarPDF(pedido);
    const archivo = await subir(carpetaId, pdf, fileName);
    await avisarYAnotar({ proyecto: pedido.proyecto, proyectoObj, archivo, fileName });
    return { estado: 'subido', archivo };
};

/** Qué se guarda en tickets_drive después de un intento. */
export const cambiosTrasIntento = (registro, resultado, ahora = new Date()) => {
    const intentos = (registro.intentos || 0) + 1;
    if (resultado.estado === 'subido') {
        return {
            estado: 'subido', intentos, ultimo_error: null, siguiente_intento: null,
            archivo_id: resultado.archivo?.id || null,
            archivo_url: resultado.archivo?.webViewLink || null,
            subido_en: ahora
        };
    }
    if (resultado.estado === 'no_aplica') {
        return { estado: 'no_aplica', intentos, ultimo_error: resultado.motivo || null, siguiente_intento: null };
    }
    // Sin carpeta se reintenta igual que un error (la carpeta puede crearse después o corregirse el nombre)
    return {
        estado: resultado.estado === 'sin_carpeta' ? 'sin_carpeta' : 'error',
        intentos,
        ultimo_error: resultado.motivo || null,
        siguiente_intento: siguienteIntento(intentos, ahora)
    };
};

// Un mismo ticket no se sube dos veces a la vez (el de en seguida y una vuelta de reintentos).
const enCurso = new Set();

/** Intenta subir el ticket anotado de un pedido y guarda cómo le fue. Nunca lanza. */
export const procesarTicketDrive = async (movimientoId, { subirTicket = subirTicketADrive } = {}) => {
    if (enCurso.has(movimientoId)) return null;
    enCurso.add(movimientoId);
    try {
        const registro = await TicketDrive.findOne({ where: { movimiento_id: movimientoId } });
        if (!registro || ['subido', 'no_aplica'].includes(registro.estado)) return registro;

        let resultado;
        try {
            // Frente 03: con TALLER_CARPETA_ESTABLE, la obra anotada al crear el ticket (apagada: como siempre)
            const obraLlave = await obraLlaveDelTicket(movimientoId);
            resultado = obraLlave ? await subirTicket(movimientoId, { obraLlave }) : await subirTicket(movimientoId);
        } catch (error) {
            resultado = { estado: 'error', motivo: motivoLegible(error) };
        }
        await registro.update(cambiosTrasIntento(registro, resultado));

        // TAL-01 (10-dic-2026): el registro de éxito dice dónde quedó el ticket.
        if (resultado.estado === 'subido') {
            const destino = resultado.archivo?.almacen === 'b2'
                ? `guardado en el almacén ${taller2027SinDrive() ? '' : 'de 2027 '}(B2) de la obra "${registro.proyecto}"`
                : `subido a la carpeta de Drive de "${registro.proyecto}"`;
            console.log(`📄 Ticket ${registro.ticket_id} ${destino}`);
        } else console.error(`⚠️ Ticket ${registro.ticket_id} (${registro.proyecto}) sin subir a Drive [${resultado.estado}]: ${resultado.motivo}`);
        return registro;
    } catch (error) {
        console.error(`⚠️ Ticket del pedido ${movimientoId}: no se pudo procesar la subida a Drive:`, error.message);
        return null;
    } finally {
        enCurso.delete(movimientoId);
    }
};

/**
 * Lo llama crearPedido ya guardada la orden: anota el ticket y lo sube en seguida, sin esperar a Drive. Nunca lanza.
 * Regresa true si el servidor se encarga. Si no se pudo anotar (la tabla no está o la base falló), regresa false y la
 * pantalla lo sube como antes (crearPedido responde ticket_drive: 'navegador').
 */
export const encolarTicketDrive = async ({ movimientoId, ticketId, proyecto }) => {
    try {
        await TicketDrive.findOrCreate({
            where: { movimiento_id: movimientoId },
            defaults: { ticket_id: ticketId, proyecto, estado: 'pendiente' }
        });
    } catch (error) {
        console.error(`⚠️ Ticket ${ticketId}: no se pudo anotar para subirlo desde el servidor (${error.message}); lo sube la pantalla`);
        return false;
    }
    // Frente 03 · TALLER_CARPETA_ESTABLE: la obra del ticket por su llave, para que un cambio de nombre no lo pierda
    await anotarObraDelTicket(movimientoId, proyecto);
    setImmediate(() => { procesarTicketDrive(movimientoId); });
    return true;
};

/**
 * ¿El servidor ya se encarga de este ticket? Lo pregunta POST /api/pedidos/ticket-drive para no subirlo dos veces:
 * una pantalla de antes del 27-oct (abierta mientras se publica) todavía puede llamarlo. Ante la duda, false.
 */
export const ticketYaLoSubeElServidor = async (ticketId) => {
    if (!ticketDriveDesdeServidor() || !ticketId) return false;
    try {
        return (await TicketDrive.count({ where: { ticket_id: ticketId } })) > 0;
    } catch {
        return false;
    }
};

/**
 * Una vuelta de reintentos: los que fallaron y ya les toca, y los que se quedaron a medias por un reinicio. Solo los
 * de los últimos 7 días y a lo más 20 por vuelta. Regresa cuántos intentó.
 */
export const reintentarTicketsDrive = async ({ ahora = new Date() } = {}) => {
    const pendientes = await TicketDrive.findAll({
        where: {
            created_at: { [Op.gte]: new Date(ahora.getTime() - DIAS_REINTENTANDO * 86400000) },
            [Op.or]: [
                { estado: { [Op.in]: ['error', 'sin_carpeta'] }, siguiente_intento: { [Op.lte]: ahora } },
                { estado: 'pendiente', updated_at: { [Op.lte]: new Date(ahora.getTime() - 2 * 60000) } }
            ]
        },
        order: [['created_at', 'ASC']],
        limit: POR_VUELTA
    });
    for (const registro of pendientes) {
        await procesarTicketDrive(registro.movimiento_id);
        await new Promise(resolve => setTimeout(resolve, 500)); // sin saturar la API de Google
    }
    return pendientes.length;
};

/** Reintentos cada 10 minutos (y una vuelta 2 minutos después de arrancar). Con la bandera en 0 no hace nada. */
export const iniciarReintentosTicketsDrive = () => {
    if (!ticketDriveDesdeServidor()) {
        console.log('📄 TICKET_DRIVE_DESDE_SERVIDOR=0: el ticket lo sube la pantalla, como antes');
        return;
    }
    let corriendo = false;
    const vuelta = async () => {
        if (corriendo) return;
        corriendo = true;
        anotarCorrida('pla-tickets-drive');
        try {
            const n = await reintentarTicketsDrive();
            if (n) console.log(`📄 Reintentos de tickets a Drive: ${n}`);
        } catch (error) {
            console.error('⚠️ Error en los reintentos de tickets a Drive:', error.message);
        } finally {
            corriendo = false;
        }
    };
    setTimeout(vuelta, 2 * 60000);
    setInterval(vuelta, MINUTOS_ENTRE_VUELTAS * 60000);
    console.log(`📅 Tickets de salida a Drive desde el servidor (reintentos cada ${MINUTOS_ENTRE_VUELTAS} minutos)`);
};

/**
 * Pieza de /api/inicio3g/v1/salud. «aviso» si falta el permiso para subir o si algún ticket de la última semana lleva
 * más de una hora sin llegar a Drive (Drive lo rechazó o su proyecto no tiene carpeta). Los más recientes se cuentan
 * como «intentándose». `tope` limita cuánto se espera a la base. null con la bandera en 0.
 */
export const piezaTicketsDrive = async ({ ahora = new Date(), tope = (p) => p } = {}) => {
    if (!ticketDriveDesdeServidor()) return null;
    // 10-dic-2026 · El permiso de escritura de Drive ya no hace falta para archivar tickets.
    const corte = taller2027SinDrive();
    // TAL-01 (10-dic-2026): con B2 se revisan los dos almacenes y la cola, aunque falte permiso de Drive.
    const enB2 = ticketsB2Encendida();
    const nombre = corte ? 'Tickets de salida a la carpeta de su obra (B2)' : enB2
        ? 'Tickets de salida a la carpeta de su obra (Drive; las obras de 2027, B2)'
        : 'Tickets de salida a la carpeta de Drive del proyecto';
    const pieza = { id: 'tickets-drive', nombre };
    const avisos = [];
    if (!corte && !driveEscrituraConfigurada()) {
        const permiso = 'Falta GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET o GOOGLE_OAUTH_REFRESH_TOKEN';
        if (!enB2) return { ...pieza, estado: 'aviso', mensaje: `${permiso}: los tickets no se suben` };
        avisos.push(`${permiso}: los tickets de obras de 2026 no se suben`);
    }
    if (enB2) {
        const cfg = configB2();
        if (!cfg.completa) avisos.push(`Falta ${cfg.faltan.join(', ')}: los tickets${corte ? '' : ' de obras de 2027'} no se guardan`);
    }
    try {
        const desde = new Date(ahora.getTime() - DIAS_REINTENTANDO * 86400000);
        const limite = new Date(ahora.getTime() - MINUTOS_PARA_AVISAR * 60000);
        const sinLlegar = { [Op.in]: ['pendiente', 'error', 'sin_carpeta'] };
        const [atorados, intentandose] = await tope(Promise.all([
            TicketDrive.count({ where: { estado: sinLlegar, created_at: { [Op.gte]: desde, [Op.lte]: limite } } }),
            TicketDrive.count({ where: { estado: { [Op.in]: ['error', 'sin_carpeta'] }, created_at: { [Op.gt]: limite } } })
        ]));
        const recientes = intentandose ? ` · ${intentandose} reintentándose` : '';
        // TAL-01 (10-dic-2026): conserva los avisos de configuración junto con el estado de la cola.
        if (!atorados) {
            return {
                ...pieza,
                estado: avisos.length ? 'aviso' : 'ok',
                mensaje: `${avisos.length ? avisos.join(' · ') : 'Cada orden de salida se sube sola'}${recientes}`
            };
        }
        const ultimo = await tope(TicketDrive.findOne({
            where: { estado: sinLlegar, created_at: { [Op.gte]: desde, [Op.lte]: limite } },
            order: [['updated_at', 'DESC']],
            attributes: ['ticket_id', 'ultimo_error']
        }));
        // TAL-01 (10-dic-2026): los tickets atorados pueden ser de cualquiera de los dos almacenes.
        const sinGuardar = enB2 ? 'sin guardarse' : 'sin llegar a Drive';
        const detalle = ultimo?.ultimo_error ? ` (el último, ${ultimo.ticket_id}: ${ultimo.ultimo_error})` : '';
        return {
            ...pieza,
            estado: 'aviso',
            mensaje: [...avisos, `${atorados} ${sinGuardar} después de una hora${detalle}${recientes}`].join(' · ')
        };
    } catch (error) {
        // TAL-01 (10-dic-2026): aun si falla la consulta, se muestran los faltantes detectados.
        return { ...pieza, estado: 'aviso', mensaje: [...avisos, 'No se pudo revisar la subida de tickets'].join(' · ') };
    }
};

export default {
    ticketDriveDesdeServidor,
    encolarTicketDrive,
    procesarTicketDrive,
    subirTicketADrive,
    reintentarTicketsDrive,
    iniciarReintentosTicketsDrive,
    piezaTicketsDrive
};
