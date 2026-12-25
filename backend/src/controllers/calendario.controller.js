import {
  leerCalendarioMes,
  obtenerProyectosDia,
  obtenerDistribucionEquipos
} from '../services/googleSheets.service.js';
import {
  buscarCarpetaVentas,
  driveDeUnaConsulta,
  listarArchivosVentas,
  obtenerArchivoVentas
} from '../services/driveVentas.service.js';
import { ProduccionProyecto } from '../models/index.js';
// 6-nov-2026: cada cita lleva su tipo y la regla de retiro/cimentación que usa la agenda, para que el tablero diga lo mismo
import { conVocabulario } from '../utils/vocabularioCalendario.js';
import { anioProbableDelMes, anioValido, hoyMexicoDe, mesOperativoDe, MESES, fuenteDelMes } from '../utils/aniosTaller.js';
// 10-dic-2026 · El servidor resuelve «hoy» para todas las pantallas con una sola bandera.
import { taller2027SinDrive } from '../config/taller2027.js';
// 23-dic-2026 · Con COPIA_DRIVE, la ventana dice de cuándo es la copia que enseña.
import { cerrarAMedias, cuidarRespuestaDeCopia } from '../services/copiaDrive.service.js';
// TAL-06 (10-dic): en las obras nuevas, los archivos también pueden venir de Ventas.
import {
  archivosVentasEncendida, esObraDe2027Calendario, anioDeObra, listarArchivosObraVentas,
  juntarConDrive, permitirArchivosVentas, leerIdVentas, obraIdParaVentas, ventasSinRespuesta
} from '../services/archivosVentas.service.js';
import { responderArchivoVentas } from '../utils/responderArchivoVentas.js';
// 18-dic-2026 · Cada puesto recibe lo suyo: los encargados solo su equipo, Diseño sin la distribución.
import { calendarioParaQuienPide } from '../utils/calendarioPorPuesto.js';

// La distribución para ubicar al encargado se recuerda 2 min: su pantalla pide tres meses a la vez.
const equiposLeidos = new Map();
const leerEquipos = (mes, anio) => {
  const llave = `${mes} ${anio}`;
  const previo = equiposLeidos.get(llave);
  if (previo && Date.now() - previo.cuando < 120000) return previo.lectura;
  const lectura = obtenerDistribucionEquipos(mes, anio);
  equiposLeidos.set(llave, { cuando: Date.now(), lectura });
  lectura.catch(() => equiposLeidos.delete(llave));
  return lectura;
};
const paraQuienPide = (req, resultado, mes, anio) => calendarioParaQuienPide(req, resultado, { mes, anio, leerEquipos });

/**
 * El año del libro CALENDARIO que se lee (frente 03, 3-dic-2026): el de `?anio=` si viene; si no, el probable de ese mes
 * (las pantallas solo mandan «ENERO»: en diciembre ENERO y FEBRERO ya son del año que viene, en enero DICIEMBRE todavía es
 * del año pasado). Antes siempre era el año actual y el 1-ene la pestaña ENERO de 2026 salía como si fuera de 2027.
 */
export const anioDeLaConsulta = (req, mes, ahora = new Date()) => anioValido(req?.query?.anio) ?? anioProbableDelMes(mes, ahora);

// 10-dic-2026 · Los días de cierre de una semana pertenecen al mes de su miércoles en México.
export const mesParaHoy = (ahora = new Date(), env = process.env) => {
  if (!taller2027SinDrive(env)) return { mes: MESES[ahora.getMonth()], anio: ahora.getFullYear() };
  const hoy = hoyMexicoDe(ahora);
  const { mes, anio } = mesOperativoDe(hoy);
  return { mes: MESES[mes - 1], anio, hoy };
};

// 10-dic-2026 · Una pantalla en el cierre histórico puede seguir cargando sus meses vecinos.
const leerHoy = async ({ mes, anio }, leer, vacio) => {
  try {
    return await leer(mes, anio);
  } catch (error) {
    if (fuenteDelMes(anio, mes) !== 'hoja') throw error;
    console.warn(`⚠️ [Calendario] No se pudo leer ${mes} ${anio} del histórico.`);
    // 11-dic-2026 · Las pantallas conservan su última lectura cuando falta el histórico.
    return { success: true, avisoHistorico: `No se pudo leer el calendario histórico de ${mes} ${anio}.`, data: { mes, anio, ...vacio } };
  }
};

/**
 * Obtener calendario completo del mes
 * GET /api/calendario/mes/:mes
 */
export const obtenerCalendarioMes = async (req, res) => {
  try {
    // 10-dic-2026 · Solo el arranque automático pide «hoy». La navegación envía su mes.
    if (taller2027SinDrive() && req.query?.hoy === '1') return obtenerCalendarioActual(req, res);
    const { mes } = req.params;
    const mesNormalizado = mes.toUpperCase();

    const anio = anioDeLaConsulta(req, mesNormalizado);
    console.log(`📅 Leyendo calendario del mes: ${mesNormalizado} ${anio}`);

    const resultado = await leerCalendarioMes(mesNormalizado, anio);

    res.json(await paraQuienPide(req, conVocabulario(resultado), mesNormalizado, anio));
  } catch (error) {
    console.error('Error en obtenerCalendarioMes:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener calendario',
      error: error.message
    });
  }
};

/**
 * Obtener proyectos de un día específico
 * GET /api/calendario/mes/:mes/dia/:dia
 */
export const obtenerProyectosDelDia = async (req, res) => {
  try {
    const { mes, dia } = req.params;
    const mesNormalizado = mes.toUpperCase();

    console.log(`📋 Leyendo proyectos del día ${dia} de ${mesNormalizado}`);

    const anio = anioDeLaConsulta(req, mesNormalizado);
    const resultado = await obtenerProyectosDia(mesNormalizado, dia, anio);

    res.json(await paraQuienPide(req, resultado, mesNormalizado, anio));
  } catch (error) {
    console.error('Error en obtenerProyectosDelDia:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener proyectos del día',
      error: error.message
    });
  }
};

/**
 * Obtener distribución de equipos del mes
 * GET /api/calendario/mes/:mes/equipos
 */
export const obtenerDistribucionEquiposMes = async (req, res) => {
  try {
    const { mes } = req.params;
    const mesNormalizado = mes.toUpperCase();

    console.log(`👥 Obteniendo distribución de equipos para ${mesNormalizado}`);

    const anio = anioDeLaConsulta(req, mesNormalizado);
    // 10-dic-2026 · El arranque usa el año y mes ya resueltos por el calendario de hoy.
    const resultado = taller2027SinDrive() && req.query?.hoy === '1'
      ? await leerHoy({ mes: mesNormalizado, anio }, obtenerDistribucionEquipos, { equipos: [], total: 0 })
      : await obtenerDistribucionEquipos(mesNormalizado, anio);

    res.json(await paraQuienPide(req, resultado, mesNormalizado, anio));
  } catch (error) {
    console.error('Error en obtenerDistribucionEquiposMes:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener distribución de equipos',
      error: error.message
    });
  }
};

/**
 * Obtener calendario del mes actual (helper)
 * GET /api/calendario/actual
 */
export const obtenerCalendarioActual = async (req, res) => {
  try {
    // 10-dic-2026 · La respuesta operativa incluye el mes elegido para consultar sus equipos.
    const mesActual = mesParaHoy();

    console.log(`📅 Leyendo calendario del mes actual: ${mesActual.mes}`);

    // El año de la misma fecha que el mes (antes, el mismo valor por omisión dentro de leerCalendarioMes)
    const resultado = mesActual.hoy
      ? await leerHoy(mesActual, leerCalendarioMes, { semanas: [], proyectos: [] })
      : await leerCalendarioMes(mesActual.mes, mesActual.anio);

    res.json(await paraQuienPide(req, conVocabulario(mesActual.hoy ? { ...resultado, mesOperativo: mesActual } : resultado), mesActual.mes, mesActual.anio));
  } catch (error) {
    console.error('Error en obtenerCalendarioActual:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener calendario actual',
      error: error.message
    });
  }
};

/**
 * Normalizar un nombre de proyecto para comparar (sin acentos, sin dobles
 * espacios, en mayúsculas).
 */
const normalizarNombre = (texto = '') =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Buscar el proyecto de producción que corresponde a un renglón del calendario.
 * El calendario viene de Google Sheets y no trae id, así que se cruza por
 * nombre normalizado: primero exacto, luego el mejor substring.
 */
const buscarProyectoProduccion = async (nombreCalendario) => {
  const objetivo = normalizarNombre(nombreCalendario);
  if (objetivo.length < 4) return null;

  const proyectos = await ProduccionProyecto.findAll({
    where: { activo: true },
    order: [['fecha_entrada', 'DESC']],
    limit: 800
  });

  let mejor = null;
  for (const proyecto of proyectos) {
    const norm = normalizarNombre(proyecto.nombre);
    if (norm === objetivo) return proyecto;

    let score = 0;
    if (norm.includes(objetivo)) score = 500 - (norm.length - objetivo.length);
    else if (objetivo.includes(norm) && norm.length >= 8) score = 100 + norm.length;

    if (score > 0 && (!mejor || score > mejor.score)) mejor = { proyecto, score };
  }

  return mejor ? mejor.proyecto : null;
};

/**
 * Obtener la información de la carpeta de VENTAS de un proyecto del calendario.
 *
 * Para que almacén/calidad pueda dar click a un proyecto en el calendario y ver
 * lo que ventas dejó en Drive (planos, detalles, fotos), SIN el pedido, nada
 * con importes, ni los formatos de cierre (garantía, control de calidad, check).
 *
 * GET /api/calendario/proyecto/ventas?nombre=...&mes=...
 */
export const obtenerCarpetaVentasProyecto = async (req, res) => {
  try {
    const { nombre, mes } = req.query;

    if (!nombre || !nombre.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Falta el nombre del proyecto'
      });
    }

    const mesHint = mes ? mes.toUpperCase() : null;
    console.log(`📁 Carpeta de ventas solicitada: "${nombre}"${mesHint ? ` [${mesHint}]` : ''}`);

    // TAL-06 (10-dic-2026): Ventas arranca en cuanto se conoce el cruce y solo usa su ID si el nombre es exacto.
    const proyectoPendiente = buscarProyectoProduccion(nombre);
    const promesaVentas = archivosVentasEncendida()
      ? proyectoPendiente.catch(() => null).then(async (proyecto) => {
        const proyectoExacto = proyecto && normalizarNombre(proyecto.nombre) === normalizarNombre(nombre) ? proyecto : null;
        const anioConsulta = mesHint ? anioDeLaConsulta(req, mesHint) : null;
        if (!esObraDe2027Calendario({ anioConsulta, proyecto: proyectoExacto })) return null;

        const obraId = proyectoExacto ? await obraIdParaVentas(proyectoExacto.id) : null;
        return listarArchivosObraVentas({
          obraId,
          nombre,
          anio: anioConsulta ?? anioDeObra(proyectoExacto)
        }, { anotar: false });
      }).catch(ventasSinRespuesta)
      : null;

    // El año del mes del calendario (frente 03): primero la VENTAS de ese año y luego la del anterior. En 2026 da la
    // misma búsqueda de siempre (2025 no está configurado).
    const drive = driveDeUnaConsulta();
    const carpetaPendiente = buscarCarpetaVentas(nombre, mesHint, { ...(mesHint ? { anio: anioDeLaConsulta(req, mesHint) } : {}), drive });
    // TAL-06 (10-dic-2026): con la bandera encendida, Drive puede listar en cuanto encuentra carpeta.
    const listadoPendiente = promesaVentas
      ? carpetaPendiente.then((carpeta) => carpeta ? listarArchivosVentas(carpeta.id, { drive }) : null)
      : null;
    listadoPendiente?.catch(() => { /* El fallo se decide donde se arma la respuesta. */ });

    // Los datos del proyecto salen de producción; los archivos, de Drive.
    // Se piden en paralelo y ninguno tumba al otro si falla.
    const [resProyecto, resCarpeta] = await Promise.allSettled([proyectoPendiente, carpetaPendiente]);

    if (resProyecto.status === 'rejected') {
      console.error('⚠️ No se pudo cruzar con producción:', resProyecto.reason?.message);
    }

    const proyecto = resProyecto.status === 'fulfilled' ? resProyecto.value : null;

    // TAL-06 (10-dic-2026): si falla la búsqueda en Drive, Ventas puede rescatar la respuesta.
    let falloDrive = resCarpeta.status === 'rejected';
    if (falloDrive && (!promesaVentas || !(await promesaVentas)?.archivos.length)) {
      return res.status(500).json({
        success: false,
        message: resCarpeta.reason?.message || 'Error al leer la carpeta de ventas'
      });
    }

    const carpeta = resCarpeta.value;

    const datosProyecto = proyecto
      ? {
          id: proyecto.id,
          nombre: proyecto.nombre,
          cliente: proyecto.cliente,
          descripcion: proyecto.descripcion,
          tipo_proyecto: proyecto.tipo_proyecto,
          etapa_actual: proyecto.etapa_actual,
          fecha_limite: proyecto.fecha_limite,
          fecha_entrada: proyecto.fecha_entrada,
          pausado: proyecto.pausado,
          pausado_motivo: proyecto.pausado_motivo,
          es_premium: proyecto.es_premium,
          es_extensivo: proyecto.es_extensivo,
          tiene_manufactura: proyecto.tiene_manufactura,
          tiene_herreria: proyecto.tiene_herreria,
          manufactura_completado: proyecto.manufactura_completado,
          herreria_completado: proyecto.herreria_completado,
          // Herrería = soldadura + pintura (el calendario muestra las dos)
          herreria_armado_completado: proyecto.herreria_armado_completado,
          herreria_pintado_completado: proyecto.herreria_pintado_completado,
          compras_en_proceso: proyecto.compras_en_proceso,
          prioridad: proyecto.prioridad
        }
      : null;

    // TAL-06 (10-dic-2026): el listado de Drive también corre en paralelo y solo espera a Ventas si falla.
    const listado = carpeta ? await (listadoPendiente ?? listarArchivosVentas(carpeta.id, { drive })).catch((error) => {
      if (!promesaVentas) throw error;
      return promesaVentas.then((ventas) => {
        if (!ventas?.archivos.length) throw error;
        console.error('Error en obtenerCarpetaVentasProyecto:', error);
        falloDrive = true;
        return null;
      });
    }) : null;

    const data = listado
      ? {
        proyecto: datosProyecto,
        carpeta: {
          id: carpeta.id,
          nombre: carpeta.name,
          ruta: carpeta.ruta,
          link: carpeta.link
        },
        archivos: listado.archivos,
        ocultos: listado.ocultos,
        ...(listado.copiaDel ? { copiaDel: listado.copiaDel } : {})
      }
      : {
        proyecto: datosProyecto,
        carpeta: null,
        archivos: [],
        ocultos: 0,
        mensaje: 'Todavía no hay carpeta de ventas para este proyecto en Drive'
      };

    // TAL-06 (10-dic-2026): al juntar las listas, se permite abrir solo lo que salió en la respuesta.
    const resultadoVentas = promesaVentas ? await promesaVentas : null;
    if (!resultadoVentas) return res.json({ success: true, data });
    const unida = juntarConDrive(data, { ...resultadoVentas, nombre });
    if (falloDrive) {
      unida.avisoVentas = ['No se pudo leer la carpeta de VENTAS en Drive.', unida.avisoVentas].filter(Boolean).join(' ');
    }
    permitirArchivosVentas(unida.archivos);
    return res.json({ success: true, data: unida });
  } catch (error) {
    console.error('Error en obtenerCarpetaVentasProyecto:', error);
    res.status(500).json({
      success: false,
      message: 'Error al obtener la carpeta de ventas',
      error: error.message
    });
  }
};

/**
 * Servir un archivo de la carpeta de VENTAS, solo para verlo (nunca como
 * descarga).
 *
 * Almacén/calidad no tiene acceso a Drive, así que el archivo se entrega desde
 * el backend. El servicio valida que el archivo cuelgue de VENTAS y que no sea
 * de los excluidos (pedido, cotizaciones, importes).
 *
 * GET /api/calendario/proyecto/ventas/archivo/:archivoId
 */
export const obtenerArchivoCarpetaVentas = async (req, res) => {
  try {
    const { archivoId } = req.params;

    // TAL-06 (10-dic): los ids de Ventas se abren por la puerta, con los permisos de esta ruta.
    if (archivosVentasEncendida() && leerIdVentas(archivoId)) return responderArchivoVentas(archivoId, res);

    const archivo = await obtenerArchivoVentas(archivoId);

    if (!archivo) {
      return res.status(404).json({
        success: false,
        message: 'Archivo no disponible'
      });
    }

    res.setHeader('Content-Type', archivo.mimeType || 'application/octet-stream');
    // Siempre inline: estos archivos se consultan, no se descargan.
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    cuidarRespuestaDeCopia(res, archivo);

    archivo.stream.on('error', (error) => {
      console.error('Error al transmitir archivo de ventas:', error);
      if (!res.headersSent) res.status(500).end();
      else cerrarAMedias(res);
    });

    archivo.stream.pipe(res);
  } catch (error) {
    console.error('Error en obtenerArchivoCarpetaVentas:', error);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        message: 'Error al obtener el archivo',
        error: error.message
      });
    }
  }
};

export default {
  obtenerCalendarioMes,
  obtenerProyectosDelDia,
  obtenerDistribucionEquiposMes,
  obtenerCalendarioActual,
  obtenerCarpetaVentasProyecto,
  obtenerArchivoCarpetaVentas
};
