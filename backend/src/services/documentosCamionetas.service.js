// 12-dic-2026 · Reusar el almacén, el límite de Producción y las fechas del Taller.
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import sharp from 'sharp';
import { sequelize } from '../config/database.js';
import { MAX_BYTES_DOCUMENTO, MAX_MB_DOCUMENTO, ROLES_EDITAN_DOCUMENTOS } from '../config/documentosCamionetas.js';
import { fechaValida, hoyMexicoDe } from '../utils/aniosTaller.js';
import { configB2, crearClienteB2 } from './produccionB2.service.js';

const TIPOS = new Set(['circulacion', 'poliza', 'verificacion', 'licencia', 'servicio', 'otro']);
const IMAGENES = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };
export const AVISO_ALMACEN_DOCUMENTOS = 'El almacén de archivos del Taller no está configurado. Por ahora no se pueden subir ni abrir documentos.';

export class ErrorDocumentoCamioneta extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

// 12-dic-2026 · Revisar el contenido y guardar el nombre original solo como etiqueta.
export const validarArchivoDocumento = async (archivo) => {
    if (!archivo?.buffer?.length) throw new ErrorDocumentoCamioneta(400, 'Elige un archivo.');
    const { buffer, originalname } = archivo;
    if (buffer.length > MAX_BYTES_DOCUMENTO) throw new ErrorDocumentoCamioneta(413, `El archivo puede pesar hasta ${MAX_MB_DOCUMENTO} MB.`);

    const base = originalname.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\.[^.]*$/, '').trim().slice(0, 240) || 'Documento';
    const esPdf = /^%PDF-[12]\.[0-9](?:\r\n?|\n)/.test(buffer.toString('latin1', 0, 16))
        && /%%EOF[\s\0]*$/.test(buffer.subarray(-1024).toString('latin1'));
    if (esPdf) return { nombre: `${base}.pdf`, tipo: 'application/pdf' };

    try {
        const imagen = sharp(buffer, { failOn: 'warning' });
        const { format } = await imagen.metadata();
        if (Object.hasOwn(IMAGENES, format)) {
            await imagen.resize(1, 1, { fit: 'inside' }).raw().toBuffer();
            return { nombre: `${base}.${IMAGENES[format]}`, tipo: `image/${format}` };
        }
    } catch {
        // 12-dic-2026 · Un formato que no se puede leer recibe el mismo aviso que un archivo inválido.
    }
    throw new ErrorDocumentoCamioneta(415, 'Elige un PDF o una imagen JPG, PNG, WebP o GIF que se pueda leer.');
};

// 12-dic-2026 · Guardar fechas válidas y pedir el chofer solo en las licencias.
export const validarDatosDocumento = (datos) => {
    const texto = (valor) => typeof valor === 'string' ? valor.trim() : '';
    const tipo = texto(datos.tipo);
    const fecha = fechaValida(texto(datos.fecha_documento));
    const vencimientoTexto = texto(datos.fecha_vencimiento);
    const vencimiento = fechaValida(vencimientoTexto);
    const chofer = tipo === 'licencia' ? texto(datos.chofer) : null;
    const notas = texto(datos.notas) || null;
    const reemplazo = texto(datos.reemplaza_id);
    if (!TIPOS.has(tipo) || !fecha) {
        throw new ErrorDocumentoCamioneta(400, 'Elige un tipo y una fecha de documento válida.');
    }
    if (vencimientoTexto && (!vencimiento || vencimiento < fecha)) {
        throw new ErrorDocumentoCamioneta(400, 'Revisa la fecha de vencimiento. Debe ser igual o posterior a la del documento.');
    }
    if (tipo === 'licencia' && (!chofer || chofer.length > 150)) {
        throw new ErrorDocumentoCamioneta(400, 'Escribe el nombre del chofer, hasta 150 caracteres.');
    }
    if (notas?.length > 2000 || (reemplazo && !idDocumentoValido(reemplazo))) {
        throw new ErrorDocumentoCamioneta(400, 'Revisa las notas y el documento que quieres reemplazar.');
    }
    return { tipo, fecha, vencimiento, chofer, notas, reemplazo: reemplazo ? Number(reemplazo) : null };
};

export const idDocumentoValido = (id) => /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2147483647;

// 12-dic-2026 · La última versión visible de cada serie es la que cuenta para los avisos.
export const estadoVencimientoDocumento = (vence, hoy) => {
    if (!vence) return 'sin_vencimiento';
    const dias = (Date.parse(vence) - Date.parse(hoy)) / 86_400_000;
    if (dias < 0) return 'vencido';
    return dias <= 30 ? 'por_vencer' : 'al_dia';
};

export const marcarVersionesDocumentos = (ordenados, hoy = hoyMexicoDe()) => {
    const series = new Set();
    return ordenados.map(({ serie, ...documento }) => {
        const vigente = !documento.oculto && !series.has(serie);
        if (vigente) series.add(serie);
        return {
            ...documento,
            vigente,
            vencimiento: vigente ? estadoVencimientoDocumento(documento.fecha_vencimiento, hoy) : null
        };
    });
};

// 12-dic-2026 · Leer la configuración compartida sin depender del interruptor de planos.
export const almacenDocumentosConfigurado = () => configB2().completa;

const almacenDocumentos = () => {
    const config = configB2();
    if (!config.completa) throw new ErrorDocumentoCamioneta(503, AVISO_ALMACEN_DOCUMENTOS);
    const cliente = crearClienteB2(config, {
        pedir: (url, opciones) => fetch(url, { ...opciones, signal: AbortSignal.timeout(30_000) })
    });
    return { cliente, prefijo: `${config.prefijo}/_documentos.camionetas` };
};

const consultar = (sql, bind, transaction) =>
    sequelize.query(sql, { type: QueryTypes.SELECT, bind, transaction });

// 12-dic-2026 · Entregar avisos juntos, con una consulta y sin claves de archivo.
export const configuracionDocumentosCamionetas = async (camionetas, rol) => {
    const configuracion = {
        activo: true,
        puedeEditar: ROLES_EDITAN_DOCUMENTOS.includes(rol),
        almacenConfigurado: almacenDocumentosConfigurado(),
        maxMB: MAX_MB_DOCUMENTO,
        avisos: {}
    };
    if (!camionetas.length) return configuracion;
    try {
        const documentos = await consultar(`
            SELECT DISTINCT ON (serie) camioneta_id, serie, fecha_vencimiento
            FROM documentos_camionetas
            WHERE camioneta_id = ANY($ids::integer[]) AND NOT oculto
            ORDER BY serie, id DESC
        `, { ids: camionetas.map(({ id }) => id) });

        for (const documento of marcarVersionesDocumentos(documentos)) {
            const { camioneta_id: id, vencimiento } = documento;
            if (vencimiento !== 'vencido' && vencimiento !== 'por_vencer') continue;
            const cuenta = configuracion.avisos[id] ??= { vencido: 0, por_vencer: 0 };
            cuenta[vencimiento]++;
        }
    } catch {
        console.error('No se pudieron consultar los vencimientos de camionetas.');
        configuracion.avisos = null;
    }
    return configuracion;
};

// 12-dic-2026 · La ficha hace las mismas consultas autorizadas que la lista de camionetas.
export const comprobarCamioneta = async (camioneta) => {
    const [fila] = await consultar('SELECT id FROM camionetas WHERE id = $camioneta', { camioneta });
    if (!fila) throw new ErrorDocumentoCamioneta(404, 'Camioneta no encontrada.');
};

export const listarDocumentosCamioneta = async (camioneta, puedeEditar) => {
    const documentos = await consultar(`
        SELECT d.id, d.serie, d.tipo, d.archivo_nombre, d.archivo_tipo, d.fecha_documento, d.fecha_vencimiento,
            d.chofer, d.notas, d.subido_por, d.subido_en, autor.nombre AS subido_por_nombre,
            d.oculto, d.ocultado_por, d.ocultado_en, responsable.nombre AS ocultado_por_nombre
        FROM documentos_camionetas d
        LEFT JOIN usuarios autor ON autor.id = d.subido_por
        LEFT JOIN usuarios responsable ON responsable.id = d.ocultado_por
        WHERE d.camioneta_id = $camioneta AND ($puedeEditar::boolean OR NOT d.oculto)
        ORDER BY d.id DESC
    `, { camioneta, puedeEditar });
    return marcarVersionesDocumentos(documentos);
};

// 12-dic-2026 · Cada carga tiene su propia clave y termina antes de ocupar una conexión de escritura.
export const subirDocumentoCamioneta = async (camioneta, usuario, cuerpo, archivo, { soloCarga = false } = {}) => {
    const { cliente, prefijo } = almacenDocumentos();
    const datos = validarDatosDocumento(cuerpo);
    if (soloCarga) {
        if (datos.reemplazo || datos.tipo === 'licencia') {
            throw new ErrorDocumentoCamioneta(403, 'Solo puedes agregar documentos de la camioneta sin reemplazar otros.');
        }
        if (estadoVencimientoDocumento(datos.vencimiento, hoyMexicoDe()) === 'vencido') {
            throw new ErrorDocumentoCamioneta(400, 'Elige un documento vigente.');
        }
    }
    const { nombre, tipo: formato } = await validarArchivoDocumento(archivo);
    const llave = randomUUID();
    const clave = `${prefijo}/${camioneta}/${llave}`;

    await cliente.subir(clave, archivo.buffer, { tipo: formato });
    return sequelize.transaction(async (transaction) => {
        let serie = llave;
        if (datos.reemplazo) {
            const [anterior] = await consultar(`
                SELECT serie FROM documentos_camionetas
                WHERE camioneta_id = $camioneta AND id = $reemplazo AND tipo = $tipo AND NOT oculto
            `, { camioneta, reemplazo: datos.reemplazo, tipo: datos.tipo }, transaction);
            if (!anterior) throw new ErrorDocumentoCamioneta(400, 'El documento que quieres reemplazar ya no está disponible para este tipo.');
            serie = anterior.serie;
        }
        const [documento] = await consultar(`
            INSERT INTO documentos_camionetas (
                camioneta_id, serie, tipo, archivo_clave, archivo_nombre, archivo_tipo,
                fecha_documento, fecha_vencimiento, chofer, notas, subido_por
            ) VALUES (
                $camioneta, $serie, $tipo, $clave, $nombre, $formato,
                $fecha, $vencimiento, $chofer, $notas, $usuario
            ) RETURNING id
        `, { camioneta, serie, clave, nombre, formato, usuario, tipo: datos.tipo, fecha: datos.fecha,
            vencimiento: datos.vencimiento, chofer: datos.chofer, notas: datos.notas }, transaction);
        return documento;
    });
};

// 12-dic-2026 · Guardar cada cambio junto con su movimiento y devolver el mismo estado en los reintentos.
export const cambiarVisibilidadDocumento = async (camioneta, id, usuario, oculto) => {
    const [documento] = await consultar(`
        WITH cambio AS (
            UPDATE documentos_camionetas
            SET oculto = $oculto,
                ocultado_por = CASE WHEN $oculto THEN $usuario::integer ELSE ocultado_por END,
                ocultado_en = CASE WHEN $oculto THEN NOW() ELSE ocultado_en END
            WHERE camioneta_id = $camioneta AND id = $id AND oculto <> $oculto
            RETURNING id, oculto
        ), movimiento AS (
            INSERT INTO documentos_camionetas_movimientos (documento_id, oculto, usuario)
            SELECT id, oculto, $usuario::integer FROM cambio
        )
        SELECT id, oculto FROM cambio
        UNION ALL
        SELECT id, $oculto::boolean FROM documentos_camionetas
        WHERE camioneta_id = $camioneta AND id = $id AND NOT EXISTS (SELECT 1 FROM cambio)
    `, { camioneta, id, usuario, oculto });
    if (!documento) throw new ErrorDocumentoCamioneta(404, 'Documento no encontrado.');
    return documento;
};

// 12-dic-2026 · Servir solo archivos visibles de la camioneta indicada.
export const abrirDocumentoCamioneta = async (camioneta, id) => {
    const [documento] = await consultar(`
        SELECT archivo_clave, archivo_nombre, archivo_tipo FROM documentos_camionetas
        WHERE camioneta_id = $camioneta AND id = $id AND NOT oculto
    `, { camioneta, id });
    if (!documento) throw new ErrorDocumentoCamioneta(404, 'Documento no encontrado.');

    const { cliente } = almacenDocumentos();
    const { stream } = await cliente.leer(documento.archivo_clave);
    return { stream, nombre: documento.archivo_nombre, tipo: documento.archivo_tipo };
};

