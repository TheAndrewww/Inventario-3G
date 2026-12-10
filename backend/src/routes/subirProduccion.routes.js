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
    subirProduccionEncendida, subirProduccionArriba, validarSubida, subirProduccion, ErrorSubida,
    ROLES_SUBEN, MAX_MB, MAX_BYTES, MAX_ARCHIVOS, AREAS
} from '../services/subirProduccion.service.js';

const NO_EXISTE = { success: false, message: 'No existe' };

/** Los PDF se quedan en memoria (no se guardan en el disco del servidor) y van directo a Drive. */
const recibirPDF = multer({
    storage: multer.memoryStorage(),
    // utf8: sin esto, «Herrería.pdf» llega como «HerrerÃ­a.pdf»
    defParamCharset: 'utf8',
    limits: { fileSize: MAX_BYTES, files: MAX_ARCHIVOS, fields: 30 },
    fileFilter: (req, file, cb) => {
        const parecePDF = file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '');
        if (parecePDF) return cb(null, true);
        const error = new Error(`«${file.originalname}» no es un PDF.`);
        error.code = 'NO_ES_PDF';
        return cb(error);
    }
}).array('archivos', MAX_ARCHIVOS);

/** multer con sus errores en palabras (413 si pesa de más, 400 lo demás). */
const recibirArchivos = (req, res, next) => recibirPDF(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ success: false, message: `Cada PDF puede pesar hasta ${MAX_MB} MB.` });
    if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({ success: false, message: `Hasta ${MAX_ARCHIVOS} PDF por vez, en el campo «archivos».` });
    }
    if (error.code === 'NO_ES_PDF') return res.status(400).json({ success: false, message: error.message });
    return res.status(400).json({ success: false, message: 'No se pudieron recibir los archivos.' });
});

export const crearRutasSubirProduccion = ({
    verificarSesion = verificarToken,
    buscarProyecto = (id) => ProduccionProyecto.findByPk(id),
    subir = subirProduccion,
    env = process.env
} = {}) => {
    const router = express.Router();

    // Apagada: 404 para todos, antes de pedir sesión o de leer el cuerpo
    const encendida = (req, res, next) => (subirProduccionEncendida(env) ? next() : res.status(404).json(NO_EXISTE));
    const soloQuienSube = (req, res, next) => (ROLES_SUBEN.includes(req.usuario?.rol)
        ? next()
        : res.status(403).json({ success: false, message: 'Solo administración y diseño suben producción.' }));

    router.get('/subir-produccion/estado', encendida, verificarSesion, (req, res) => {
        const data = { activo: true, puedeSubir: ROLES_SUBEN.includes(req.usuario?.rol), maxMB: MAX_MB, maxArchivos: MAX_ARCHIVOS, areas: AREAS };
        if (subirProduccionArriba(env)) data.arriba = true;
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

            const { area, archivos, reemplaza } = validarSubida({
                area: req.body?.area, archivos: req.files, reemplaza: req.body?.reemplaza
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
