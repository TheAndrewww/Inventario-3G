/**
 * «Subir producción» desde el Taller (pedido de Isa del 3-dic-2026, «¿a dónde subo la producción?»).
 *
 * Hoy Isa arrastra los PDF a Drive, a 2026/PRODUCCION/<mes>/<obra>, y el Taller los encuentra revisando 50 obras cada 10
 * minutos. Con esto los sube desde la ventana de la obra del tablero: elige el área, suelta uno o varios PDF y, si es un
 * ajuste, marca a cuál reemplaza. Lo que pasa después es lo de siempre, solo que en ese momento:
 *
 *   1. El PDF se guarda en la carpeta de PRODUCCIÓN de la obra con la cuenta dueña (la misma escritura que los tickets:
 *      authenticateEscritura, GOOGLE_OAUTH_*). El nombre lleva el área al frente («HERRERÍA - Plano.pdf»,
 *      «MANUFACTURA - Plano.pdf») para que la regla de siempre (clasificarNombrePDF) lo cuente en el área elegida.
 *   2. «Reemplaza a…» MUEVE el anterior a la subcarpeta «ANTERIORES» de la obra. Nunca se borra nada. La revisión de Drive
 *      solo mira los PDF sueltos de la carpeta, así que el anterior deja de contar.
 *   3. Enseguida corre la sincronización de esa obra (sincronizarProyecto) y sale el aviso de siempre al grupo de
 *      PRODUCCIÓN («Se subió producción de…»). Como la lista de la obra ya quedó al día, la revisión de cada 10 minutos no
 *      lo vuelve a avisar.
 *
 * Bandera TALLER_SUBIR_PRODUCCION, APAGADA: sin ella las rutas responden 404 y la pantalla no enseña el botón. Se lee en
 * cada llamada (1, true, si, sí u on), como las demás banderas del Taller.
 *
 * Nada de aquí cambia lo que ya existe: las TV, las terminales, la ventana de la obra, Carla y la tableta leen la misma
 * carpeta con la misma regla. Las piezas que tocan Drive se pueden cambiar para probar sin red (ver tests/).
 */
import { Readable } from 'stream';
import {
    authenticate, authenticateEscritura, buscarCarpetaProyecto, sincronizarProyecto, clasificarNombrePDF
} from './googleDrive.service.js';
import { avisarArchivosNuevos, avisarTicketSubido } from './avisosProduccion.service.js';
import { limpiarCache } from './driveCarpetas.service.js';
import { motivoLegible } from './ticketDrive.service.js';
import { vaAB2, configB2, crearClienteB2, listarObraB2, entradaB2, idDeObjeto, leerIdB2, CARPETA_ANTERIORES as ANTERIORES_B2 } from './produccionB2.service.js';
// 10-dic-2026 · Para sustituir un plano histórico se valida su carpeta y se marca en B2.
import { CARPETA_REEMPLAZOS_DRIVE, esObraDe2027 } from './produccionB2.service.js';
// 2-ene-2027 · Los proyectos que omiten producción siguen sin entrar a las pantallas del Taller.
import { usaTimelineSimplificado } from './reaperturaManufactura.service.js';
import { taller2027SinDrive, driveNoEntra } from '../config/taller2027.js';

const SI = new Set(['1', 'true', 'si', 'sí', 'on']);

/** ¿Está encendida? Apagada por omisión. */
export const subirProduccionEncendida = (env = process.env) =>
    SI.has(String(env.TALLER_SUBIR_PRODUCCION ?? '').trim().toLowerCase());

/**
 * N.º 38 (junta del 5-dic) · TALLER_SUBIR_PRODUCCION_ARRIBA, APAGADA: además del botón de la ventana de la obra, uno
 * «Subir producción» arriba del tablero con la lista de obras. Solo cuenta con TALLER_SUBIR_PRODUCCION encendida (sin
 * ella las rutas responden 404 y no hay ningún botón). La pantalla lo sabe por /subir-produccion/estado (`arriba`).
 */
export const subirProduccionArriba = (env = process.env) =>
    subirProduccionEncendida(env) && SI.has(String(env.TALLER_SUBIR_PRODUCCION_ARRIBA ?? '').trim().toLowerCase());

/** Suben los mismos que crean la producción (administración y diseño); almacén y calidad solo ven la carpeta. */
export const ROLES_SUBEN = ['administrador', 'diseñador'];

export const MAX_MB = 25;
export const MAX_BYTES = MAX_MB * 1024 * 1024;
export const MAX_ARCHIVOS = 10;
export const CARPETA_ANTERIORES = 'ANTERIORES';

/** Cómo empieza el nombre en Drive según el área. Es lo que lee la regla de siempre. */
export const PREFIJO_AREA = { manufactura: 'MANUFACTURA', herreria: 'HERRERÍA' };
export const AREAS = Object.keys(PREFIJO_AREA);

const CARPETA_DRIVE = 'application/vnd.google-apps.folder';
const ID_DRIVE = /^[A-Za-z0-9_-]{10,200}$/;

const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/** Error con el código HTTP que debe ver la pantalla y un mensaje en español. */
export class ErrorSubida extends Error {
    constructor(status, message, codigo = null) {
        super(message);
        this.status = status;
        this.codigo = codigo;
    }
}

/** ¿El contenido es de verdad un PDF? Busca la marca «%PDF-» en el primer kilobyte (así lo pide el formato). */
export const esPDF = (buffer) => Buffer.isBuffer(buffer) && buffer.length > 8 && buffer.subarray(0, 1024).includes('%PDF-');

/**
 * El nombre original, limpio para Drive: sin ruta ni extensión .pdf, sin caracteres de control ni diagonales, con espacios
 * sencillos y a lo más 150 letras. Si ya traía el área al frente («Herrería - X»), se le quita para no repetirla.
 */
export const limpiarNombreOriginal = (original, area = null) => {
    // NFC: la Mac manda los acentos separados («i» + «´»); así Drive y la regla ven una sola letra
    let base = String(original ?? '').normalize('NFC').split(/[\\/]/).pop();
    base = base.replace(/\.pdf$/i, '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (area && PREFIJO_AREA[area]) {
        const prefijo = new RegExp(`^${sinAcentos(PREFIJO_AREA[area])}\\s*[-–—:.]+\\s*`);
        const m = prefijo.exec(sinAcentos(base));
        if (m && base.length > m[0].length) base = base.slice(m[0].length);
    }
    base = base.replace(/^[\s\-–—_.:·]+|[\s\-–—_.:·]+$/g, '').slice(0, 150).trim();
    return base || 'Producción';
};

/** «HERRERÍA - <original>.pdf» o «MANUFACTURA - <original>.pdf». */
export const nombreEnDrive = (area, original) => `${PREFIJO_AREA[area]} - ${limpiarNombreOriginal(original, area)}.pdf`;

/**
 * Si el nombre haría que la regla de siempre lo cuente en otra área (o lo ignore), el motivo en palabras; si no, null.
 * Pasa con Manufactura cuando el nombre dice «herrería» (la regla lo contaría como herrería) o «reporte diario» (lo
 * ignora). Se avisa en vez de cambiarle el nombre al archivo.
 */
export const problemaDeNombre = (area, original) => {
    const nombre = nombreEnDrive(area, original);
    const clase = clasificarNombrePDF(nombre);
    if (clase === area) return null;
    const visible = String(original ?? '').normalize('NFC').split(/[\\/]/).pop();
    if (clase === 'herreria') {
        return `«${visible}» dice «herrería» en el nombre: el taller lo contaría como Herrería. Súbelo como Herrería o cámbiale el nombre.`;
    }
    return `Con el nombre «${visible}» el taller no lo contaría como ${area === 'herreria' ? 'Herrería' : 'Manufactura'}. Cámbiale el nombre.`;
};

/** Un nombre que no choque con los de la carpeta: «X.pdf», «X (2).pdf», «X (3).pdf»… (sin importar mayúsculas). */
export const nombreLibre = (nombre, ocupados) => {
    const tomados = new Set([...ocupados].map((n) => String(n).toLowerCase()));
    if (!tomados.has(nombre.toLowerCase())) return nombre;
    const base = nombre.replace(/\.pdf$/i, '');
    for (let i = 2; i < 1000; i++) {
        const otro = `${base} (${i}).pdf`;
        if (!tomados.has(otro.toLowerCase())) return otro;
    }
    return `${base} (${Date.now()}).pdf`;
};

/**
 * Revisa la petición antes de tocar Drive. Regresa { area, archivos, reemplaza } o lanza ErrorSubida (400).
 *   archivos: [{ originalname, buffer, size }] (lo que deja multer).
 *   reemplaza: id o lista de ids de Drive (de la carpeta de la obra) que pasan a ANTERIORES.
 */
export const validarSubida = ({ area, archivos, reemplaza }) => {
    const a = String(area ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (!AREAS.includes(a)) throw new ErrorSubida(400, 'Elige el área: Manufactura o Herrería.');
    const lista = Array.isArray(archivos) ? archivos : [];
    if (!lista.length) throw new ErrorSubida(400, 'Suelta al menos un PDF.');
    if (lista.length > MAX_ARCHIVOS) throw new ErrorSubida(400, `Hasta ${MAX_ARCHIVOS} PDF por vez.`);
    for (const f of lista) {
        if (!esPDF(f?.buffer)) throw new ErrorSubida(400, `«${f?.originalname || 'El archivo'}» no es un PDF.`);
        if ((f.size ?? f.buffer.length) > MAX_BYTES) throw new ErrorSubida(413, `«${f.originalname}» pesa más de ${MAX_MB} MB.`);
        const problema = problemaDeNombre(a, f.originalname);
        if (problema) throw new ErrorSubida(400, problema);
    }
    const ids = [...new Set((Array.isArray(reemplaza) ? reemplaza : reemplaza ? [reemplaza] : [])
        .map((x) => String(x).trim()).filter(Boolean))];
    if (ids.some((id) => !ID_DRIVE.test(id))) throw new ErrorSubida(400, 'El archivo a reemplazar no es válido.');
    return { area: a, archivos: lista, reemplaza: ids };
};

// ---------- Drive (piezas cambiables para las pruebas) ----------

/**
 * Lo que cuelga directo de la carpeta de la obra: [{ id, name, mimeType, shortcutDetails }]. Con shortcutDetails, porque la
 * ventana enseña un acceso directo con el id del archivo al que apunta (driveCarpetas.service.js › mapearArchivo).
 */
export const hijosDeCarpeta = async (drive, carpetaId) => {
    const r = await drive.files.list({
        q: `'${carpetaId}' in parents and trashed = false`,
        fields: 'files(id, name, mimeType, shortcutDetails)',
        pageSize: 1000,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true
    });
    return r.data.files || [];
};

/** La subcarpeta ANTERIORES de la obra; si no existe, se crea. → id */
export const carpetaAnteriores = async (drive, carpetaId, hijos) => {
    const hay = hijos.find((h) => h.mimeType === CARPETA_DRIVE && sinAcentos(h.name).trim() === CARPETA_ANTERIORES);
    if (hay) return hay.id;
    const r = await drive.files.create({
        requestBody: { name: CARPETA_ANTERIORES, mimeType: CARPETA_DRIVE, parents: [carpetaId] },
        fields: 'id, name',
        supportsAllDrives: true
    });
    return r.data.id;
};

/** Pasa un archivo de la carpeta de la obra a ANTERIORES (no lo borra ni lo copia). */
export const moverAAnteriores = async (drive, archivoId, carpetaId, anterioresId) => {
    const r = await drive.files.update({
        fileId: archivoId,
        addParents: anterioresId,
        removeParents: carpetaId,
        fields: 'id, name',
        supportsAllDrives: true
    });
    return r.data;
};

/** Crea el PDF en la carpeta de la obra. → { id, name, webViewLink } */
export const crearPDF = async (drive, carpetaId, buffer, nombre, { area, quien } = {}) => {
    const r = await drive.files.create({
        requestBody: {
            name: nombre,
            mimeType: 'application/pdf',
            parents: [carpetaId],
            description: `Subido desde el Taller («Subir producción»)${quien ? ` por ${quien}` : ''}. Área: ${area === 'herreria' ? 'Herrería' : 'Manufactura'}.`,
            // Para la fase B (almacén 3G): saber qué llegó por el botón sin depender del nombre
            appProperties: { origen: 'taller-subir-produccion', area: area || '' }
        },
        media: { mimeType: 'application/pdf', body: Readable.from(buffer) },
        // 2-ene-2027 · La terminal necesita la liga de descarga sin esperar otra lectura de la carpeta.
        fields: driveNoEntra() ? 'id, name, webViewLink, webContentLink, size, createdTime' : 'id, name, webViewLink',
        supportsAllDrives: true
    });
    return r.data;
};

/** La carpeta de PRODUCCIÓN de la obra: la que ya tiene guardada o, si no, la búsqueda de siempre en su mes. */
export const carpetaDeLaObra = async (proyecto, { buscar = buscarCarpetaProyecto } = {}) => {
    if (proyecto.drive_folder_id) return proyecto.drive_folder_id;
    const mesHint = proyecto.spreadsheet_row_id?.split('_')[0] || null;
    const carpeta = await buscar(proyecto.nombre, mesHint);
    return carpeta?.id || null;
};

/**
 * Corre la sincronización de esa obra y avisa al grupo lo nuevo, igual que el «Actualizar carpeta» de siempre
 * (produccion.controller.js › sincronizarProyectoDrive). Nunca lanza. → { sincronizado, avisado, resultado }
 */
export const sincronizarYAvisar = async (proyecto, {
    sincronizar = sincronizarProyecto, avisarNuevos = avisarArchivosNuevos, avisarTicket = avisarTicketSubido
} = {}) => {
    try {
        // Se relee la obra: si la revisión de cada 10 minutos la tocó mientras se subía, se compara contra su lista de hoy
        // y no contra la de cuando llegó la petición (así no se avisa dos veces lo mismo)
        // 2-ene-2027 · Si no se pudo refrescar la lista, evitar sobrescribirla desde una copia vieja.
        if (typeof proyecto?.reload === 'function') {
            if (driveNoEntra()) await proyecto.reload();
            else await proyecto.reload().catch(() => {});
        }
        const resultado = await sincronizar(proyecto);
        if (!resultado?.success) return { sincronizado: false, avisado: false, resultado };
        const nuevos = resultado.nuevos;
        let avisado = false;
        if (nuevos && (nuevos.manufactura.length > 0 || nuevos.herreria.length > 0)) {
            avisado = await avisarNuevos({ proyecto: proyecto.nombre, manufactura: nuevos.manufactura, herreria: nuevos.herreria })
                .then((r) => r !== false)
                .catch((err) => { console.error('⚠️ Subir producción: no se pudo avisar al grupo:', err.message); return false; });
        }
        // Un ticket que alguien arrastró a mano y la revisión aún no veía: se avisa aquí para no perder su aviso
        for (const ticket of (nuevos?.tickets || [])) {
            await avisarTicket({ proyecto: proyecto.nombre })
                .catch((err) => console.error(`⚠️ Subir producción: no se pudo avisar el ticket ${ticket}:`, err.message));
        }
        return { sincronizado: true, avisado, resultado };
    } catch (error) {
        console.error(`⚠️ Subir producción: no se pudo sincronizar «${proyecto?.nombre}»:`, error.message);
        return { sincronizado: false, avisado: false, resultado: null };
    }
};

// Una obra no recibe dos subidas a la vez (doble clic o dos pestañas): la segunda espera a que acabe la primera.
const enCurso = new Set();

/** ¿Se está subiendo producción a esta obra ahora mismo? (la revisión de cada 10 minutos se la salta esa vuelta) */
export const subidaEnCurso = (proyectoId) => enCurso.has(proyectoId);

// La revisión de cada 10 minutos y la subida no tocan la misma obra a la vez (solo con la bandera encendida). La revisión
// pregunta subidaEnCurso y marca la obra en el mismo instante (sin esperas en medio), y la subida se anota en enCurso
// también de golpe: así pasa una de dos cosas, nunca las dos.
//   - La subida llegó primero: la revisión se salta la obra esa vuelta.
//   - La revisión llegó primero: la subida espera a que termine con esa obra ANTES de escribir en Drive. La revisión no
//     ve el PDF nuevo (todavía no existe) y el aviso sale una sola vez, por la subida.
const enRevision = new Map();

/** La revisión de cada 10 minutos empieza con esta obra. → función para soltarla (llamarla dos veces no hace daño). */
export const empezarRevision = (proyectoId) => {
    let soltar;
    const termina = new Promise((r) => { soltar = r; });
    enRevision.set(proyectoId, termina);
    return () => {
        if (enRevision.get(proyectoId) === termina) enRevision.delete(proyectoId);
        soltar();
    };
};

/** ¿La revisión de cada 10 minutos está con esta obra ahora mismo? */
export const revisionEnCurso = (proyectoId) => enRevision.has(proyectoId);

/** Si la revisión está con esta obra, espera a que la suelte (a lo más maxMs; Drive lento no deja colgada la subida). */
export const esperarRevision = async (proyectoId, maxMs = 60000) => {
    const termina = enRevision.get(proyectoId);
    if (!termina) return;
    let reloj;
    await Promise.race([termina, new Promise((r) => { reloj = setTimeout(r, maxMs); })]);
    clearTimeout(reloj);
};

// 2-ene-2027 · Solo una subida confirmada cambia su área. La carpeta, las demás listas y la fecha quedan intactas.
const registrarSubida = async (proyecto, area, entradas, movidos) => {
    const campo = `archivos_${area}`;
    const guardados = proyecto[campo] || [];
    const reemplazados = new Set(movidos.map(a => a.id));
    const vigentes = guardados.filter(a => !reemplazados.has(a.id));
    const nuevas = entradas.filter(a => !vigentes.some(g => g.id === a.id));
    if (!nuevas.length) return { success: false };

    // 2-ene-2027 · B2 tiene su propio historial. Conservar aquí las ligas de Drive que pasaron a Anteriores.
    const anteriores = guardados.filter(a => reemplazados.has(a.id)).flatMap(({ anteriores = [], ...a }) =>
        a.almacen === 'b2' ? anteriores : [...anteriores, a]);
    if (anteriores.length) nuevas[0] = { ...nuevas[0], anteriores };
    // 2-ene-2027 · Para los mantenimientos que pasan directo solo se guarda el PDF en la obra.
    const directo = usaTimelineSimplificado(proyecto);
    await proyecto.update({ [campo]: [...vigentes, ...nuevas], ...(directo ? {} : { [`tiene_${area}`]: true }) });
    if (directo) return { success: true };
    const nuevos = { manufactura: [], herreria: [], tickets: [] };
    nuevos[area] = nuevas.map(a => a.nombre);
    return { success: true, nuevos };
};

/** ¿Los PDF subidos ya están en las listas de la obra (archivos_manufactura / archivos_herreria)? */
const yaEnLasListas = (proyecto, subidos) => {
    const ids = new Set([...(proyecto?.archivos_manufactura || []), ...(proyecto?.archivos_herreria || [])].map((a) => a?.id));
    return subidos.length > 0 && subidos.every((s) => ids.has(s.id));
};

/**
 * Sube los PDF de una obra. `proyecto` es la instancia de ProduccionProyecto (la sincronización la actualiza).
 * Regresa { carpetaId, subidos: [{ id, nombre, link }], fallidos: [{ nombre, motivo }], movidos: [{ id, nombre }],
 *           sinMover: [{ id, nombre, motivo }], sincronizado, avisado, notas: [texto] }.
 * Lanza ErrorSubida si no se pudo subir nada (sin carpeta 409, Drive sin permiso 503, Drive falló 502).
 */
export const subirProduccion = async ({ proyecto, area, archivos, reemplaza = [], quien = null }, piezas = {}) => {
    const {
        escritura = authenticateEscritura,
        buscarCarpeta = carpetaDeLaObra,
        sincronizarAvisar = sincronizarYAvisar,
        olvidarCache = limpiarCache,
        esperarLaRevision = esperarRevision,
        aB2 = vaAB2,
        subirB2 = subirAB2
    } = piezas;

    if (enCurso.has(proyecto.id)) {
        throw new ErrorSubida(409, 'Ya se está subiendo producción a esta obra. Espera a que termine.', 'EN_CURSO');
    }
    enCurso.add(proyecto.id);
    try {
        // Si la revisión de cada 10 minutos ya iba con esta obra, primero termina ella (ver enRevision arriba)
        await esperarLaRevision(proyecto.id);

        // N.º 38 · Obra de 2027 con TALLER_PRODUCCION_B2: a su carpeta de B2 (desde 2027 no hay carpetas en Drive).
        // Apagada, o una obra de 2026, sigue exactamente lo de abajo.
        if (aB2(proyecto)) {
            return await subirB2({ proyecto, area, archivos, reemplaza, quien }, { sincronizarAvisar, olvidarCache });
        }

        const carpetaId = await buscarCarpeta(proyecto);
        if (!carpetaId) {
            throw new ErrorSubida(409, 'Esta obra todavía no tiene carpeta de PRODUCCIÓN en Drive. Pide que la creen (o revisa su nombre) y vuelve a intentar.', 'SIN_CARPETA');
        }

        let drive;
        try {
            drive = await escritura();
        } catch (error) {
            throw new ErrorSubida(503, motivoLegible(error), 'SIN_PERMISO');
        }

        let hijos;
        try {
            hijos = await hijosDeCarpeta(drive, carpetaId);
        } catch (error) {
            throw new ErrorSubida(502, `No se pudo abrir la carpeta de la obra en Drive: ${motivoLegible(error)}`, 'DRIVE');
        }

        // «Reemplaza a…» solo puede señalar PDF sueltos de ESTA carpeta (nunca otro archivo de Drive)
        // Un acceso directo llega con el id del archivo al que apunta (así lo enseña la ventana): se mueve el acceso directo
        const esCarpeta = (h) => h.mimeType === CARPETA_DRIVE || h.shortcutDetails?.targetMimeType === CARPETA_DRIVE;
        const elegidos = reemplaza.map((id) => hijos.find((h) => (h.id === id || h.shortcutDetails?.targetId === id) && !esCarpeta(h)));
        const reemplazados = elegidos.filter((h, i) => !h || elegidos.findIndex((x) => x?.id === h.id) === i);
        if (reemplazados.some((h) => !h)) {
            throw new ErrorSubida(400, 'El archivo a reemplazar ya no está en la carpeta de la obra. Abre la carpeta otra vez.', 'REEMPLAZA');
        }
        // …y solo lo que la regla de siempre cuenta como producción de esa área: nunca el avance o el check de la tableta,
        // el reporte diario, el de calidad o un ticket (la tableta y Carla los buscan donde los dejaron)
        const ajeno = reemplazados.find((h) => clasificarNombrePDF(h.name) !== area);
        if (ajeno) {
            throw new ErrorSubida(400, `«${ajeno.name}» no es producción de ${area === 'herreria' ? 'Herrería' : 'Manufactura'}: desde aquí solo se reemplazan planos de esa área.`, 'REEMPLAZA');
        }

        // Los nombres de los que se van a ANTERIORES quedan libres; los demás no se pisan
        const idsReemplazados = new Set(reemplazados.map((h) => h.id));
        const ocupados = new Set(hijos.filter((h) => !idsReemplazados.has(h.id)).map((h) => h.name));

        // 1. Primero se sube lo nuevo: si Drive falla a medias, la obra nunca se queda sin su plano
        // 2-ene-2027 · Anotar solo las respuestas de creación de esta petición.
        const entradas = [];
        const subidos = [];
        const fallidos = [];
        for (const f of archivos) {
            const nombre = nombreLibre(nombreEnDrive(area, f.originalname), ocupados);
            try {
                const creado = await crearPDF(drive, carpetaId, f.buffer, nombre, { area, quien });
                ocupados.add(creado.name || nombre);
                subidos.push({ id: creado.id, nombre: creado.name || nombre, link: creado.webViewLink || null, original: f.originalname });
                if (driveNoEntra()) entradas.push({
                    id: creado.id, nombre: creado.name || nombre, link: creado.webViewLink || null,
                    linkDescarga: creado.webContentLink, tamaño: creado.size, creado: creado.createdTime
                });
            } catch (error) {
                fallidos.push({ nombre: f.originalname, motivo: motivoLegible(error) });
            }
        }
        if (!subidos.length) {
            throw new ErrorSubida(502, `No se pudo guardar en Drive: ${fallidos[0]?.motivo || 'error desconocido'}`, 'DRIVE');
        }

        // 2. Lo que reemplaza pasa a ANTERIORES (solo si sí se subió algo)
        const movidos = [];
        const sinMover = [];
        if (reemplazados.length) {
            let anterioresId = null;
            try {
                anterioresId = await carpetaAnteriores(drive, carpetaId, hijos);
            } catch (error) {
                for (const h of reemplazados) sinMover.push({ id: h.id, nombre: h.name, motivo: motivoLegible(error) });
            }
            if (anterioresId) {
                for (const h of reemplazados) {
                    try {
                        await moverAAnteriores(drive, h.id, carpetaId, anterioresId);
                        movidos.push({ id: h.id, nombre: h.name });
                    } catch (error) {
                        sinMover.push({ id: h.id, nombre: h.name, motivo: motivoLegible(error) });
                    }
                }
            }
        }

        // 3. La ventana de la obra guarda 5 minutos lo que leyó de Drive: se olvida para que enseñe lo nuevo
        try { olvidarCache(); } catch { /* solo es la caché */ }

        // 4. La sincronización de esa obra y el aviso al grupo, en este momento
        // 2-ene-2027 · El aviso sale de los PDF que se acaban de guardar, sin importar otros de Drive.
        const sinc = driveNoEntra()
            ? await sincronizarAvisar(proyecto, { sincronizar: p => registrarSubida(p, area, entradas, movidos) })
            : await sincronizarAvisar(proyecto);

        const notas = [];
        if (!sinc.sincronizado) {
            if (driveNoEntra()) notas.push('El PDF quedó en Drive, pero no se pudo anotar en la obra. Avisa a administración.');
            else notas.push('Quedó en la carpeta, pero el taller todavía no lo lee: lo verá en la siguiente revisión de Drive (cada 10 minutos) y entonces sale el aviso.');
        } else if (sinc.resultado && !sinc.resultado.nuevos) {
            // MTO o GTIA sin extensivo y MTO PREMIUM: la regla de siempre no los pasa por producción
            notas.push('Esta obra no pasa por producción (mantenimiento o garantía sin extensivo): el PDF quedó en su carpeta, pero no entra a las TV ni se avisa al grupo.');
        } else if (!sinc.avisado) {
            // Si no salió porque otra revisión de Drive (p. ej. «Actualizar carpeta») ya los había visto, el aviso salió
            // desde ahí: no se dice que falló
            notas.push(yaEnLasListas(proyecto, subidos)
                && !(sinc.resultado?.nuevos?.manufactura?.length || sinc.resultado?.nuevos?.herreria?.length)
                ? 'Otra revisión de Drive lo vio primero: el aviso al grupo de Producción salió desde ahí.'
                : 'No salió el aviso al grupo de Producción.');
        }
        if (sinc.sincronizado && proyecto.drive_folder_id && proyecto.drive_folder_id !== carpetaId) {
            notas.push('Ojo: después de revisar Drive, la obra quedó ligada a otra carpeta. Revisa el nombre de la carpeta.');
        }
        if (sinMover.length) notas.push('No se pudo mover el anterior a ANTERIORES: sigue en la carpeta y el taller verá los dos.');
        if (fallidos.length) notas.push(`No se subieron ${fallidos.length === 1 ? '1 archivo' : `${fallidos.length} archivos`}.`);

        return {
            carpetaId, subidos, fallidos, movidos, sinMover,
            sincronizado: sinc.sincronizado, avisado: sinc.avisado, notas
        };
    } finally {
        enCurso.delete(proyecto.id);
    }
};

/**
 * N.º 38 (junta del 5-dic-2026) · La misma subida para una obra de 2027 con TALLER_PRODUCCION_B2: los PDF van a la carpeta
 * de la obra en B2 (services/produccionB2.service.js) con el mismo nombre que tendrían en Drive («HERRERÍA - X.pdf»), sin
 * pisar uno que ya esté. «Reemplaza a…» copia el anterior a ANTERIORES y luego lo quita de la carpeta (B2 no tiene
 * «mover»; nada se pierde: la copia queda en ANTERIORES). Si el nuevo se llama igual que el que reemplaza, primero se
 * copia el anterior y luego el nuevo se escribe en su lugar (en B2 un nombre es un solo archivo). La obra nunca se queda
 * sin plano: si el nuevo no llega, el anterior sigue donde estaba. Después, la revisión de la obra y el aviso al grupo,
 * como en Drive. Misma respuesta que la de Drive, con `almacen: 'b2'` y sin carpetaId. La llama subirProduccion (con su candado).
 * Lanza ErrorSubida: 503 si faltan las variables de B2, 502 si B2 no responde o no se guardó nada, 400 si «reemplaza a…»
 * no es un PDF de esa área en la carpeta (o es uno de la carpeta de Drive que Operación le ligó: ese no se mueve desde aquí).
 * El id de B2 lleva la versión del PDF: lo subido sale con el id que ya tiene en la carpeta (se vuelve a leer).
 */
export const subirAB2 = async ({ proyecto, area, archivos, reemplaza = [], quien = null }, {
    env = process.env, cliente = null, sincronizarAvisar = sincronizarYAvisar, olvidarCache = limpiarCache,
    leerHistorico = async id => hijosDeCarpeta(await authenticate(), id)
} = {}) => {
    const cfg = configB2(env);
    if (!cfg.completa) {
        throw new ErrorSubida(503, 'El lugar para los PDF de 2027 (B2) todavía no está configurado. Avísale a quien administra el sistema.', 'SIN_B2');
    }
    const c = cliente || crearClienteB2(cfg);
    let obra;
    try {
        obra = await listarObraB2(proyecto, { cfg, cliente: c, conHistorico: taller2027SinDrive(env) });
    } catch (error) {
        throw new ErrorSubida(502, `No se pudo abrir la carpeta de la obra en B2: ${error.message}`, 'B2');
    }
    const { carpeta, sueltos, anteriores } = obra;

    // «Reemplaza a…» solo señala PDF sueltos de ESTA carpeta y solo producción del área elegida (como en Drive). Uno de la
    // carpeta de Drive que Operación le ligó a la obra no se mueve desde aquí: se dice por qué (no «abre la carpeta otra vez»)
    const deDrive = reemplaza.filter(id => !leerIdB2(id));
    // 2-ene-2027 · Para reemplazar un plano de la base basta su liga, aunque ya no haya carpeta.
    const admiteHistorico = taller2027SinDrive(env) && !esObraDe2027(proyecto) && (driveNoEntra(env) || proyecto.drive_folder_id);
    if (deDrive.length && !admiteHistorico) {
        throw new ErrorSubida(400, 'Ese plano está en la carpeta de Drive de la obra: desde aquí solo se reemplazan los PDF de 2027 guardados en el sistema. Súbelo sin «Reemplaza a…» o quítalo de Drive.', 'REEMPLAZA_DRIVE');
    }
    // 10-dic-2026 · Drive solo se lee. Si está caído, el PDF nuevo aún se puede guardar.
    let historicos = [];
    let sinLecturaHistorica = false;
    if (deDrive.length) {
        // 2-ene-2027 · Con la revisión apagada solo se puede elegir un plano guardado de esta área.
        const hijos = driveNoEntra(env)
            ? (proyecto[`archivos_${area}`] || []).map(a => ({ id: a.id, name: a.nombre, mimeType: 'application/pdf' }))
            : await leerHistorico(proyecto.drive_folder_id).catch(() => {
                console.warn('⚠️ [Subir producción] No se pudo leer la carpeta histórica de Drive para el reemplazo.');
                sinLecturaHistorica = true;
                return [];
            });
        if (!sinLecturaHistorica) {
            historicos = deDrive.map(id => hijos.find(h => h.id === id || h.shortcutDetails?.targetId === id));
            if (historicos.some(h => !h || obra.reemplazosDrive.has(h.id)
                || !(h.shortcutDetails?.targetMimeType === 'application/pdf' || h.mimeType === 'application/pdf')
                || clasificarNombrePDF(h.name) !== area)) {
                throw new ErrorSubida(400, 'El archivo a reemplazar debe ser un plano vigente de esta área y de esta obra.', 'REEMPLAZA');
            }
            historicos = [...new Set(historicos)];
        }
    }
    const elegidos = reemplaza.filter(leerIdB2).map((id) => sueltos.find((o) => idDeObjeto(proyecto.id, o) === id));
    if (elegidos.some((o) => !o)) {
        throw new ErrorSubida(400, 'El archivo a reemplazar ya no está en la carpeta de la obra. Abre la carpeta otra vez.', 'REEMPLAZA');
    }
    const reemplazados = elegidos.filter((o, i) => elegidos.indexOf(o) === i);
    const ajeno = reemplazados.find((o) => clasificarNombrePDF(o.nombre) !== area);
    if (ajeno) {
        throw new ErrorSubida(400, `«${ajeno.nombre}» no es producción de ${area === 'herreria' ? 'Herrería' : 'Manufactura'}: desde aquí solo se reemplazan planos de esa área.`, 'REEMPLAZA');
    }

    const quitados = new Set(reemplazados.map((o) => o.relativo));
    const ocupados = new Set(sueltos.filter((o) => !quitados.has(o.relativo)).map((o) => o.nombre));
    const enAnteriores = new Set(anteriores.map((o) => o.nombre));
    const movidos = [];
    const sinMover = [];
    const yaVisto = new Set(); // los reemplazados que ya se atendieron (movidos, sin mover o que se quedan)
    const copiaAAnteriores = async (o) => {
        const destino = nombreLibre(o.nombre, enAnteriores);
        await c.copiar(o.clave, `${carpeta}${ANTERIORES_B2}/${destino}`);
        enAnteriores.add(destino);
        return `${carpeta}${ANTERIORES_B2}/${destino}`;
    };

    // Los nombres, como en Drive: el del que se reemplaza queda libre y lo demás no se pisa
    const plan = archivos.map((f) => {
        const nombre = nombreLibre(nombreEnDrive(area, f.originalname), ocupados);
        ocupados.add(nombre);
        return { f, nombre, pisa: null, copia: null };
    });

    // 1. En B2 un nombre es UN lugar: si el nuevo se llama igual que el que reemplaza, primero la copia del anterior a
    //    ANTERIORES y luego el nuevo se escribe encima (así la obra nunca se queda sin plano). Si la copia no se puede, el
    //    nuevo va con otro nombre y el anterior se queda.
    for (const paso of plan) {
        const o = reemplazados.find((r) => r.nombre === paso.nombre);
        if (!o) continue;
        try {
            paso.copia = await copiaAAnteriores(o);
            paso.pisa = o;
        } catch (error) {
            sinMover.push({ id: idDeObjeto(proyecto.id, o), nombre: o.nombre, motivo: error.message });
            yaVisto.add(o.relativo);
            ocupados.add(o.nombre);
            paso.nombre = nombreLibre(paso.nombre, ocupados);
            ocupados.add(paso.nombre);
        }
    }

    // 2. Lo nuevo
    const subidos = [];
    const fallidos = [];
    const copiasSobrantes = [];
    for (const paso of plan) {
        try {
            await c.subir(`${carpeta}${paso.nombre}`, paso.f.buffer, { tipo: 'application/pdf', meta: { origen: 'taller-subir-produccion', area, quien } });
            subidos.push({ id: null, nombre: paso.nombre, link: null, original: paso.f.originalname });
            if (paso.pisa) movidos.push({ id: idDeObjeto(proyecto.id, paso.pisa), nombre: paso.pisa.nombre });
        } catch (error) {
            fallidos.push({ nombre: paso.f.originalname, motivo: error.message });
            // No llegó el nuevo: el anterior sigue en su lugar y su copia en ANTERIORES sobra
            if (paso.copia) copiasSobrantes.push(paso.copia);
        }
        if (paso.pisa) yaVisto.add(paso.pisa.relativo);
    }
    for (const clave of copiasSobrantes) await c.borrar(clave).catch(() => {});
    if (!subidos.length) {
        throw new ErrorSubida(502, `No se pudo guardar en B2: ${fallidos[0]?.motivo || 'error desconocido'}`, 'B2');
    }

    // 10-dic-2026 · Solo se marca el histórico cuando se guardó todo el lote nuevo.
    if (sinLecturaHistorica) {
        for (const id of deDrive) sinMover.push({ id, nombre: 'Plano histórico', motivo: 'No se pudo confirmar el plano histórico.' });
    }
    for (const h of historicos) {
        const id = h.shortcutDetails?.targetId || h.id;
        if (fallidos.length) {
            sinMover.push({ id, nombre: h.name, motivo: 'Quedaron archivos nuevos sin guardar.' });
            continue;
        }
        try {
            const marca = id === h.id ? id : `${h.id}~${id}`;
            await c.subir(`${carpeta}${CARPETA_REEMPLAZOS_DRIVE}/${marca}`, Buffer.from('reemplazado'));
            movidos.push({ id, nombre: h.name });
        } catch {
            sinMover.push({ id, nombre: h.name, motivo: 'No se pudo registrar el reemplazo en B2.' });
        }
    }

    // 3. Los demás que reemplaza (con otro nombre que lo nuevo): copia a ANTERIORES y, ya copiado, se quita de la carpeta
    for (const o of reemplazados) {
        if (yaVisto.has(o.relativo)) continue;
        const id = idDeObjeto(proyecto.id, o);
        try {
            await copiaAAnteriores(o);
        } catch (error) {
            sinMover.push({ id, nombre: o.nombre, motivo: error.message });
            continue;
        }
        try {
            await c.borrar(o.clave);
            movidos.push({ id, nombre: o.nombre });
        } catch (error) {
            sinMover.push({ id, nombre: o.nombre, motivo: `ya hay copia en ANTERIORES, pero no se pudo quitar de la carpeta (${error.message})` });
        }
    }

    // 4. El id de lo subido (lleva su versión: se lee de la carpeta ya escrita; si no se puede, va sin id)
    // 2-ene-2027 · Guardar la versión real de B2 sin reconstruir la lista con el resto de la carpeta.
    const entradas = [];
    try {
        const { sueltos: ahora } = await listarObraB2(proyecto, { cfg, cliente: c });
        for (const s of subidos) {
            const o = ahora.find((x) => x.relativo === s.nombre);
            if (o) {
                s.id = idDeObjeto(proyecto.id, o);
                if (driveNoEntra(env)) entradas.push(entradaB2(proyecto, o));
            }
        }
    } catch { /* la revisión lo verá igual */ }

    // 5. La ventana de la obra guarda 5 minutos lo que leyó de Drive: se olvida (por si la obra también tiene carpeta ahí)
    try { olvidarCache(); } catch { /* solo es la caché */ }

    // 6. La revisión de esa obra (ya lee B2) y el aviso al grupo, en este momento
    // 2-ene-2027 · Si falta una versión, no apartar los anteriores ni anunciar un registro incompleto.
    const sinc = driveNoEntra(env)
        ? await sincronizarAvisar(proyecto, { sincronizar: async p => entradas.length === subidos.length
            ? registrarSubida(p, area, entradas, movidos) : { success: false } })
        : await sincronizarAvisar(proyecto);

    const notas = [];
    if (!sinc.sincronizado) {
        if (driveNoEntra(env)) notas.push('El PDF quedó en B2, pero no se pudo anotar en la obra. Avisa a administración.');
        else notas.push('Quedó guardado, pero el taller todavía no lo lee: lo verá en la siguiente revisión (cada 10 minutos) y entonces sale el aviso.');
    } else if (sinc.resultado && !sinc.resultado.nuevos) {
        notas.push('Esta obra no pasa por producción (mantenimiento o garantía sin extensivo): el PDF quedó guardado, pero no entra a las TV ni se avisa al grupo.');
    } else if (!sinc.avisado) {
        notas.push(yaEnLasListas(proyecto, subidos)
            && !(sinc.resultado?.nuevos?.manufactura?.length || sinc.resultado?.nuevos?.herreria?.length)
            ? 'Otra revisión lo vio primero: el aviso al grupo de Producción salió desde ahí.'
            : 'No salió el aviso al grupo de Producción.');
    }
    if (sinMover.length) notas.push('No se pudo pasar el anterior a ANTERIORES: sigue en la carpeta y el taller verá los dos.');
    if (fallidos.length) notas.push(`No se subieron ${fallidos.length === 1 ? '1 archivo' : `${fallidos.length} archivos`}.`);

    return {
        carpetaId: null, almacen: 'b2', subidos, fallidos, movidos, sinMover,
        sincronizado: sinc.sincronizado, avisado: sinc.avisado, notas
    };
};

export default {
    subirProduccionEncendida,
    subirProduccionArriba,
    validarSubida,
    subirProduccion,
    nombreEnDrive,
    problemaDeNombre,
    ROLES_SUBEN,
    MAX_MB,
    MAX_ARCHIVOS
};
