// 11-dic-2026 · Comparar la E leída con la última etapa corregida en el Taller.
import { conCorreccionDeEtapa, compararFuenteEtapa } from './correccionesTaller.service.js';
import { respetarEdicionesManuales } from '../config/correccionesTaller.js';
// 2-ene-2027 · El cambio de fuente es el mismo para ambos libros.
import { clienteHojas, ErrorHojas } from './clienteHojas.service.js';
import { ProduccionProyecto } from '../models/index.js';
import { hojasPropias, driveNoEntra } from '../config/taller2027.js';
import { sequelize } from '../config/database.js';
import { Op } from 'sequelize';
import {
    empatePorObra, columnaId3G, ultimaColumnaConEncabezado, letraColumna, renglonesBK, idsPorRenglon, guardarObraIdProyecto,
    obraIdsDeMes
} from './obraId.service.js';
import { calidadDetieneCierre, proyectoCerradoPorElAval, claveNombre } from './calidad.service.js';
// 2-ene-2027 · Las mismas reglas que usaba la revisión de Drive para las marcas y para reconocer una obra renombrada.
import { usaTimelineSimplificado } from './reaperturaManufactura.service.js';
import { guardadaSigueSiendoDeLaObra } from './googleDrive.service.js';
import { idDelAnio, avisarSinConfigurar, llaveDeRenglon, prefijoDePestana, ANIO_BASE } from '../utils/aniosTaller.js';

// El libro ÍNDICE de cada año (frente 03, 3-dic-2026): TALLER_INDICE_POR_ANIO; 2026 es el de siempre. En 2027 no habrá
// ÍNDICE (las obras llegan de los pedidos de Operación, obrasOperacion.service.js): un año sin configurar no lee el libro de
// otro año, se enseña vacío y se avisa. Las obras de 2026 conservan su llave «MES_fila»; las de otro año, «AAAA-MES_fila».
const libroDelAnio = (anio) => idDelAnio('indice', anio);
const anioDeHoy = () => new Date().getFullYear();

// Solo para pruebas: un cliente de Sheets de mentira (sin red ni llaves).
let sheetsDePrueba = null;
export const _ponerSheetsParaPrueba = (cliente) => { sheetsDePrueba = cliente; };

// Meses en español
const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
    'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

// 2-ene-2027 · En pruebas se conserva el cliente en memoria.
const authenticate = async () => sheetsDePrueba || clienteHojas();

/**
 * Meses en español para parseo de fechas
 */
const MESES_ESPANOL = {
    'enero': 0, 'ene': 0,
    'febrero': 1, 'feb': 1,
    'marzo': 2, 'mar': 2,
    'abril': 3, 'abr': 3,
    'mayo': 4, 'may': 4,
    'junio': 5, 'jun': 5,
    'julio': 6, 'jul': 6,
    'agosto': 7, 'ago': 7,
    'septiembre': 8, 'sep': 8, 'sept': 8,
    'octubre': 9, 'oct': 9,
    'noviembre': 10, 'nov': 10,
    'diciembre': 11, 'dic': 11
};

/**
 * Parsear fecha en múltiples formatos:
 * - dd/mm/yyyy (02/01/2026)
 * - dd MES yyyy (02 enero 2026)
 * - dd-MES-yyyy (02-enero-2026)
 */
const parsearFecha = (fechaStr) => {
    if (!fechaStr) return null;

    const fechaLimpia = fechaStr.toString().trim().toLowerCase();

    // Formato dd/mm/yyyy o dd-mm-yyyy
    const partesSlash = fechaLimpia.split(/[\/\-]/);
    if (partesSlash.length === 3 && !isNaN(partesSlash[1])) {
        const dia = parseInt(partesSlash[0]);
        const mes = parseInt(partesSlash[1]) - 1;
        let anio = parseInt(partesSlash[2]);
        if (anio < 100) anio += 2000;

        const fecha = new Date(anio, mes, dia);
        if (!isNaN(fecha.getTime())) {
            return fecha.toISOString().split('T')[0];
        }
    }

    // Formato "dd MES yyyy" o "dd-MES-yyyy" (español)
    // Ejemplos: "02 enero 2026", "15-febrero-2026"
    const regexEspanol = /^(\d{1,2})[\s\-]+([a-záéíóú]+)[\s\-]+(\d{4})$/i;
    const matchEspanol = fechaLimpia.match(regexEspanol);

    if (matchEspanol) {
        const dia = parseInt(matchEspanol[1]);
        const mesTexto = matchEspanol[2].toLowerCase();
        const anio = parseInt(matchEspanol[3]);

        const mes = MESES_ESPANOL[mesTexto];

        if (mes !== undefined) {
            const fecha = new Date(anio, mes, dia);
            if (!isNaN(fecha.getTime())) {
                return fecha.toISOString().split('T')[0];
            }
        }
    }

    // Intentar parseo directo como último recurso
    const fechaDirecta = new Date(fechaLimpia);
    if (!isNaN(fechaDirecta.getTime())) {
        return fechaDirecta.toISOString().split('T')[0];
    }

    return null;
};

/**
 * Leer proyectos de producción del mes actual
 * @param {string} mes - Nombre del mes (ENERO, FEBRERO, etc.)
 */
export const leerProyectosProduccion = async (mes = null, opciones = {}) => {
    // Si no se especifica mes, usar el actual (y su año)
    const ahora = new Date();
    if (!mes) mes = MESES[ahora.getMonth()];
    const anio = Number(opciones.anio) || ahora.getFullYear();
    const spreadsheetId = libroDelAnio(anio);
    if (!spreadsheetId) {
        avisarSinConfigurar('indice', anio, 'Las obras de ese año llegan de los pedidos de Operación (TALLER_OBRAS_DESDE_OPERACION).');
        return { success: true, data: [], mes, total: 0, anio, sinLibro: true };
    }
    try {
        const sheets = await authenticate();

        console.log(`📊 Leyendo proyectos de producción del mes: ${mes}`);

        // Estructura del spreadsheet:
        // Columna B: Nombre del proyecto
        // Columna C: Fecha de ingreso
        // Columna D: Fecha de entrega máxima
        // Columna E: Check de entregado
        // Columna J: EXTENSIVO (para MTO)
        // Columna K: Tipo de proyecto
        // Datos desde fila 6

        // C1 · PLA-19: con EMPATE_POR_OBRA la lectura llega hasta la última columna con encabezado (Sheets corta lo
        // vacío) y «ID 3G» se busca por su nombre; B a K se arman tal cual los manda Sheets con B6:K200. Apagada, la
        // lectura de siempre.
        const conId = opciones.conId ?? empatePorObra();
        const lectura = await leerPestana(sheets, mes, conId, spreadsheetId);
        const rows = lectura.rows;

        if (rows.length === 0) {
            console.log(`⚠️ No se encontraron proyectos en el mes: ${mes}`);
            return {
                success: true,
                data: [],
                mes,
                total: 0,
                ...(conId ? { id3g: lectura.id3g } : {})
            };
        }

        const proyectos = interpretarRenglones(rows, mes, conId ? lectura.ids : null, anio);

        console.log(`✅ Proyectos encontrados: ${proyectos.length}`);

        return {
            success: true,
            data: proyectos,
            mes,
            total: proyectos.length,
            ...(conId ? { id3g: lectura.id3g } : {})
        };

    } catch (error) {
        console.error('❌ Error al leer proyectos de producción:', error);
        // 2-ene-2027 · Conservar el código de la puerta y evitar otro ciclo de reintentos.
        if (error instanceof ErrorHojas) throw error;

        if (error.message?.includes('Unable to parse range')) {
            throw new Error(`La pestaña "${mes}" no existe en el Google Sheet de producción`);
        }

        throw new Error(`Error al leer proyectos: ${error.message}`);
    }
};

/**
 * Una pestaña del libro. Sin ID (lo de siempre): `B6:K200`. Con ID (EMPATE_POR_OBRA): una sola lectura desde A1 hasta
 * la última columna con datos (incluye la última con encabezado), la columna «ID 3G» por su encabezado y los renglones
 * B..K recortados igual que los manda Sheets con `B6:K200`.
 */
const leerPestana = async (sheets, mes, conId, spreadsheetId) => {
    if (!conId) {
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: `${mes}!B6:K200`, // Leer un rango amplio
        });
        return { rows: response.data.values || [] };
    }
    const response = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: `${mes}!A1:ZZ200`,
    });
    const valores = response.data.values || [];
    const col = columnaId3G(valores);
    const { ids, invalidas, repetidos } = idsPorRenglon(valores, col.col);
    const ultima = ultimaColumnaConEncabezado(valores);
    avisarColumnaId3G(mes, col, repetidos);
    return {
        rows: renglonesBK(valores),
        ids,
        invalidas,
        repetidos,
        hastaColumna: ultima >= 0 ? letraColumna(ultima) : null,
        id3g: col.col === null ? { columna: null, motivo: col.motivo, ...(col.letras ? { columnas: col.letras } : {}) } : { columna: col.letra }
    };
};

// Un aviso en el registro cuando cambia el estado de la columna «ID 3G» de una pestaña (no cada 5 minutos).
const estadoColumnaId3G = new Map();
const avisarColumnaId3G = (mes, col, repetidos) => {
    const estado = col.col === null ? col.motivo : `ok:${col.letra}:${repetidos.length}`;
    if (estadoColumnaId3G.get(mes) === estado) return;
    estadoColumnaId3G.set(mes, estado);
    if (col.motivo === 'sin-columna') console.log(`🏷️ [ID 3G] La pestaña ${mes} no tiene la columna «ID 3G» (DUE-14): sus proyectos quedan sin ID.`);
    else if (col.motivo === 'varias') console.warn(`⚠️ [ID 3G] La pestaña ${mes} tiene más de una columna «ID 3G» (${col.letras.join(', ')}): no se lee ninguna.`);
    else console.log(`🏷️ [ID 3G] ${mes}: columna ${col.letra}${repetidos.length ? `; ${repetidos.length} ID repetido(s) no se toman` : ''}.`);
};

/**
 * Renglones (B..K, desde el renglón 6) → proyectos. Es la interpretación de siempre; con `ids` (EMPATE_POR_OBRA) cada
 * proyecto suma `obraId` (el ID 3G de su renglón o null).
 */
const interpretarRenglones = (rows, mes, ids, anio = anioDeHoy()) => {
        const proyectos = [];

        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const nombre = row[0]?.toString().trim(); // Columna B (índice 0 en nuestro rango)

            // Saltar filas vacías o encabezados
            if (!nombre || nombre.length < 3) continue;

            // Ignorar filas que parecen ser encabezados
            if (nombre.toUpperCase() === 'NOMBRE' || nombre.toUpperCase() === 'PROYECTO') continue;

            const fechaIngreso = parsearFecha(row[1]); // Columna C
            const fechaEntrega = parsearFecha(row[2]); // Columna D
            const entregadoCheck = row[3]?.toString().trim(); // Columna E
            const extensivoFlag = row[8]?.toString().trim().toUpperCase() || ''; // Columna J (índice 8)
            const tipoProyecto = row[9]?.toString().trim() || ''; // Columna K (índice 9)

            // Determinar si está entregado
            const estaEntregado = entregadoCheck && (
                entregadoCheck.toUpperCase() === 'TRUE' ||
                entregadoCheck.toUpperCase() === 'SI' ||
                entregadoCheck.toUpperCase() === 'SÍ' ||
                entregadoCheck === '✓' ||
                entregadoCheck === 'X' ||
                entregadoCheck === 'x'
            );

            // Determinar flags de columna J — SOLO aplican cuando columna K es MTO o GTIA.
            // Para A/B/C, cualquier valor en J se ignora (siempre entran a producción).
            const tipoUpper = tipoProyecto.toUpperCase();
            const aplicaFlagJ = tipoUpper === 'MTO' || tipoUpper === 'GTIA';
            const esExtensivo = aplicaFlagJ && extensivoFlag === 'EXTENSIVO';
            const esPremium = aplicaFlagJ && extensivoFlag === 'PREMIUM';

            const proyecto = {
                nombre,
                fechaIngreso,
                fechaEntrega,
                estaEntregado,
                tipoProyecto,
                esExtensivo,
                esPremium,
                filaOriginal: i + 6, // Para referencia (fila real en el sheet)
                spreadsheetRowId: llaveDeRenglon(mes, i + 6, anio) // ID único para sincronización («MES_fila» en 2026)
            };

            // C1 · PLA-19: el ID 3G es un dato más; la llave sigue siendo «MES_fila» (A3)
            if (ids) proyecto.obraId = ids[i] || null;

            proyectos.push(proyecto);
        }

        return proyectos;
};

const conflictosAvisados = new Set();
// 11-dic-2026 · Recordar las E estables en memoria para comparar sin escribir una fila por obra.
const lecturasDelIndice = new Map();

/**
 * Recuperación de la sincronización: si ambas sub-etapas están marcadas pero la etapa no es 'instalacion' ni
 * 'completado' (= ya cerrado desde el Excel), promover a 'instalacion' (pantalla de Completados). Regresa los cambios
 * que hay que sumar (o {}).
 * 28-oct · CALIDAD_AVAL_CIERRA: una obra que espera el aval de Calidad no es un estado inconsistente; se queda en
 * producción hasta el aval. Apagada, calidadDetieneCierre contesta false sin tocar la base y todo queda como antes.
 */
export const recuperarPorSubetapas = async (existente, etapaFinalCambios, nombre = existente.nombre, transaction) => {
    const cambios = {};
    const ambasSubEtapasDone = existente.manufactura_completado && existente.herreria_completado;
    if (ambasSubEtapasDone && etapaFinalCambios !== 'instalacion' && etapaFinalCambios !== 'completado') {
        // 11-dic-2026 · El Índice y el Libro toman el candado de Calidad antes del renglón.
        if (!existente.instalacion_completado_en && await calidadDetieneCierre(existente, { transaction })) {
            if (etapaFinalCambios !== 'produccion') cambios.etapa_actual = 'produccion';
        } else if (!existente.instalacion_completado_en && await proyectoCerradoPorElAval(existente, { transaction })) {
            // 29-oct · el aval ya la pasó a Preparado mientras tanto: no hay nada que recuperar
        } else {
            cambios.etapa_actual = 'instalacion';
            if (!existente.instalacion_completado_en) cambios.instalacion_completado_en = new Date();
            console.log(`🔧 Proyecto "${nombre}" tenía manufactura+herrería completas pero etapa=${etapaFinalCambios}; promoviendo a instalacion`);
        }
    }
    return cambios;
};

// 2-ene-2027 · Sin la revisión de Drive, las marcas salen de los planos registrados y del tipo de la obra.
const CAMPOS_TIPO = ['tipo_proyecto', 'es_extensivo', 'es_premium'];
const marcasDeProduccion = (obra) => {
    const pasa = !usaTimelineSimplificado(obra);
    return {
        tiene_manufactura: pasa && Boolean(obra.archivos_manufactura?.length),
        tiene_herreria: pasa && Boolean(obra.archivos_herreria?.length)
    };
};

/** Las marcas que cambian junto con el tipo, EXTENSIVO o PREMIUM (Índice y Libro). Vacía TALLER_DRIVE_NO_ENTRA: {}. */
export const marcasSiCambiaElTipo = (existente, cambios) => {
    if (!driveNoEntra() || !CAMPOS_TIPO.some(campo => campo in cambios)) return {};
    const obra = Object.fromEntries([...CAMPOS_TIPO, 'archivos_manufactura', 'archivos_herreria']
        .map(campo => [campo, campo in cambios ? cambios[campo] : existente[campo]]));
    return Object.fromEntries(Object.entries(marcasDeProduccion(obra))
        .filter(([campo, valor]) => Boolean(existente[campo]) !== valor));
};

const datosDeObraNueva = (proyecto) => ({
    nombre: proyecto.nombre,
    fecha_entrada: proyecto.fechaIngreso,
    fecha_limite: proyecto.fechaEntrega,
    etapa_actual: proyecto.estaEntregado ? 'completado' : 'diseno',
    spreadsheet_row_id: proyecto.spreadsheetRowId,
    tipo_proyecto: proyecto.tipoProyecto ? proyecto.tipoProyecto.toUpperCase() : null,
    es_extensivo: proyecto.esExtensivo,
    es_premium: proyecto.esPremium,
    prioridad: 3,
    activo: true
});

const SIN_PLANOS = { drive_folder_id: null, drive_sync_at: null, archivos_manufactura: [], archivos_herreria: [], archivos_ticket: [] };
const nombresDePlanos = (planos) => [planos.archivos_manufactura, planos.archivos_herreria].flatMap(lista => lista || []).map(a => a.nombre);

/**
 * 2-ene-2027 · TALLER_DRIVE_NO_ENTRA: la llave es el renglón. Si alguien borra o mete uno, las obras suben o bajan, y ya no
 * hay revisión de Drive que corrija sus listas. Antes de recorrer la pestaña, cada obra que cambia de nombre toma la
 * carpeta, las listas y las marcas de la que tenía ese nombre. Todo se guarda junto: si algo falla, no se mueve nada.
 *  - Un nombre corregido en su mismo renglón conserva sus planos si comparte una palabra que ninguna otra obra del mes usa
 *    (TOLDO o el apellido repetido no bastan).
 *  - Si no se sabe de quién son, la obra queda sin planos y se avisa.
 */
const moverPlanosConElNombre = async (proyectos, mes, prefijo) => {
    const resultado = { creadas: 0, movidas: new Set() };
    const leer = (opciones) => ProduccionProyecto.findAll({
        where: { spreadsheet_row_id: { [Op.like]: `${prefijo}\\_%` } }, order: [['id', 'ASC']], ...opciones
    });
    const guardadas = new Map((await leer({ attributes: ['id', 'nombre', 'activo', 'spreadsheet_row_id'] })).map(o => [o.spreadsheet_row_id, o]));
    const igual = (p) => guardadas.get(p.spreadsheetRowId)?.nombre === p.nombre && guardadas.get(p.spreadsheetRowId).activo;
    if (proyectos.every(igual)) return resultado;

    const enHoja = new Map(proyectos.map(p => [p.spreadsheetRowId, claveNombre(p.nombre)]));
    const avisos = [];
    await sequelize.transaction(async (transaction) => {
        // La foto se toma completa antes del primer cambio
        const previas = (await leer({ transaction, lock: transaction.LOCK.UPDATE })).map(obra => ({
            obra,
            nombre: obra.nombre,
            clave: claveNombre(obra.nombre),
            activa: obra.activo,
            seVa: enHoja.get(obra.spreadsheet_row_id) !== claveNombre(obra.nombre),
            planos: Object.fromEntries(Object.keys(SIN_PLANOS).map(campo => [campo, obra[campo]]))
        }));
        const porRenglon = new Map(previas.map(o => [o.obra.spreadsheet_row_id, o]));
        const sigueIgual = ([renglon, clave]) => porRenglon.get(renglon)?.activa && porRenglon.get(renglon).clave === clave;
        const llegaron = new Set([...enHoja].filter(r => !sigueIgual(r)).map(([, clave]) => clave));
        const tomadas = new Set();
        const sustituidas = new Set();

        for (const p of proyectos) {
            const clave = claveNombre(p.nombre);
            const previa = porRenglon.get(p.spreadsheetRowId);
            const mismoNombre = previa?.clave === clave;
            if (mismoNombre && previa.activa) continue;

            // Primero la que dejó su renglón. Dos obras con el mismo nombre no toman los planos de la misma
            const iguales = previas.filter(o => o.clave === clave && !tomadas.has(o));
            const origen = iguales.find(o => o.activa && o.seVa)
                || (mismoNombre ? previa : iguales.find(o => previa && o.activa) || iguales.find(o => o.seVa));
            if (origen === previa) continue; // reaparece en su renglón, o es una obra nueva sin planos que tomar
            if (!origen && previa.activa && !llegaron.has(previa.clave)) {
                const otras = [...previas.filter(o => o.activa), ...proyectos.filter(o => o !== p)]
                    .map(o => o.nombre).filter(nombre => claveNombre(nombre) !== previa.clave);
                if (guardadaSigueSiendoDeLaObra(p.nombre, previa.nombre, { name: otras.join(' ') })) continue;
            }

            const planos = origen?.planos || SIN_PLANOS;
            const marcas = marcasDeProduccion({
                ...planos, tipo_proyecto: p.tipoProyecto || previa?.obra.tipo_proyecto, es_extensivo: p.esExtensivo, es_premium: p.esPremium
            });
            if (origen) tomadas.add(origen);
            if (previa) {
                sustituidas.add(previa);
                await previa.obra.update({ nombre: p.nombre, ...planos, ...marcas }, { transaction });
                resultado.movidas.add(p.spreadsheetRowId);
            } else {
                await ProduccionProyecto.create({ ...datosDeObraNueva(p), ...planos, ...marcas }, { transaction });
                resultado.creadas++;
            }
            if (!origen && (previa.planos.drive_folder_id || nombresDePlanos(previa.planos).length)) {
                avisos.push(`"${p.nombre}" (${mes}, fila ${p.filaOriginal}) ocupa el renglón que era de "${previa.nombre}" y quedó sin planos: hay que subir los suyos.`);
            }
        }
        for (const o of sustituidas) {
            // Un renglón dado de baja puede guardar la lista vieja de una obra que sigue en otro renglón: esa no se avisa
            const repetida = !o.activa && previas.some(otra => otra.activa && otra.clave === o.clave);
            const nombres = tomadas.has(o) || repetida ? [] : nombresDePlanos(o.planos);
            if (nombres.length) avisos.push(`Ninguna obra de ${mes} tomó los planos de "${o.nombre}": ${nombres.join(', ')}.`);
        }
    });
    for (const aviso of avisos) console.warn(`⚠️ [Índice] ${aviso}`);
    return resultado;
};

/**
 * Sincronizar proyectos de un solo mes con la base de datos.
 * Función interna, no exportada.
 * @param {string} mes - Nombre del mes (ENERO, FEBRERO, etc.)
 * @param {number} anio - Año del libro (frente 03)
 * @returns {{ creados: number, actualizados: number, total: number }}
 */
const sincronizarMes = async (mes, anio = anioDeHoy()) => {
    // C1 · PLA-19 (EMPATE_POR_OBRA): el ID 3G de cada renglón se guarda en el proyecto (dato; nunca pisa uno distinto)
    const conId = empatePorObra();
    // 11-dic-2026 · Una lectura que ya estaba en curso no cuenta como un cambio posterior.
    const conCorrecciones = respetarEdicionesManuales();
    const leidoEn = conCorrecciones ? Date.now() : null;
    const resultado = await leerProyectosProduccion(mes, { conId, anio });
    // Las llaves de la pestaña empiezan así: «MES» en 2026 (la de siempre) y «AAAA-MES» en otro año
    const prefijo = prefijoDePestana(mes, anio);

    // 2-ene-2027 · Una pestaña vacía que ya tenía obras solo se avisa: sus obras quedan como estaban y siguen los demás meses.
    if (resultado.success && !resultado.sinLibro && !resultado.data.length) {
        const guardada = await ProduccionProyecto.findOne({
            attributes: ['id'], where: { activo: true, spreadsheet_row_id: { [Op.like]: `${prefijo}\\_%` } }
        }).catch(() => null);
        if (guardada) console.warn(`⚠️ El Índice de ${mes} ${anio} llegó vacío y ya tenía obras: se dejan como estaban.`);
    }
    if (!resultado.success || resultado.data.length === 0) {
        return { creados: 0, actualizados: 0, total: 0 };
    }

    // 2-ene-2027 · Con la bandera vacía no se consulta ni se mueve nada.
    const movimiento = driveNoEntra() ? await moverPlanosConElNombre(resultado.data, mes, prefijo) : null;
    let creados = movimiento?.creadas ?? 0;
    let actualizados = 0;
    const diferencias = [];
    const id3g = { guardados: 0, conflictos: 0 };
    const yaGuardados = conId ? await obraIdsDeMes(prefijo).catch(() => new Map()) : new Map();
    const guardarId = async (proyectoId, p) => {
        if (!conId || !p.obraId || yaGuardados.get(p.spreadsheetRowId) === p.obraId) return;
        try {
            const r = await guardarObraIdProyecto(proyectoId, p.obraId);
            if (r === 'guardado') id3g.guardados++;
            else if (r === 'conflicto' || r === 'repetido') {
                id3g.conflictos++;
                // Una vez por proyecto e ID mientras el servidor esté arriba (la sincronización corre cada 5 minutos)
                const clave = `${proyectoId}|${p.obraId}|${r}`;
                if (conflictosAvisados.has(clave)) return;
                conflictosAvisados.add(clave);
                console.warn(`⚠️ [ID 3G] "${p.nombre}" (${mes}, fila ${p.filaOriginal}): la hoja dice ${p.obraId}; no se guardó (${r === 'conflicto' ? 'el proyecto ya tiene otro ID' : 'otro proyecto activo ya tiene ese ID'}).`);
            }
        } catch (e) {
            console.error(`⚠️ [ID 3G] No se pudo guardar el ID de "${p.nombre}":`, e.message);
        }
    };

    // 11-dic-2026 · Aislar cada renglón para que un error deje seguir al resto de la vuelta.
    const sincronizarObra = async proyecto => {
        const existente = await ProduccionProyecto.findOne({
            where: { spreadsheet_row_id: proyecto.spreadsheetRowId }
        });

        if (existente) {
            // 11-dic-2026 · Leer la etapa bajo el mismo bloqueo que usa su edición manual.
            const { cambios, propuesta } = await conCorreccionDeEtapa(existente.id,
                opciones => opciones ? existente.reload(opciones) : existente, async (_, registro, transaction) => {
                const cambios = {};

                // Si estaba desactivado (se había quitado del sheet) y ahora reapareció,
                // reactivarlo para que vuelva al dashboard.
                if (existente.activo === false) {
                    cambios.activo = true;
                }

                if (existente.nombre !== proyecto.nombre) {
                    cambios.nombre = proyecto.nombre;
                }

                if (proyecto.fechaIngreso && existente.fecha_entrada !== proyecto.fechaIngreso) {
                    cambios.fecha_entrada = proyecto.fechaIngreso;
                }

                if (proyecto.fechaEntrega) {
                    if (existente.fecha_limite !== proyecto.fechaEntrega) {
                        cambios.fecha_limite = proyecto.fechaEntrega;
                    }
                } else if (existente.fecha_limite !== null) {
                    // Col D (fecha máxima de entrega) vacía / "-": limpiar la fecha
                    // vieja para no seguir mostrando un residuo en el panel. La fecha
                    // real, si existe, la resuelve el calendario en el frontend.
                    cambios.fecha_limite = null;
                    console.log(`🧹 "${proyecto.nombre}" (${mes}): col D sin fecha → limpiando fecha_limite previa (${existente.fecha_limite})`);
                }

                // 11-dic-2026 · Una E igual deja la diferencia y conserva toda la etapa manual.
                const observacion = conCorrecciones ? lecturasDelIndice.get(existente.id) : undefined;
                const { proteger, propuesta } = compararFuenteEtapa(registro, existente, 'indice', proyecto.estaEntregado, { leidoEn, observacion });
                if (!proteger && proyecto.estaEntregado && existente.etapa_actual !== 'completado') {
                    cambios.etapa_actual = 'completado';
                    cambios.fecha_completado = new Date();
                }

                // Si el proyecto estaba completado en la DB pero ya NO está marcado en el Excel,
                // revertir a 'diseno' para que vuelva a aparecer en el dashboard.
                if (!proteger && !proyecto.estaEntregado && existente.etapa_actual === 'completado') {
                    cambios.etapa_actual = 'diseno';
                    cambios.fecha_completado = null;
                    console.log(`⚠️ Proyecto "${proyecto.nombre}" desmarcado como completado en Excel, revirtiendo a diseño`);
                }

                // Recuperación: arreglar proyectos que quedaron en estado inconsistente (ver recuperarPorSubetapas).
                if (!proteger) Object.assign(cambios, await recuperarPorSubetapas(existente, cambios.etapa_actual ?? existente.etapa_actual, proyecto.nombre, transaction));

                if (proyecto.tipoProyecto && existente.tipo_proyecto !== proyecto.tipoProyecto.toUpperCase()) {
                    cambios.tipo_proyecto = proyecto.tipoProyecto.toUpperCase();
                }

                if (existente.es_extensivo !== proyecto.esExtensivo) {
                    cambios.es_extensivo = proyecto.esExtensivo;
                }

                if (existente.es_premium !== proyecto.esPremium) {
                    cambios.es_premium = proyecto.esPremium;
                }
                Object.assign(cambios, marcasSiCambiaElTipo(existente, cambios));

                if (Object.keys(cambios).length > 0) {
                    await existente.update(cambios, transaction ? { transaction } : undefined);
                }
                return { cambios, propuesta };
            });
            if (Object.keys(cambios).length > 0) {
                actualizados++;
                console.log(`📝 Actualizado: "${proyecto.nombre}" (${mes}) - Cambios: ${Object.keys(cambios).join(', ')}`);
            } else if (movimiento?.movidas.has(proyecto.spreadsheetRowId)) actualizados++;
            if (propuesta) diferencias.push({ proyectoId: existente.id, ...propuesta });
            if (conCorrecciones && (lecturasDelIndice.get(existente.id)?.momento ?? 0) <= leidoEn) {
                lecturasDelIndice.set(existente.id, { entregado: Boolean(proyecto.estaEntregado), momento: leidoEn });
            }
            await guardarId(existente.id, proyecto);
        } else {
            const nuevo = await ProduccionProyecto.create(datosDeObraNueva(proyecto));
            creados++;
            if (conCorrecciones) lecturasDelIndice.set(nuevo.id, { entregado: Boolean(proyecto.estaEntregado), momento: leidoEn });
            console.log(`✨ Creado: "${proyecto.nombre}" (${mes}) - ${proyecto.tipoProyecto || 'sin tipo'}`);
            await guardarId(nuevo.id, proyecto);
        }
    };
    for (const proyecto of resultado.data) {
        try {
            await sincronizarObra(proyecto);
        } catch (error) {
            if (!conCorrecciones) throw error;
            console.error(`⚠️ [Índice] No se pudo sincronizar "${proyecto.nombre}" (${mes}, fila ${proyecto.filaOriginal}):`, error.message);
        }
    }
    if (conId && id3g.guardados) {
        console.log(`🏷️ [ID 3G] ${mes}: ${id3g.guardados} ID guardado(s), ${id3g.conflictos} sin guardar por conflicto`);
    }

    // Desactivar proyectos de ESTE mes que ya NO están en el sheet (fila borrada o
    // vaciada = proyecto cancelado/quitado). Quedan en la DB como histórico pero
    // salen de todos los dashboards. Es seguro: el early-return de arriba evita
    // ejecutar esto cuando la lectura del mes vino vacía (no desactiva en masa).
    const rowIdsEnSheet = resultado.data.map(p => p.spreadsheetRowId);
    const huerfanos = await ProduccionProyecto.findAll({
        where: {
            activo: true,
            spreadsheet_row_id: { [Op.like]: `${prefijo}\\_%`, [Op.notIn]: rowIdsEnSheet }
        }
    });

    let desactivados = 0;
    for (const orf of huerfanos) {
        // 11-dic-2026 · Un error al desactivar tampoco deja sin revisar las otras obras del mes.
        try {
            await orf.update({ activo: false });
            if (conCorrecciones) lecturasDelIndice.delete(orf.id);
            desactivados++;
            console.log(`🚫 Desactivado (ya no está en el sheet): "${orf.nombre}" (${mes})`);
        } catch (error) {
            if (!conCorrecciones) throw error;
            console.error(`⚠️ [Índice] No se pudo desactivar "${orf.nombre}" (${mes}):`, error.message);
        }
    }

    return { creados, actualizados, desactivados, total: resultado.data.length, ...(leidoEn ? { diferencias } : {}), ...(conId ? { id3g } : {}) };
};

/**
 * Qué pestañas recorre la sincronización sin mes (frente 03). Pura salvo el aviso.
 *   - Del año actual, de ENERO al mes actual (lo de siempre), si su ÍNDICE está configurado; si no, nada y un aviso: en
 *     2027 no hay ÍNDICE y sus obras llegan de Operación.
 *   - Del año pasado, sus 12 pestañas si su ÍNDICE está configurado: en enero de 2027 las obras de diciembre de 2026
 *     siguen vivas (es lo mismo que ya recorre diciembre). En 2026 no hay 2025 configurado: todo queda igual.
 * Cada par lleva su etiqueta: el mes solo si es del año actual (como siempre) y «MES AAAA» si es de otro año.
 */
export const paresDeLaSincronizacion = (ahora = new Date(), { soloHistorico = false } = {}) => {
    const anio = ahora.getFullYear();
    const pares = [];
    // 10-dic-2026 · El barrido del corte conserva el Índice de 2026 incluso en años posteriores.
    if (soloHistorico && anio > ANIO_BASE) {
        return MESES.map(mes => ({ anio: ANIO_BASE, mes, etiqueta: `${mes} ${ANIO_BASE}` }));
    }
    // 2-ene-2027 · Mantener 2026 después de 2027 sin quitar otros años configurados ni repetir pestañas.
    if (hojasPropias() && anio > ANIO_BASE + 1) {
        for (const mes of MESES) pares.push({ anio: ANIO_BASE, mes, etiqueta: `${mes} ${ANIO_BASE}` });
    }
    if (libroDelAnio(anio - 1)) for (const m of MESES) pares.push({ anio: anio - 1, mes: m, etiqueta: `${m} ${anio - 1}` });
    if (libroDelAnio(anio)) for (const m of MESES.slice(0, ahora.getMonth() + 1)) pares.push({ anio, mes: m, etiqueta: m });
    else avisarSinConfigurar('indice', anio, 'Las obras de ese año llegan de los pedidos de Operación (TALLER_OBRAS_DESDE_OPERACION).');
    return pares;
};

/**
 * Sincronizar proyectos del spreadsheet con la base de datos.
 * - Si se pasa un mes específico, sincroniza solo esa pestaña (del año actual, o del que diga `anio`).
 * - Si no se pasa mes, sincroniza todas las pestañas desde ENERO hasta el mes actual,
 *   de modo que los proyectos rezagados de meses anteriores también se actualizan (y, desde el frente 03, las del año
 *   pasado si su ÍNDICE está configurado: ver paresDeLaSincronizacion).
 * @param {string} mes - Mes específico a sincronizar (opcional)
 * @param {{ anio?: number, ahora?: Date, soloHistorico?: boolean }} [opciones]
 */
export const sincronizarConDB = async (mes = null, { anio = null, ahora = new Date(), soloHistorico = false } = {}) => {
    try {
        // Mes específico solicitado → una sola pestaña
        if (mes) {
            console.log(`🔄 Sincronizando mes específico: ${mes}...`);
            const resultado = await sincronizarMes(mes, Number(anio) || ahora.getFullYear());
            console.log(`✅ Sincronización completada (${mes}): ${resultado.creados} creados, ${resultado.actualizados} actualizados, ${resultado.desactivados} desactivados`);

            return {
                success: true,
                message: `Sincronización completada (${mes})`,
                meses: [mes],
                creados: resultado.creados,
                actualizados: resultado.actualizados,
                desactivados: resultado.desactivados,
                total: resultado.total,
                // 11-dic-2026 · La sincronización manual muestra las diferencias de la pestaña.
                ...(resultado.diferencias ? { diferencias: resultado.diferencias } : {})
            };
        }

        // Sin mes → iterar desde enero hasta el mes actual (y el año pasado, si tiene ÍNDICE configurado)
        const pares = paresDeLaSincronizacion(ahora, { soloHistorico });

        console.log(`🔄 Sincronizando meses: ${pares.map((p) => p.etiqueta).join(', ')}...`);

        let totalCreados = 0;
        let totalActualizados = 0;
        let totalDesactivados = 0;
        let totalProyectos = 0;
        const mesesSincronizados = [];
        // 11-dic-2026 · Reunir diferencias para quien revisa varias pestañas.
        const diferencias = respetarEdicionesManuales() ? [] : null;

        for (const { anio: a, mes: m, etiqueta } of pares) {
            try {
                const resultado = await sincronizarMes(m, a);
                totalCreados += resultado.creados;
                totalActualizados += resultado.actualizados;
                totalDesactivados += resultado.desactivados;
                totalProyectos += resultado.total;
                mesesSincronizados.push(etiqueta);
                if (diferencias && resultado.diferencias) diferencias.push(...resultado.diferencias);
            } catch (error) {
                // Pestaña inexistente en el spreadsheet → se omite sin cortar el bucle
                // 2-ene-2027 · Una falla de la puerta no equivale a una pestaña omitida.
                if (!(error instanceof ErrorHojas) && error.message?.includes('no existe')) {
                    console.log(`⚠️ Pestaña "${etiqueta}" no encontrada en el spreadsheet, se omitió`);
                    continue;
                }
                throw error;
            }
        }

        console.log(`✅ Sincronización completada: ${totalCreados} creados, ${totalActualizados} actualizados, ${totalDesactivados} desactivados en ${mesesSincronizados.length} mes(es)`);

        return {
            success: true,
            message: `Sincronización completada (${mesesSincronizados.length} mes${mesesSincronizados.length !== 1 ? 'es' : ''})`,
            meses: mesesSincronizados,
            creados: totalCreados,
            actualizados: totalActualizados,
            desactivados: totalDesactivados,
            total: totalProyectos,
            ...(diferencias ? { diferencias } : {})
        };

    } catch (error) {
        console.error('❌ Error al sincronizar:', error);
        throw error;
    }
};

/**
 * C1 · PLA-19 — Para el ensayo del ID 3G (solo lectura): una pestaña leída como hoy (B6:K200) y como la leería la
 * sincronización con EMPATE_POR_OBRA, y si lo de B a K salió igual. No guarda nada.
 */
export const leerMesParaEnsayoId3g = async (mes, anio = anioDeHoy()) => {
    const spreadsheetId = libroDelAnio(anio);
    if (!spreadsheetId) throw new Error(`La pestaña "${mes}" no existe: el ÍNDICE de ${anio} no está configurado`);
    const sheets = await authenticate();
    let hoy, ancha;
    try {
        hoy = await leerPestana(sheets, mes, false, spreadsheetId);
        ancha = await leerPestana(sheets, mes, true, spreadsheetId);
    } catch (error) {
        if (error.message?.includes('Unable to parse range')) throw new Error(`La pestaña "${mes}" no existe en el Google Sheet de producción`);
        throw error;
    }
    const deHoy = interpretarRenglones(hoy.rows, mes, null, anio);
    const conId = interpretarRenglones(ancha.rows, mes, ancha.ids, anio);
    const sinId = conId.map(({ obraId, ...resto }) => resto);
    const diferenciasBK = [];
    const n = Math.max(deHoy.length, sinId.length);
    for (let i = 0; i < n; i++) {
        if (JSON.stringify(deHoy[i]) !== JSON.stringify(sinId[i])) diferenciasBK.push({ renglon: (deHoy[i] || sinId[i])?.filaOriginal ?? null });
    }
    return {
        proyectos: conId,
        id3g: ancha.id3g,
        invalidas: ancha.invalidas,
        repetidos: ancha.repetidos,
        hastaColumna: ancha.hastaColumna,
        bkIgual: diferenciasBK.length === 0,
        diferenciasBK: diferenciasBK.slice(0, 20)
    };
};

/** Los meses que recorre la sincronización sin mes (de enero al mes actual). */
export const mesesDeLaSincronizacion = () => MESES.slice(0, new Date().getMonth() + 1);

/**
 * Obtener lista de meses disponibles en el spreadsheet
 */
export const obtenerMesesDisponibles = async (anio = anioDeHoy()) => {
    const spreadsheetId = libroDelAnio(anio);
    if (!spreadsheetId) {
        avisarSinConfigurar('indice', anio);
        return { success: true, data: [], todasLasHojas: [], sinLibro: true };
    }
    try {
        const sheets = await authenticate();

        const response = await sheets.spreadsheets.get({
            spreadsheetId,
        });

        const hojas = response.data.sheets.map(sheet => sheet.properties.title);

        // Filtrar solo los que parecen ser meses
        const mesesEncontrados = hojas.filter(hoja =>
            MESES.includes(hoja.toUpperCase())
        );

        return {
            success: true,
            data: mesesEncontrados,
            todasLasHojas: hojas
        };

    } catch (error) {
        console.error('Error al obtener meses:', error);
        throw error;
    }
};

export default {
    leerProyectosProduccion,
    sincronizarConDB,
    obtenerMesesDisponibles
};
