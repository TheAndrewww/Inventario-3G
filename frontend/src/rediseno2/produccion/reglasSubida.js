// Rediseño 2 · Producción › ventana de la obra › «Subir producción» (TALLER_SUBIR_PRODUCCION, 3-dic-2026, pedido de Isa).
// Lógica PURA (sin React ni peticiones): la usan SubirProduccion.jsx, ProyectoCarpetaModal.jsx y las pruebas
// (test/subirProduccion.test.mjs). No se llama «subirProduccion.js» para no chocar con SubirProduccion.jsx en los discos
// que no distinguen mayúsculas (la Mac). El servidor revisa todo otra vez (services/subirProduccion.service.js); aquí solo
// se avisa antes de subir para no esperar la respuesta.
//
// Solo existe con la bandera encendida en el servidor. Apagada, nada de aquí se usa: la ventana queda como hoy.

export const AREAS_SUBIDA = [
  { valor: 'manufactura', texto: 'Manufactura' },
  { valor: 'herreria', texto: 'Herrería' },
];
const PREFIJO_AREA = { manufactura: 'MANUFACTURA', herreria: 'HERRERÍA' };

// Roles que ven la ventana de la obra (los mismos de GET /api/produccion/:id/carpeta) y los que suben
export const ROLES_VEN_CARPETA = ['administrador', 'diseñador', 'almacen'];
export const ROLES_SUBEN = ['administrador', 'diseñador'];

export const CARPETA_ANTERIORES = 'ANTERIORES';

const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

// TAL-07 (11-dic-2026) · Si se ofrecen fotos, la vista previa usa el nombre del PDF que se va a guardar.
const EXTENSION_IMAGEN = /\.(jpe?g|png)$/i;
const EXTENSION_PDF_O_IMAGEN = /\.(pdf|jpe?g|png)$/i;

/** El nombre original sin ruta, sin extensión de subida y sin el área al frente si ya la traía. */
export function limpiarNombre(original, area = null, { imagenes = false } = {}) {
  let base = String(original ?? '').normalize('NFC').split(/[\\/]/).pop();
  // eslint-disable-next-line no-control-regex -- se quitan a propósito los caracteres de control del nombre
  base = base.replace(imagenes ? EXTENSION_PDF_O_IMAGEN : /\.pdf$/i, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (area && PREFIJO_AREA[area]) {
    const m = new RegExp(`^${sinAcentos(PREFIJO_AREA[area])}\\s*[-–—:.]+\\s*`).exec(sinAcentos(base));
    if (m && base.length > m[0].length) base = base.slice(m[0].length);
  }
  base = base.replace(/^[\s\-–—_.:·]+|[\s\-–—_.:·]+$/g, '').slice(0, 150).trim();
  return base || 'Producción';
}

/** Cómo se va a llamar en la carpeta: «HERRERÍA - Plano.pdf» / «MANUFACTURA - Plano.pdf». */
export const nombreEnCarpeta = (area, original, opciones) => (PREFIJO_AREA[area] ? `${PREFIJO_AREA[area]} - ${limpiarNombre(original, area, opciones)}.pdf` : null);

// TAL-07 (11-dic-2026) · La pantalla admite JPG y PNG por tipo o extensión cuando el servidor puede convertirlos.
const parecePDF = (archivo, { imagenes = false } = {}) => archivo?.type === 'application/pdf' || /\.pdf$/i.test(archivo?.name || '')
  || (imagenes && (['image/jpeg', 'image/png'].includes(archivo?.type) || EXTENSION_IMAGEN.test(archivo?.name || '')));

/**
 * Qué tiene cada archivo antes de subirlo. archivos: File[] (o { name, type, size }). Regresa
 * [{ archivo, nombre, nombreEnCarpeta, problema }] (problema null = se puede subir).
 */
export function revisarArchivos(area, archivos = [], { maxMB = 25, imagenes = false } = {}) {
  return [...archivos].map((archivo) => {
    const nombre = archivo?.name || 'Archivo';
    let problema = null;
    if (!parecePDF(archivo, { imagenes })) problema = imagenes ? 'No es PDF, JPG ni PNG' : 'No es PDF';
    else if (Number(archivo.size) > maxMB * 1024 * 1024) problema = `Pesa más de ${maxMB} MB`;
    else if (area === 'manufactura' && sinAcentos(nombre).includes('HERRERIA')) {
      problema = 'Dice «herrería» en el nombre: el taller lo contaría como Herrería. Elige Herrería o cámbiale el nombre';
    } else if (area === 'manufactura' && /REPORTE[ _-]?DIARIO/.test(sinAcentos(nombre))) {
      problema = 'Con «reporte diario» en el nombre el taller no lo cuenta como producción';
    }
    return { archivo, nombre, nombreEnCarpeta: area ? nombreEnCarpeta(area, nombre, { imagenes }) : null, problema };
  });
}

/** ¿Se puede subir? { listo, motivo } (el motivo va en el botón apagado). */
export function puedeSubir({ area, revisados = [], maxArchivos = 10, subiendo = false, sinCarpeta = false, imagenes = false }) {
  if (subiendo) return { listo: false, motivo: 'Subiendo…' };
  if (sinCarpeta) return { listo: false, motivo: 'La obra todavía no tiene carpeta de PRODUCCIÓN en Drive' };
  if (!area) return { listo: false, motivo: 'Elige el área: Manufactura o Herrería' };
  // TAL-07 (11-dic-2026) · La ayuda del botón también menciona las fotos cuando se pueden subir.
  if (!revisados.length) return { listo: false, motivo: imagenes ? 'Suelta un PDF o foto del dibujo (JPG o PNG)' : 'Suelta uno o varios PDF' };
  if (revisados.length > maxArchivos) return { listo: false, motivo: `Hasta ${maxArchivos} ${imagenes ? 'archivos' : 'PDF'} por vez` };
  if (revisados.some((r) => r.problema)) return { listo: false, motivo: 'Quita o corrige los archivos marcados' };
  return { listo: true, motivo: null };
}

/**
 * ¿La obra se salta producción? MTO o GTIA sin extensivo, o MTO PREMIUM: la misma regla del servidor
 * (googleDrive.service.js › sincronizarProyecto, «pasaDirecto»). A esas el taller no les busca carpeta en Drive, así que
 * la ventana no tiene dónde subir; se dice eso y no «todavía no tiene carpeta». p: el proyecto de GET /:id/carpeta.
 */
export function noPasaPorProduccion(p) {
  const tipo = String(p?.tipo_proyecto ?? '').trim().toUpperCase();
  return Boolean(p?.es_premium) || ((tipo === 'MTO' || tipo === 'GTIA') && !p?.es_extensivo);
}

const esDeAnteriores = (a) => sinAcentos(a?.subcarpeta).trim() === CARPETA_ANTERIORES;

// La misma regla con la que el taller cuenta un PDF por su nombre (servidor: googleDrive.service.js › clasificarNombrePDF).
// La ventana agrupa más ancho (todo lo que no es herrería ni ticket sale en Manufactura), así que aquí se usa la regla de
// verdad para no ofrecer como «producción» el avance o el check de la tableta, el reporte diario o el de calidad.
const ES_REPORTE_CALIDAD = /^CALIDAD - .+ - \d{4}-\d{2}-\d{2}\.PDF$/;
const ES_REPORTE_DIARIO = /REPORTE[ _-]?DIARIO/;
const ES_DE_LA_TABLET = /^(CHECK DE |AVANCE( DIA \d+)? - )/;

/** Cómo cuenta el taller un PDF por su nombre: 'herreria' | 'ticket' | 'ignorado' | 'manufactura'. */
export function cuentaComo(nombre = '') {
  const n = sinAcentos(nombre);
  if (ES_REPORTE_CALIDAD.test(n.trim())) return 'ignorado';
  if (n.includes('HERRERIA')) return 'herreria';
  if (n.startsWith('TICKET')) return 'ticket';
  if (ES_REPORTE_DIARIO.test(n) || ES_DE_LA_TABLET.test(n)) return 'ignorado';
  return 'manufactura';
}

/** 22-dic-2026 · Los archivos que llegan del panel de Dirección: si todos son de la misma área por su nombre, ya va elegida. */
export function areaSugerida(archivos = []) {
  const areas = new Set(archivos.map((a) => cuentaComo(a?.name || '')));
  return areas.size === 1 && AREAS_SUBIDA.some((x) => areas.has(x.valor)) ? [...areas][0] : null;
}

/**
 * Los PDF de la carpeta que el nuevo puede reemplazar: los sueltos de la carpeta (no los de una subcarpeta) que el taller
 * cuenta como producción del área elegida. archivos: lo que da GET /api/produccion/:id/carpeta (con su categoria).
 * N.º 38: en una obra de 2027 guardada en B2, lo de la carpeta de Drive que Operación le ligó llega con `almacen: 'drive'`
 * y no se ofrece (desde aquí no se mueve; el servidor lo rechazaría). Las de 2026 no traen `almacen`: como hoy.
 * → [{ valor, texto }]
 */
export function opcionesReemplazo(archivos = [], area) {
  if (!area) return [];
  return (Array.isArray(archivos) ? archivos : [])
    // 10-dic-2026 · El servidor indica qué planos históricos admite pasar a Anteriores desde B2.
    .filter((a) => a && a.tipo === 'pdf' && !a.subcarpeta && (a.almacen !== 'drive' || a.reemplazable === true)
      && a.categoria === area && cuentaComo(a.nombre) === area)
    .map((a) => ({ valor: a.id, texto: a.nombre }));
}

/** Con la bandera encendida, lo que se movió a ANTERIORES se junta en su propio grupo (no se mezcla con lo vigente). */
export function marcarAnteriores(datos) {
  if (!datos || !Array.isArray(datos.archivos)) return datos;
  if (!datos.archivos.some(esDeAnteriores)) return datos;
  return { ...datos, archivos: datos.archivos.map((a) => (esDeAnteriores(a) ? { ...a, categoria: 'anterior' } : a)) };
}

export const GRUPO_ANTERIORES = { clave: 'anterior', titulo: 'Anteriores (reemplazados)' };

// TAL-06 (10-dic): subir y reemplazar solo trabaja con los archivos de producción.
export const sinArchivosDeVentas = (archivos) => (archivos || []).filter((a) => a.categoria !== 'ventas');

/** Lo que se le dice a quien subió. data: la respuesta del servidor. → { tono, titulo, detalles: [texto] } */
export function resumenSubida(data) {
  const subidos = data?.subidos || [];
  const n = subidos.length;
  const area = data?.area === 'herreria' ? 'Herrería' : 'Manufactura';
  const detalles = [];
  if (n) detalles.push(`Quedó como ${subidos.map((s) => `«${s.nombre}»`).join(', ')}.`);
  if (data?.movidos?.length) {
    detalles.push(data.movidos.length === 1
      ? `«${data.movidos[0].nombre}» pasó a ANTERIORES (no se borró).`
      : `${data.movidos.length} archivos pasaron a ANTERIORES (no se borraron).`);
  }
  if (data?.avisado) detalles.push('Se avisó al grupo de Producción.');
  for (const nota of data?.notas || []) detalles.push(nota);
  for (const f of data?.fallidos || []) detalles.push(`No subió «${f.nombre}»: ${f.motivo}`);
  const conProblema = (data?.fallidos?.length || 0) + (data?.sinMover?.length || 0) > 0 || data?.sincronizado === false;
  return {
    tono: conProblema ? 'aviso' : 'ok',
    titulo: n === 1 ? `Se subió 1 PDF de ${area}` : `Se subieron ${n} PDF de ${area}`,
    detalles,
  };
}

/**
 * N.º 38 (junta del 5-dic-2026) · Las obras del botón «Subir producción» de arriba (TALLER_SUBIR_PRODUCCION_ARRIBA): las
 * del tablero que siguen activas, no están cerradas y sí pasan por producción, por nombre (A → Z). La búsqueda no ve
 * acentos ni mayúsculas, y cada palabra tiene que estar en el nombre o en el cliente. proyectos: los del tablero.
 */
export function obrasParaSubir(proyectos = [], busqueda = '') {
  const palabras = sinAcentos(busqueda).split(/\s+/).filter(Boolean);
  return (Array.isArray(proyectos) ? proyectos : [])
    .filter((p) => p && p.id != null && p.activo !== false && p.etapa_actual !== 'completado' && !noPasaPorProduccion(p))
    .filter((p) => !palabras.length || palabras.every((w) => sinAcentos(`${p.nombre ?? ''} ${p.cliente ?? ''}`).includes(w)))
    .sort((a, b) => String(a.nombre ?? '').localeCompare(String(b.nombre ?? ''), 'es'));
}
