/**
 * «Subir producción» desde la ventana de la obra del tablero (3-dic-2026). Se monta dentro de /api/produccion
 * (produccion.routes.js), ANTES de que esas rutas pidan sesión: así, apagada, responde 404 a todos sin pedir nada.
 *
 *   GET  /api/produccion/subir-produccion/estado   { activo: true, puedeSubir, maxMB, maxArchivos, areas[, arriba] }
 *        La pantalla pregunta una vez si el botón existe. Apagada: 404. `arriba: true` solo con
 *        TALLER_SUBIR_PRODUCCION_ARRIBA (n.º 38, 5-dic): el botón de arriba del tablero con la lista de obras; apagada, la
 *        respuesta es exactamente la de antes (sin la llave).
 *   POST /api/produccion/:id/subir-produccion      multipart: area (manufactura | herreria), archivos (1 a 10 PDF de
 *        hasta 25 MB) y, opcional, reemplaza (id de Drive de un PDF de la carpeta de la obra; se puede repetir).
 *        Suben administración y diseño; los demás, 403. Apagada: 404. Detalle en services/subirProduccion.service.js.
 *
 * Errores { success: false, message } en español.
 */
import express from 'express';
import multer from 'multer';
import { verificarToken } from '../middleware/auth.middleware.js';
import { ProduccionProyecto } from '../models/index.js';
import {
    subirProduccionEncendida, subirProduccionArriba, validarSubida, subirProduccion, ErrorSubida, esPDF,
    ROLES_SUBEN, MAX_MB, MAX_BYTES, MAX_ARCHIVOS, AREAS
} from '../services/subirProduccion.service.js';
// TAL-07 (11-dic-2026) · Las fotos y su liga dependen del mismo entorno que el resto de la ruta.
import { dibujoTabletaEncendida, ligaAppDibujo } from '../utils/dibujoTableta.js';

const NO_EXISTE = { success: false, message: 'No existe' };

// TAL-07 (11-dic-2026) · El tipo y la extensión dejan entrar la foto para revisar después su contenido.
const EXTENSION_IMAGEN = /\.(jpe?g|png)$/i;
const pareceImagen = (archivo) => ['image/jpeg', 'image/png'].includes(archivo.mimetype)
    || EXTENSION_IMAGEN.test(archivo.originalname);

// TAL-07 (11-dic-2026) · Cada router recibe archivos en memoria con su propia configuración.
const prepararRecepcion = (env) => {
    const recibir = multer({
        storage: multer.memoryStorage(),
        // utf8: sin esto, «Herrería.pdf» llega como «HerrerÃ­a.pdf»
        defParamCharset: 'utf8',
        limits: { fileSize: MAX_BYTES, files: MAX_ARCHIVOS, fields: 30 },
        fileFilter: (req, file, cb) => {
            const parecePDF = file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '');
            if (parecePDF || (dibujoTabletaEncendida(env) && pareceImagen(file))) return cb(null, true);
            const error = new Error(`«${file.originalname}» no es un PDF.`);
            error.code = 'NO_ES_PDF';
            return cb(error);
        }
    }).array('archivos', MAX_ARCHIVOS);

    /** multer con sus errores en palabras (413 si pesa de más, 400 lo demás). */
    return (req, res, next) => recibir(req, res, (error) => {
        if (!error) return next();
        if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ success: false, message: `Cada PDF puede pesar hasta ${MAX_MB} MB.` });
        if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
            return res.status(400).json({ success: false, message: `Hasta ${MAX_ARCHIVOS} PDF por vez, en el campo «archivos».` });
        }
        if (error.code === 'NO_ES_PDF') return res.status(400).json({ success: false, message: error.message });
        return res.status(400).json({ success: false, message: 'No se pudieron recibir los archivos.' });
    });
};

// TAL-07 (11-dic-2026) · La foto queda centrada en una hoja carta, con espacio para que se vea completa.
const pdfDeImagen = (PDFDocument, imagen, info) => new Promise((resolve, reject) => {
    const margen = 24;
    const doc = new PDFDocument({ size: 'LETTER', layout: info.width > info.height ? 'landscape' : 'portrait', margin: margen });
    const trozos = [];
    doc.on('data', (trozo) => trozos.push(trozo));
    doc.on('end', () => resolve(Buffer.concat(trozos)));
    doc.on('error', reject);
    doc.image(imagen, margen, margen, {
        fit: [doc.page.width - 2 * margen, doc.page.height - 2 * margen], align: 'center', valign: 'center'
    });
    doc.end();
});

// TAL-07 (11-dic-2026) · Se revisa la firma y se convierte de una en una para limitar la memoria.
const FIRMA_JPG = Buffer.from([0xff, 0xd8, 0xff]);
const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
export const convertirImagenes = async (archivos = []) => {
    const convertidos = [];
    for (const archivo of archivos) {
        const { originalname, buffer } = archivo;
        const esJPG = buffer.subarray(0, FIRMA_JPG.length).equals(FIRMA_JPG);
        const esPNG = buffer.subarray(0, FIRMA_PNG.length).equals(FIRMA_PNG);
        const errorImagen = () => new ErrorSubida(400, `«${originalname}» no es una imagen ni un PDF`);
        const nombrePDF = originalname.replace(/\.(pdf|jpe?g|png)$/i, '') + '.pdf';
        if (!esJPG && !esPNG) {
            if (!pareceImagen(archivo)) convertidos.push(archivo);
            else if (esPDF(buffer)) convertidos.push({ ...archivo, originalname: nombrePDF });
            else throw errorImagen();
            continue;
        }

        // TAL-07 (11-dic-2026) · Se cargan los conversores al recibir una foto, sin depender de ellos para los PDF.
        const errorConversion = () => new ErrorSubida(500, 'No se pudo convertir la foto a PDF');
        const [{ default: sharp }, { default: PDFDocument }] = await Promise.all([import('sharp'), import('pdfkit')])
            .catch(() => { throw errorConversion(); });
        // TAL-07 (11-dic-2026) · Se conserva el formato de la foto para evitar que un JPG crezca al guardarlo.
        const foto = sharp(buffer).rotate().resize(4000, 4000, { fit: 'inside', withoutEnlargement: true });
        const { data, info } = await (esJPG ? foto.jpeg({ quality: 90 }) : foto.png()).toBuffer({ resolveWithObject: true })
            .catch(() => { throw errorImagen(); });
        const pdf = await pdfDeImagen(PDFDocument, data, info).catch(() => { throw errorConversion(); });
        convertidos.push({ originalname: nombrePDF, buffer: pdf, size: pdf.length });
    }
    return convertidos;
};

export const crearRutasSubirProduccion = ({
    verificarSesion = verificarToken,
    buscarProyecto = (id) => ProduccionProyecto.findByPk(id),
    subir = subirProduccion,
    env = process.env
} = {}) => {
    const router = express.Router();
    // TAL-07 (11-dic-2026) · El filtro usa la bandera de esta instancia de las rutas.
    const recibirArchivos = prepararRecepcion(env);

    // Apagada: 404 para todos, antes de pedir sesión o de leer el cuerpo
    const encendida = (req, res, next) => (subirProduccionEncendida(env) ? next() : res.status(404).json(NO_EXISTE));
    const soloQuienSube = (req, res, next) => (ROLES_SUBEN.includes(req.usuario?.rol)
        ? next()
        : res.status(403).json({ success: false, message: 'Solo administración y diseño suben producción.' }));

    router.get('/subir-produccion/estado', encendida, verificarSesion, (req, res) => {
        const data = { activo: true, puedeSubir: ROLES_SUBEN.includes(req.usuario?.rol), maxMB: MAX_MB, maxArchivos: MAX_ARCHIVOS, areas: AREAS };
        if (subirProduccionArriba(env)) data.arriba = true;
        // TAL-07 (11-dic-2026) · La pantalla ofrece fotos y muestra el acceso a dibujo si hay una liga válida.
        if (dibujoTabletaEncendida(env)) {
            data.imagenes = true;
            const liga = ligaAppDibujo(env);
            if (liga) data.dibujoApp = liga;
        }
        res.json({ success: true, data });
    });

    router.post('/:id/subir-produccion', encendida, verificarSesion, soloQuienSube, recibirArchivos, async (req, res) => {
        try {
            const id = Number.parseInt(req.params.id, 10);
            if (!Number.isInteger(id) || id <= 0 || String(id) !== String(req.params.id)) {
                return res.status(404).json({ success: false, message: 'Proyecto no encontrado' });
            }
            const proyecto = await buscarProyecto(id);
            if (!proyecto || proyecto.activo === false) {
                return res.status(404).json({ success: false, message: 'Proyecto no encontrado' });
            }

            // TAL-07 (11-dic-2026) · La subida recibe PDF aunque el archivo original haya sido una foto.
            const recibidos = dibujoTabletaEncendida(env) ? await convertirImagenes(req.files) : req.files;
            const { area, archivos, reemplaza } = validarSubida({
                area: req.body?.area, archivos: recibidos, reemplaza: req.body?.reemplaza
            });
            const resultado = await subir({ proyecto, area, archivos, reemplaza, quien: req.usuario?.nombre || null });

            console.log(`📐 Subir producción: ${resultado.subidos.length} PDF de ${area} a «${proyecto.nombre}» por ${req.usuario?.nombre || req.usuario?.id}`
                + `${resultado.movidos.length ? ` (${resultado.movidos.length} a ANTERIORES)` : ''}${resultado.avisado ? ' · avisado al grupo' : ''}`);
            return res.status(201).json({ success: true, data: { proyecto: { id: proyecto.id, nombre: proyecto.nombre }, area, ...resultado } });
        } catch (error) {
            if (error instanceof ErrorSubida) {
                return res.status(error.status).json({ success: false, message: error.message, codigo: error.codigo || undefined });
            }
            console.error('❌ Subir producción:', error);
            return res.status(500).json({ success: false, message: 'No se pudo subir la producción' });
        }
    });

    return router;
};

export default crearRutasSubirProduccion;
