// 12-dic-2026 · Consultar y guardar documentos con el permiso de edición de camionetas.
import { Router } from 'express';
import multer from 'multer';
import { pipeline } from 'node:stream/promises';
import { verificarToken, verificarRol } from '../middleware/auth.middleware.js';
import { documentosCamionetasActivos, MAX_BYTES_DOCUMENTO, MAX_MB_DOCUMENTO, ROLES_EDITAN_DOCUMENTOS, soloCargaCamionetas } from '../config/documentosCamionetas.js';
import { ErrorB2 } from '../services/produccionB2.service.js';
import {
    abrirDocumentoCamioneta, almacenDocumentosConfigurado, AVISO_ALMACEN_DOCUMENTOS, cambiarVisibilidadDocumento,
    comprobarCamioneta, ErrorDocumentoCamioneta, idDocumentoValido, listarDocumentosCamioneta, subirDocumentoCamioneta
} from '../services/documentosCamionetas.service.js';

const router = Router({ mergeParams: true });
// 12-dic-2026 · El enrutador recibe el id del padre, el usuario de sesión y el archivo de Multer.
/** @typedef {import('express').Request<{camionetaId: string, documentoId?: string}> & {
 *   usuario: {id: number, rol: string},
 *   file?: {buffer: Buffer, originalname: string}
 * }} PeticionDocumentos
 */
const editar = /** @type {import('express').RequestHandler} */ (verificarRol(...ROLES_EDITAN_DOCUMENTOS));
const recibirArchivo = multer({
    storage: multer.memoryStorage(),
    // 12-dic-2026 · Guardar el nombre original con sus acentos.
    defParamCharset: 'utf8',
    limits: { fileSize: MAX_BYTES_DOCUMENTO + 1, files: 1, fields: 6, fieldSize: 8192 }
}).single('archivo');

// 12-dic-2026 · Apagada, ni la ficha ni sus operaciones piden sesión o consultan datos.
router.use((req, res, next) => documentosCamionetasActivos() ? next() : res.sendStatus(404), verificarToken);
router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (!idDocumentoValido(req.params.camionetaId)) throw new ErrorDocumentoCamioneta(400, 'Camioneta inválida.');
    next();
});
router.param('documentoId', (req, res, next, id) => {
    if (!idDocumentoValido(id)) throw new ErrorDocumentoCamioneta(400, 'Documento inválido.');
    next();
});

// 12-dic-2026 · Reservar la lista de documentos, incluidos los ocultos, a quienes editan camionetas.
router.get('/', editar, async (/** @type {PeticionDocumentos} */ req, res) => {
    const { camionetaId } = req.params;
    await comprobarCamioneta(camionetaId);
    const documentos = await listarDocumentosCamioneta(camionetaId, ROLES_EDITAN_DOCUMENTOS.includes(req.usuario.rol));
    res.json({ success: true, data: { documentos, almacenConfigurado: almacenDocumentosConfigurado() } });
});

// 12-dic-2026 · Antes de recibir el archivo, comprobar permiso, almacén y camioneta.
const permitirCarga = (req, res, next) =>
    soloCargaCamionetas(req.usuario) ? next() : editar(req, res, next);
router.post('/', permitirCarga, async (/** @type {PeticionDocumentos} */ req, res, next) => {
    if (!almacenDocumentosConfigurado()) throw new ErrorDocumentoCamioneta(503, AVISO_ALMACEN_DOCUMENTOS);
    await comprobarCamioneta(req.params.camionetaId);
    next();
}, recibirArchivo, async (/** @type {PeticionDocumentos} */ req, res) => {
    const data = await subirDocumentoCamioneta(req.params.camionetaId, req.usuario.id, req.body ?? {}, req.file, { soloCarga: soloCargaCamionetas(req.usuario) });
    res.status(201).json({ success: true, data });
});

// 12-dic-2026 · Entregar el archivo con su tipo real y el mismo permiso que la lista.
router.get('/:documentoId/archivo', editar, async (/** @type {PeticionDocumentos} */ req, res) => {
    const { camionetaId, documentoId } = req.params;
    const { stream, nombre, tipo } = await abrirDocumentoCamioneta(camionetaId, documentoId);
    res.attachment(nombre);
    res.set({ 'Content-Type': tipo, 'X-Content-Type-Options': 'nosniff' });
    await pipeline(stream, res);
});

// 12-dic-2026 · Ocultar y recuperar el registro sin destruir su archivo.
router.patch('/:documentoId', editar, async (/** @type {PeticionDocumentos} */ req, res) => {
    if (typeof req.body?.oculto !== 'boolean') throw new ErrorDocumentoCamioneta(400, 'Indica si quieres quitar o recuperar el documento.');
    const { camionetaId, documentoId } = req.params;
    const data = await cambiarVisibilidadDocumento(camionetaId, documentoId, req.usuario.id, req.body.oculto);
    res.json({ success: true, data });
});

// 12-dic-2026 · Mostrar avisos breves y mantener los detalles de archivos fuera de los errores.
router.use((error, req, res, next) => {
    if (res.headersSent || res.destroyed) return next(error);
    if (error instanceof ErrorDocumentoCamioneta) return res.status(error.status).json({ success: false, message: error.message });
    if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ success: false, message: `El archivo puede pesar hasta ${MAX_MB_DOCUMENTO} MB.` });
        return res.status(400).json({ success: false, message: 'Envía un archivo por documento y revisa los datos.' });
    }
    if (error instanceof ErrorB2) return res.status(502).json({ success: false, message: 'El almacén del Taller no respondió. Intenta de nuevo.' });
    console.error('Falló una operación de documentos de camionetas.');
    return res.status(500).json({ success: false, message: 'No se pudo completar la operación de documentos.' });
});

export default router;
