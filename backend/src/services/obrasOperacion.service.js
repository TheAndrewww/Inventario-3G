// 11-dic-2026 · El Libro compara su marca de entrega con la corrección de etapa del Taller.
import { respetarEdicionesManuales } from '../config/correccionesTaller.js';
import { conCorreccionDeEtapa, compararFuenteEtapa } from './correccionesTaller.service.js';
/**
 * Obras de 2027 desde los pedidos de Operación (frente 03, noche del 3-dic-2026).
 *
 * En 2027 no habrá ÍNDICE: sin esto el Taller no recibe ninguna obra nueva el 1-ene (sin obra no hay TV, ni carpeta, ni
 * dónde subir producción). Como ya hace Finanzas (julia-admin/src/admin/proyectosOperacion.js), un trabajo lee lo que
 * cambió en los pedidos de Operación por la puerta que ya existe entre sistemas:
 *
 *   GET {OPERACION_URL}/api/sistemas/v1/pedidos/cambios?desde=&despues=&limite=50   (alcance pedidos.leer)
 *   Authorization: Bearer {LLAVE_HACIA_OPERACION} · X-3G-Origen: planta
 *
 * Son la URL y la llave que el Taller ya usa para los festivos (utils/calendarioLaboral.js). En Operación hay que sumar
 * «pedidos.leer» a los alcances de la llave del Taller (y PEDIDOS_CAMBIOS encendida, que ya usan Ventas y Finanzas).
 * Solo LEE de Operación. Bandera TALLER_OBRAS_DESDE_OPERACION (apagada por omisión = como hoy: no corre nada).
 *
 * Reglas:
 *  - entran los pedidos con fecha (del pedido, o de llegada) desde el 2027-01-03, el primer día del mes operativo
 *    ENERO 2027 (TALLER_OBRAS_DESDE la puede mover); lo de antes es de 2026 y sigue viniendo del ÍNDICE con «MES_fila»;
 *  - la llave de la obra es el id del pedido: «OPE_<id>» (en produccion_proyectos.spreadsheet_row_id, que ya es única).
 *    Un cambio de nombre en Operación renombra la obra, nunca crea otra;
 *  - su carpeta de PRODUCCIÓN es la que Operación creó para el pedido (`carpetas.produccionId`): ya no se busca por nombre
 *    (googleDrive.service › sincronizarProyecto);
 *  - el ID 3G (`obra`) se guarda como dato en obra_id (nunca pisa uno distinto, obraId.service);
 *  - no se crea la obra si otra obra activa ya tiene ese ID 3G (p. ej. la del renglón que Operación escribió en el ÍNDICE
 *    2026 antes de publicar su frente 01): se cuenta como «yaExiste» y se avisa. Solo protege si la otra ya trae su ID
 *    (EMPATE_POR_OBRA); el orden de encendido (primero Operación) es lo que de verdad evita la obra repetida;
 *  - un pedido detenido en Operación (homónimo, «¿reemplaza?» sin contestar, PDF pendiente) espera; uno que Operación
 *    marcó como «el mismo proyecto» de otro no crea obra nueva; uno cuyo renglón vive en un ÍNDICE que el Taller ya lee
 *    (TALLER_INDICE_POR_ANIO) tampoco, para no tener la obra dos veces;
 *  - de Operación se toman SOLO nombre, fechas, tipo y carpeta. Etapas, marcas de manufactura y herrería, archivos y el
 *    cierre de la obra los lleva el Taller como siempre;
 *  - la marca de hasta dónde se leyó se guarda en `configuracion` (taller_obras_operacion_marca): un reinicio sigue desde
 *    ahí y nada se duplica.
 * Lo que el pedido NO trae: el tipo A/B/C y si el MTO es EXTENSIVO o PREMIUM. Un MTO o GTIA de Operación queda como no
 * extensivo (pasa directo a Preparado, igual que en el ÍNDICE con la columna J vacía).
 *
 * Frente 09 (5-dic-2026) · bandera TALLER_LIBRO_OBRAS (apagada = lo de arriba, tal cual). Encendida, la llamada pide
 * `&con=libro` y Operación (con LIBRO_OBRAS_PUERTA) agrega a cada pedido el bloque `libro` de su obra en el libro de obras
 * (contrato del libro de obras, §5.3). De ahí sale lo que en 2026 sale de las columnas del ÍNDICE:
 *  - `letra` A/B/C → tipo_proyecto (el plazo de cada etapa), como la columna K;
 *  - `producto` EXTENSIVO o PREMIUM en un MTO o GTIA → es_extensivo / es_premium, con la misma regla que la columna J
 *    (EXTENSIVO entra a producción; PREMIUM, como hoy, no);
 *  - `entregado` → «completado», como la columna E. Si se desmarca, regresa a «diseño» (y la recuperación de siempre la
 *    sube si ya tenía manufactura y herrería), pero SOLO si fue el libro quien la cerró: si la cerró el Taller, el libro
 *    no la toca;
 *  - `cancelado` → la obra se desactiva (nunca se borra), como un renglón que desaparece; si se descancela, vuelve (solo
 *    si fue el libro quien la desactivó). Un pedido cancelado que todavía no tiene obra no la crea;
 *  - `id3g` → ID 3G como dato (guardarObraIdProyecto: nunca pisa uno distinto).
 * Quién cerró o desactivó cada obra se anota en dos columnas aditivas fuera del modelo (produccion_proyectos.libro_completo
 * y libro_desactivo), que se crean la primera vez que hacen falta y solo con la bandera.
 * En 2027 cada obra del libro tiene un solo pedido: un CORREGIR PEDIDO llega como cambio del mismo pedido (misma llave
 * «OPE_<id>») y actualiza la misma obra. `libro: null` (el pedido no tiene obra) = como el #28. Sin la llave (la puerta
 * del libro de Operación apagada) = como el #28, salvo que no se borra la letra que la obra ya tomó del libro.
 * Si la puerta del libro no contesta (cada vuelta se le pregunta: GET /api/sistemas/v1/obras/libro/cambios?limite=1,
 * alcance obras.leer), la marca recuerda desde dónde falta leer con el bloque y, cuando vuelve, se relee desde ahí: lo que
 * el libro marcó en la caída llega igual. Lo mismo si la bandera se enciende antes que la puerta.
 */
import { ProduccionProyecto, Configuracion } from '../models/index.js';
import { sequelize } from '../config/database.js';
import { PREFIJO_OPERACION, idDelAnio, ANIO_BASE } from '../utils/aniosTaller.js';
import { guardarObraIdProyecto, ES_ID3G } from './obraId.service.js';
import { recuperarPorSubetapas, marcasSiCambiaElTipo } from './produccionSheets.service.js';
// 10-dic-2026 · Los refrescos del corte consultan los pedidos y el Libro juntos.
import { taller2027SinDrive, driveNoEntra } from '../config/taller2027.js';

export const BANDERA_OBRAS_OPERACION = 'TALLER_OBRAS_DESDE_OPERACION';
const SI = new Set(['1', 'true', 'si', 'sí', 'on', 'encendida']);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Primer día del mes operativo ENERO 2027 (el 1 y 2 de enero son de DICIEMBRE 2026 y van en el ÍNDICE 2026). */
export const DESDE_POR_OMISION = '2027-01-03';
/** Desde cuándo se lee la primera vez: un pedido de enero se puede registrar en diciembre. */
export const LEER_DESDE_POR_OMISION = '2026-12-01';
export const CLAVE_MARCA = 'taller_obras_operacion_marca';
const MINUTOS_ENTRE_VUELTAS = 10;

// 10-dic-2026 · El job del corte también activa el lector de pedidos que informa /salud.
export const obrasDesdeOperacion = (env = process.env) =>
    taller2027SinDrive(env) || SI.has(String(env[BANDERA_OBRAS_OPERACION] ?? '').trim().toLowerCase());

/** Frente 09: letra, EXTENSIVO, entregado y cancelado desde el bloque `libro` de cada pedido. Apagada = el #28 tal cual. */
export const BANDERA_LIBRO_OBRAS = 'TALLER_LIBRO_OBRAS';
export const libroObras = (env = process.env) =>
    taller2027SinDrive(env) || SI.has(String(env[BANDERA_LIBRO_OBRAS] ?? '').trim().toLowerCase());

export const configObrasOperacion = (env = process.env) => ({
    url: String(env.OPERACION_URL || '').trim().replace(/\/+$/, ''),
    llave: String(env.LLAVE_HACIA_OPERACION || '').trim(),
    desde: FECHA.test(String(env.TALLER_OBRAS_DESDE || '').trim()) ? String(env.TALLER_OBRAS_DESDE).trim() : DESDE_POR_OMISION
});

const texto = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
const plano = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const TIPO = { MANTENIMIENTO: 'MTO', GARANTIA: 'GTIA' };
const LETRAS = new Set(['A', 'B', 'C']);

/**
 * Frente 09 · lo que el Taller toma del bloque `libro` de un pedido (contrato §5.3). Pura. null si no hay bloque (`libro:
 * null` o sin la llave): la obra queda como en el #28. `tipo` = el tipo del Taller (MTO, GTIA o null).
 *  - letra: A, B o C (como la columna K); cualquier otra cosa, null;
 *  - extensivo / premium: la regla de la columna J, que solo cuenta en un MTO o GTIA (interpretarRenglones).
 */
export const datosDelLibro = (libro, tipo) => {
    if (!libro || typeof libro !== 'object') return null;
    const letra = plano(libro.letra);
    const producto = plano(libro.producto);
    const aplicaJ = tipo === 'MTO' || tipo === 'GTIA';
    return {
        letra: LETRAS.has(letra) ? letra : null,
        extensivo: aplicaJ && producto === 'EXTENSIVO',
        premium: aplicaJ && producto === 'PREMIUM',
        entregado: libro.entregado === true,
        cancelado: libro.cancelado === true
    };
};

/** La fecha del pedido (AAAA-MM-DD): la del documento o, si no trae, el día en que llegó. */
export const fechaDelPedido = (p) => {
    const f = texto(p?.fechas?.pedido) || texto(String(p?.fechas?.ingreso || '').slice(0, 10));
    return f && FECHA.test(f) ? f : null;
};

/**
 * La obra del Taller que corresponde a un pedido de Operación. Pura.
 * { obra } si entra; { obra: null, motivo } si no: 'sinId' | 'antes' | 'esperan' | 'mismoProyecto' | 'delIndice' | 'sinNombre'.
 */
export const obraDePedido = (p, { desde = DESDE_POR_OMISION, env = process.env } = {}) => {
    if (!p?.id || !/^[A-Za-z0-9_-]{1,46}$/.test(String(p.id))) return { obra: null, motivo: 'sinId' };
    const fecha = fechaDelPedido(p);
    if (!fecha || fecha < desde) return { obra: null, motivo: 'antes' };
    if (p.espera) return { obra: null, motivo: 'esperan' };
    if (p.pregunta?.estado === 'mismo_proyecto') return { obra: null, motivo: 'mismoProyecto' };
    // 10-dic-2026 · Una referencia vieja a un Índice de 2027 no bloquea el alta desde Operación.
    if (p.renglon?.anio && (!taller2027SinDrive(env) || Number(p.renglon.anio) <= ANIO_BASE)
        && idDelAnio('indice', p.renglon.anio, env)) return { obra: null, motivo: 'delIndice' };
    const nombre = texto(p.renglon?.nombre) || texto(p.carpetas?.nombre) || texto(p.nombre);
    if (!nombre) return { obra: null, motivo: 'sinNombre' };
    const entrega = texto(p.fechas?.entregaMaxima);
    const obraId = texto(p.obra);
    const obra = {
        llave: `${PREFIJO_OPERACION}${p.id}`,
        pedidoId: String(p.id),
        nombre: nombre.slice(0, 200),
        fecha_entrada: fecha,
        fecha_limite: entrega && FECHA.test(entrega) ? entrega : null,
        tipo_proyecto: TIPO[plano(p.tipo)] || null,
        carpetaId: texto(p.carpetas?.produccionId),
        obraId: obraId && ES_ID3G.test(obraId) ? obraId : null
    };
    // Frente 09: solo con TALLER_LIBRO_OBRAS y si el pedido trae su obra del libro. Sin eso, la obra del #28 tal cual.
    const libro = libroObras(env) ? datosDelLibro(p.libro, obra.tipo_proyecto) : null;
    if (libro) {
        if (!obra.tipo_proyecto && libro.letra) obra.tipo_proyecto = libro.letra;
        const id3g = texto(p.libro.id3g);
        if (!obra.obraId && id3g && ES_ID3G.test(id3g)) obra.obraId = id3g;
        obra.libro = libro;
        // 11-dic-2026 · Tomar el reloj del Libro, no el de un cambio cualquiera del pedido.
        if (respetarEdicionesManuales(env)) libro.actualizado = p.libro.actualizado;
    } else if (libroObras(env) && !Object.prototype.hasOwnProperty.call(p, 'libro')) {
        // Sin la llave (la puerta del libro de Operación apagada un rato) no se sabe la letra: la que ya tenga la obra
        // se queda (cambiosDeObra). No es lo mismo que `libro: null` (el pedido no tiene obra en el libro = el #28).
        obra.sinLibro = true;
    }
    return { obra };
};

/**
 * Qué cambia en una obra que ya existe. Pura. Solo nombre, fechas, tipo y carpeta: nunca etapas, marcas, archivos ni
 * `activo`. Una fecha o carpeta que no viene no borra la que hay. Si la carpeta cambia, la siguiente revisión de Drive la
 * toma como nueva (sin avisar toda la carpeta otra vez).
 * 2-ene-2027 · Con TALLER_DRIVE_NO_ENTRA no hay revisión que ponga tiene_manufactura y tiene_herreria: cambian con el tipo.
 */
export const cambiosDeObra = (existente, obra) => {
    const cambios = {};
    if (existente.nombre !== obra.nombre) cambios.nombre = obra.nombre;
    if (obra.fecha_entrada && existente.fecha_entrada !== obra.fecha_entrada) cambios.fecha_entrada = obra.fecha_entrada;
    if (obra.fecha_limite && existente.fecha_limite !== obra.fecha_limite) cambios.fecha_limite = obra.fecha_limite;
    // Frente 09: un pedido que llegó sin la llave `libro` no borra la letra A/B/C que la obra ya tomó del libro
    const tipo = obra.sinLibro && !obra.tipo_proyecto && LETRAS.has(existente.tipo_proyecto) ? existente.tipo_proyecto : obra.tipo_proyecto;
    if ((existente.tipo_proyecto || null) !== tipo) cambios.tipo_proyecto = tipo;
    // 2-ene-2027 · Un cambio de carpeta en el pedido no sustituye la liga guardada del Taller.
    if (!driveNoEntra() && obra.carpetaId && existente.drive_folder_id !== obra.carpetaId) {
        cambios.drive_folder_id = obra.carpetaId;
        cambios.drive_sync_at = null;
    }
    // Frente 09: EXTENSIVO / PREMIUM del libro, como la columna J (solo si el pedido trajo su bloque `libro`)
    if (obra.libro) {
        if (!!existente.es_extensivo !== obra.libro.extensivo) cambios.es_extensivo = obra.libro.extensivo;
        if (!!existente.es_premium !== obra.libro.premium) cambios.es_premium = obra.libro.premium;
    }
    Object.assign(cambios, marcasSiCambiaElTipo(existente, cambios));
    return cambios;
};

/**
 * Frente 09 · el cierre de una obra que ya existe según el libro. `marcas` = lo que el libro ya hizo con ella
 * ({ completo, desactivo }). → { cambios, marcas } (las marcas como deben quedar). No toca la base: la recuperación por
 * sub-etapas, con las banderas de Calidad apagadas, tampoco.
 *  - cancelado: se desactiva (nunca se borra) y no se mira nada más. Si ya estaba inactiva por otra razón, no se anota.
 *  - descancelado: vuelve a estar activa solo si la desactivó el libro (como el renglón que reaparece).
 *  - entregado: «completado» (fecha_completado = ahora, como la E del ÍNDICE). Si ya estaba completada (la cerró el
 *    Taller o el libro antes), no se hace nada.
 *  - desmarcado: si el libro la había cerrado, regresa a «diseño» como con la E (la recuperación de siempre la sube a
 *    Preparado si ya tenía manufactura y herrería). Si la cerró el Taller, el libro no la reabre.
 */
export const cierreDesdeLibro = async (existente, libro, marcas = {}, comparacion = {}, transaction) => {
    const cambios = {};
    const nuevas = { completo: !!marcas.completo, desactivo: !!marcas.desactivo };
    if (libro.cancelado) {
        if (existente.activo !== false) {
            cambios.activo = false;
            nuevas.desactivo = true;
        }
        return { cambios, marcas: nuevas };
    }
    if (nuevas.desactivo) {
        if (existente.activo === false) cambios.activo = true;
        nuevas.desactivo = false;
    }
    // 11-dic-2026 · Solo se conserva la etapa; cancelar y reactivar siguen su regla.
    if (comparacion.proteger) return { cambios, marcas: nuevas };
    if (libro.entregado) {
        if (existente.etapa_actual !== 'completado') {
            cambios.etapa_actual = 'completado';
            cambios.fecha_completado = new Date();
            nuevas.completo = true;
        }
    } else {
        if (existente.etapa_actual === 'completado' && (nuevas.completo || comparacion.transicion)) {
            cambios.etapa_actual = 'diseno';
            cambios.fecha_completado = null;
            // 11-dic-2026 · Pasar a Calidad la misma transacción que ya bloqueó la obra.
            Object.assign(cambios, await recuperarPorSubetapas(existente, 'diseno', existente.nombre, transaction));
        }
        nuevas.completo = false;
    }
    return { cambios, marcas: nuevas };
};

const mismasMarcas = (a, b) => !!a.completo === !!b.completo && !!a.desactivo === !!b.desactivo;

/** Lo que se guarda en la base (se puede cambiar en las pruebas). */
export const repoObrasOperacion = {
    async leerMarca() {
        const fila = await Configuracion.findOne({ where: { clave: CLAVE_MARCA } });
        try { return fila?.valor ? JSON.parse(fila.valor) : null; } catch { return null; }
    },
    async guardarMarca(marca) {
        const valor = JSON.stringify(marca);
        const [fila, creada] = await Configuracion.findOrCreate({
            where: { clave: CLAVE_MARCA },
            defaults: { valor, descripcion: 'Hasta dónde leyó el Taller los pedidos de Operación (TALLER_OBRAS_DESDE_OPERACION)' }
        });
        if (!creada) await fila.update({ valor });
    },
    buscarObra: (llave) => ProduccionProyecto.findOne({ where: { spreadsheet_row_id: llave } }),
    /** Otra obra ACTIVA (con otra llave) que ya tiene ese ID 3G; null si no hay. obra_id va fuera del modelo (obraId.service). */
    async obraActivaConId(obraId, llave) {
        const [filas] = await sequelize.query(
            `SELECT id, nombre, spreadsheet_row_id FROM produccion_proyectos
              WHERE obra_id = :obraId AND activo = true AND (spreadsheet_row_id IS NULL OR spreadsheet_row_id <> :llave)
              LIMIT 1`,
            { replacements: { obraId, llave } }
        );
        return filas[0] || null;
    },
    crearObra: (datos) => ProduccionProyecto.create(datos),
    guardarObraId: (proyectoId, obraId) => guardarObraIdProyecto(proyectoId, obraId),
    /** Frente 09: qué hizo el libro con la obra (columnas fuera del modelo; se crean la primera vez, solo con la bandera). */
    // 11-dic-2026 · Las marcas acompañan el cambio de etapa en la misma transacción.
    async leerMarcasLibro(proyectoId, transaction) {
        await asegurarColumnasLibro();
        const [filas] = await sequelize.query('SELECT libro_completo, libro_desactivo FROM produccion_proyectos WHERE id = :id', { replacements: { id: proyectoId }, transaction });
        return { completo: filas[0]?.libro_completo === true, desactivo: filas[0]?.libro_desactivo === true };
    },
    async guardarMarcasLibro(proyectoId, marcas, transaction) {
        await asegurarColumnasLibro();
        await sequelize.query('UPDATE produccion_proyectos SET libro_completo = :completo, libro_desactivo = :desactivo WHERE id = :id', {
            replacements: { id: proyectoId, completo: !!marcas.completo, desactivo: !!marcas.desactivo }, transaction
        });
    }
};

let columnasLibro = null;
/** Aditiva: ADD COLUMN IF NOT EXISTS, una vez por arranque y solo cuando la bandera la necesita (como tickets_drive.obra_llave). */
const asegurarColumnasLibro = () => {
    if (!columnasLibro) {
        columnasLibro = sequelize.query('ALTER TABLE produccion_proyectos ADD COLUMN IF NOT EXISTS libro_completo BOOLEAN, ADD COLUMN IF NOT EXISTS libro_desactivo BOOLEAN')
            .catch((e) => { columnasLibro = null; throw e; });
    }
    return columnasLibro;
};

/**
 * Crea o actualiza la obra de un pedido. 'nuevas' | 'actualizadas' | 'iguales' | 'yaExiste' | 'canceladas' (solo con el
 * libro: un pedido cancelado sin obra no la crea). `cuenta` (opcional) suma lo que hizo el libro: completadas, reabiertas,
 * desactivadas, reactivadas.
 */
export const guardarObraDePedido = async (obra, repo = repoObrasOperacion, cuenta = null) => {
    const existente = await repo.buscarObra(obra.llave);
    const libro = obra.libro || null;
    const sumar = (k) => { if (cuenta) cuenta[k] = (cuenta[k] || 0) + 1; };
    let resultado;
    let id;
    if (!existente && libro?.cancelado) {
        console.log(`🚫 [Obras de Operación] "${obra.nombre}" (pedido ${obra.pedidoId}): cancelada en el libro, no se crea`);
        return 'canceladas';
    }
    if (!existente && obra.obraId) {
        // Otra obra activa ya tiene este ID 3G: sería la misma obra dos veces (p. ej. su renglón en el ÍNDICE 2026)
        const otra = await repo.obraActivaConId(obra.obraId, obra.llave);
        if (otra) {
            console.warn(`⚠️ [Obras de Operación] "${obra.nombre}" (pedido ${obra.pedidoId}): no se crea, la obra «${otra.spreadsheet_row_id ?? otra.id}» ya tiene el ID 3G ${obra.obraId}`);
            return 'yaExiste';
        }
    }
    if (!existente) {
        const nueva = await repo.crearObra({
            nombre: obra.nombre,
            fecha_entrada: obra.fecha_entrada,
            fecha_limite: obra.fecha_limite,
            // Frente 09: entregada en el libro = nace «completado», como un renglón nuevo con la E marcada
            etapa_actual: libro?.entregado ? 'completado' : 'diseno',
            spreadsheet_row_id: obra.llave,
            tipo_proyecto: obra.tipo_proyecto,
            es_extensivo: libro ? libro.extensivo : false,
            es_premium: libro ? libro.premium : false,
            prioridad: 3,
            activo: true,
            drive_folder_id: obra.carpetaId
        });
        id = nueva.id;
        resultado = 'nuevas';
        console.log(`✨ [Obras de Operación] Creada: "${obra.nombre}" (pedido ${obra.pedidoId})${libro?.entregado ? ' ya entregada (libro)' : ''}`);
        if (libro?.entregado) {
            sumar('completadas');
            // La cerró el libro: si después se desmarca, regresa. Si no se puede anotar, la obra se queda (no se reabrirá sola).
            await repo.guardarMarcasLibro(id, { completo: true, desactivo: false })
                .catch((e) => console.error(`⚠️ [Obras de Operación] "${obra.nombre}": no se anotó que la cerró el libro:`, e.message));
        }
    } else {
        id = existente.id;
        // 11-dic-2026 · Preparar las columnas antes de bloquear la obra y volver a leerla para comparar.
        if (libro && respetarEdicionesManuales() && repo === repoObrasOperacion) await asegurarColumnasLibro();
        const actualizar = async (_, registro, transaction) => {
            const cambios = cambiosDeObra(existente, obra);
            let marcas = null;
            let nuevas = null;
            if (libro) {
                marcas = await repo.leerMarcasLibro(id, transaction);
                // 11-dic-2026 · Releer el mismo cambio del Libro jamás cuenta como otro cierre.
                const comparacion = libro.cancelado ? {} : compararFuenteEtapa(registro, existente, 'libro', libro.entregado, {
                    actualizado: libro.actualizado
                });
                if (comparacion.propuesta) sumar('diferencias');
                const cierre = await cierreDesdeLibro(existente, libro, marcas, comparacion, transaction);
                Object.assign(cambios, cierre.cambios);
                nuevas = cierre.marcas;
                // Primero se anota lo que el libro va a hacer y después se hace (si la obra no se guarda, la siguiente vuelta
                // repite la página y lo vuelve a intentar sabiendo que fue el libro)
                const union = { completo: marcas.completo || nuevas.completo, desactivo: marcas.desactivo || nuevas.desactivo };
                if (!mismasMarcas(union, marcas)) await repo.guardarMarcasLibro(id, union, transaction);
                marcas = union;
            }
            if (Object.keys(cambios).length) {
                await existente.update(cambios, transaction ? { transaction } : undefined);
                resultado = 'actualizadas';
                console.log(`📝 [Obras de Operación] "${obra.nombre}" (pedido ${obra.pedidoId}): ${Object.keys(cambios).join(', ')}`);
                if (cambios.etapa_actual === 'completado') sumar('completadas');
                else if (cambios.fecha_completado === null) sumar('reabiertas');
                if (cambios.activo === false) sumar('desactivadas');
                else if (cambios.activo === true) sumar('reactivadas');
            } else resultado = 'iguales';
            if (libro && !mismasMarcas(nuevas, marcas)) await repo.guardarMarcasLibro(id, nuevas, transaction);
        };
        // 11-dic-2026 · Bloquear el renglón antes de leer su corrección, como en el Índice.
        if (libro) await conCorreccionDeEtapa(id, opciones => opciones ? existente.reload(opciones) : existente, actualizar);
        else await actualizar();
    }
    if (obra.obraId && id) {
        const r = await repo.guardarObraId(id, obra.obraId).catch((e) => { console.error(`⚠️ [Obras de Operación] ID 3G de "${obra.nombre}":`, e.message); return null; });
        if (r === 'conflicto' || r === 'repetido') console.warn(`⚠️ [Obras de Operación] "${obra.nombre}": el ID 3G ${obra.obraId} no se guardó (${r})`);
    }
    return resultado;
};

/** Una marca `desde`: «AAAA-MM-DD» = 00:00 de México (contrato de la puerta) o el instante que dio Operación. */
const instanteDe = (d) => Date.parse(FECHA.test(String(d)) ? `${d}T00:00:00-06:00` : String(d));
/** La más temprana de dos marcas `desde` (releer de más no duplica nada; de menos, pierde cambios). */
const desdeMasTemprano = (a, b) => (!a ? b : !b ? a : instanteDe(b) < instanteDe(a) ? b : a);

/**
 * Frente 09 · ¿Operación está mandando el bloque `libro`? Una página sin pedidos no lo dice, así que en cada vuelta se le
 * pregunta a la puerta del libro (contrato §5.1, alcance obras.leer): contesta 503 con LIBRO_OBRAS_PUERTA apagada, la
 * misma bandera que pone el bloque en los pedidos. → el código HTTP, o 0 si no contestó. Nunca lanza.
 */
const preguntarPuertaLibro = async (cfg, fetchFn) => {
    try {
        const r = await fetchFn(`${cfg.url}/api/sistemas/v1/obras/libro/cambios?limite=1`, {
            headers: { Authorization: `Bearer ${cfg.llave}`, 'X-3G-Origen': 'planta', Accept: 'application/json' },
            signal: AbortSignal.timeout(15000)
        });
        if (typeof r?.text === 'function') await r.text().catch(() => {});
        return Number(r?.status) || 0;
    } catch {
        return 0;
    }
};
const contesto = (status) => status >= 200 && status < 300;

/**
 * Lee lo que cambió en Operación desde la marca y lo pasa a obras. La marca se guarda después de cada página: si algo
 * falla a media página, la siguiente vuelta repite esa página (guardar una obra dos veces no duplica nada).
 * `paginas` = tope por vuelta.
 *
 * Frente 09, con TALLER_LIBRO_OBRAS: lo que el libro cambia sin cambiar el pedido (entregado, cancelado, letra) solo se ve
 * leyendo con el bloque, y su `cambio` puede quedar detrás de la marca. Por eso la marca guarda `libroFaltaDesde`: desde
 * dónde falta leer CON el bloque. Se pone la primera vez que se enciende (desde el 1-dic, para tomar el libro de las obras
 * que ya existen) y en cada vuelta en que la puerta del libro no contesta o una página llega sin la llave; mientras, la
 * marca normal sigue (las obras siguen naciendo como en el #28). Cuando la puerta contesta, se relee desde ahí.
 */
export const sincronizarObrasOperacion = async ({ env = process.env, fetchFn = fetch, repo = repoObrasOperacion, paginas = 20 } = {}) => {
    const cfg = configObrasOperacion(env);
    if (!cfg.url || !cfg.llave) throw new Error('Falta OPERACION_URL o LLAVE_HACIA_OPERACION');
    const conLibro = libroObras(env);
    let marca = (await repo.leerMarca()) || { desde: LEER_DESDE_POR_OMISION, despues: null };
    const res = { paginas: 0, leidos: 0, nuevas: 0, actualizadas: 0, iguales: 0, yaExiste: 0, esperan: 0, antes: 0, mismoProyecto: 0, delIndice: 0, sinNombre: 0, sinId: 0 };
    let faltaDesde = null;
    let falta = false;
    if (conLibro) {
        Object.assign(res, { canceladas: 0, completadas: 0, reabiertas: 0, desactivadas: 0, reactivadas: 0, sinBloque: 0 });
        faltaDesde = marca.libroFaltaDesde || (marca.conLibro ? null : LEER_DESDE_POR_OMISION);
        res.puertaLibro = await preguntarPuertaLibro(cfg, fetchFn);
        if (!contesto(res.puertaLibro)) falta = true;
        else if (faltaDesde) {
            // La puerta contesta: se relee desde donde faltó (guardar dos veces la misma obra no duplica nada)
            marca = { desde: faltaDesde, despues: null };
            faltaDesde = null;
        }
    }
    const inicio = marca.desde;
    for (let i = 0; i < paginas; i++) {
        const q = new URLSearchParams({ desde: marca.desde, limite: '50' });
        if (marca.despues) q.set('despues', marca.despues);
        if (conLibro) q.set('con', 'libro');
        const r = await fetchFn(`${cfg.url}/api/sistemas/v1/pedidos/cambios?${q}`, {
            headers: { Authorization: `Bearer ${cfg.llave}`, 'X-3G-Origen': 'planta', Accept: 'application/json' },
            signal: AbortSignal.timeout(15000)
        });
        if (!r.ok) {
            throw new Error(`Operación respondió ${r.status}${r.status === 403 ? ' (¿falta pedidos.leer en los alcances de la llave del Taller?)' : r.status === 503 ? ' (¿PEDIDOS_CAMBIOS apagada en Operación?)' : ''}`);
        }
        const pagina = await r.json();
        let conLlave = 0;
        let enPagina = 0;
        for (const p of pagina?.pedidos || []) {
            res.leidos++;
            enPagina++;
            // Sin la llave `libro`, Operación no la manda (LIBRO_OBRAS_PUERTA apagada): /salud lo dice
            if (conLibro) { if (p && Object.prototype.hasOwnProperty.call(p, 'libro')) conLlave++; else res.sinBloque++; }
            const { obra, motivo } = obraDePedido(p, { desde: cfg.desde, env });
            if (!obra) { res[motivo] = (res[motivo] || 0) + 1; continue; }
            res[await guardarObraDePedido(obra, repo, conLibro ? res : null)]++;
        }
        // Pedidos y ninguno con la llave: la puerta se apagó entre la pregunta y la lectura
        if (conLibro && enPagina && !conLlave) falta = true;
        if (pagina?.siguiente?.desde) marca = { desde: pagina.siguiente.desde, despues: pagina.siguiente.despues ?? null };
        if (conLibro) {
            if (falta) faltaDesde = desdeMasTemprano(faltaDesde, inicio);
            marca = { desde: marca.desde, despues: marca.despues ?? null, conLibro: true, ...(faltaDesde ? { libroFaltaDesde: faltaDesde } : {}) };
        } else if (marca.conLibro || marca.libroFaltaDesde) {
            const { conLibro: _, libroFaltaDesde: __, ...sinLibro } = marca;
            marca = sinLibro;
        }
        await repo.guardarMarca(marca);
        res.paginas++;
        if (!pagina?.hayMas) break;
    }
    if (conLibro) res.libroFalta = !!faltaDesde;
    return res;
};

const estado = { ultimaVez: null, ultimoError: null, ultimo: null };

/** Para /salud: cómo le fue a la última vuelta (sin datos de nadie). null con la bandera apagada. */
export const piezaObrasOperacion = (env = process.env) => {
    if (!obrasDesdeOperacion(env)) {
        // Frente 09: la bandera del libro sola no hace nada; se dice para que nadie crea que ya corre
        return libroObras(env)
            ? { id: 'obras-operacion', nombre: 'Obras nuevas desde los pedidos de Operación', estado: 'aviso', mensaje: `${BANDERA_LIBRO_OBRAS} encendida sin ${BANDERA_OBRAS_OPERACION}: no hace nada` }
            : null;
    }
    const pieza = { id: 'obras-operacion', nombre: 'Obras nuevas desde los pedidos de Operación' };
    const cfg = configObrasOperacion(env);
    if (!cfg.url || !cfg.llave) return { ...pieza, estado: 'aviso', mensaje: 'Falta OPERACION_URL o LLAVE_HACIA_OPERACION: no entran obras de 2027' };
    if (estado.ultimoError) return { ...pieza, estado: 'aviso', mensaje: estado.ultimoError };
    if (!estado.ultimaVez) return { ...pieza, estado: 'ok', mensaje: 'Todavía no corre la primera vuelta' };
    const u = estado.ultimo || {};
    const mensaje = `Última vuelta: ${u.leidos || 0} pedidos leídos, ${u.nuevas || 0} obras nuevas, ${u.actualizadas || 0} actualizadas`;
    if (!libroObras(env) || u.sinBloque === undefined) return { ...pieza, estado: 'ok', mensaje };
    // Frente 09: con el libro. Mientras falte leer con el bloque (la puerta del libro no contesta o los pedidos llegan sin
    // la llave), se avisa en cada vuelta, también en las vacías; al volver, se relee desde donde faltó.
    if (u.libroFalta) {
        const porque = u.puertaLibro === 403 ? '¿falta obras.leer en la llave del Taller?'
            : u.puertaLibro === 404 ? '¿Operación todavía sin la puerta del libro?'
                : u.puertaLibro === 0 ? 'la puerta del libro no contestó' : '¿LIBRO_OBRAS_PUERTA apagada?';
        return { ...pieza, estado: 'aviso', mensaje: `${mensaje} · Operación no manda el bloque «libro» (${porque}): no llegan letra, EXTENSIVO, entregado ni cancelado; cuando vuelva se relee lo que faltó` };
    }
    return { ...pieza, estado: 'ok', mensaje: `${mensaje} · libro: ${u.completadas || 0} entregadas, ${u.reabiertas || 0} reabiertas, ${(u.desactivadas || 0) + (u.canceladas || 0)} canceladas` };
};

/** Una vuelta, sin lanzar nunca. */
export const vueltaObrasOperacion = async (opciones = {}) => {
    try {
        const r = await sincronizarObrasOperacion(opciones);
        estado.ultimaVez = new Date();
        estado.ultimoError = null;
        estado.ultimo = r;
        if (r.nuevas || r.actualizadas) console.log(`🏗️ [Obras de Operación] ${r.nuevas} nuevas, ${r.actualizadas} actualizadas (${r.leidos} pedidos leídos)`);
        return r;
    } catch (error) {
        estado.ultimoError = String(error?.message || error).slice(0, 200);
        console.error('⚠️ [Obras de Operación] No se pudieron leer los pedidos:', estado.ultimoError);
        return null;
    }
};

/** Cada 10 minutos (y una vuelta 90 s después de arrancar). Con la bandera apagada no hace nada. */
export const iniciarObrasOperacion = () => {
    // 10-dic-2026 · Con el corte, la vuelta de cinco minutos ya importa las obras.
    if (taller2027SinDrive()) return false;
    if (!obrasDesdeOperacion()) {
        console.log(`🏗️ ${BANDERA_OBRAS_OPERACION} apagada: las obras siguen saliendo solo del ÍNDICE`);
        return false;
    }
    let corriendo = false;
    const vuelta = async () => {
        if (corriendo) return;
        corriendo = true;
        try { await vueltaObrasOperacion(); } finally { corriendo = false; }
    };
    setTimeout(vuelta, 90 * 1000);
    setInterval(vuelta, MINUTOS_ENTRE_VUELTAS * 60000);
    console.log(`📅 Obras nuevas desde los pedidos de Operación (cada ${MINUTOS_ENTRE_VUELTAS} minutos)${libroObras() ? ', con letra, EXTENSIVO, entregado y cancelado del libro de obras' : ''}`);
    return true;
};

export default { obrasDesdeOperacion, libroObras, obraDePedido, sincronizarObrasOperacion, iniciarObrasOperacion, piezaObrasOperacion };
