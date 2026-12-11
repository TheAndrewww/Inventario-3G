import { google } from 'googleapis';
import path from 'path';
import { obtenerComentariosPorHoja, letraColumna } from './calendarioComentarios.service.js';
import { fileURLToPath } from 'url';
import {
  idDelAnio, avisarSinConfigurar, indiceMes, fuenteDelMes, modoAgendaOperacion, sinEquipoAgenda, agendaDesdeTaller, mesesAdelante
} from '../utils/aniosTaller.js';
import { mesDeOperacionOError, mesComoHoja, equiposComoHoja, anunciosComoHoja, ensayarMes } from './agendaOperacion.service.js';
// 11-dic-2026 · La agenda puede estar en ensayo y el corte seguir protegiendo los meses nuevos de Google.
import { taller2027SinDrive } from '../config/taller2027.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// El libro CALENDARIO de cada año (frente 03, 3-dic-2026): TALLER_CALENDARIO_POR_ANIO; 2026 es el de siempre. Un año sin
// configurar no lee el libro de otro año: se enseña vacío y se avisa (utils/aniosTaller.js).
const libroDelAnio = (anio) => idDelAnio('calendario', anio);
/** El año que se lee cuando nadie dice cuál: el actual del servidor, el mismo con que se pide el mes. */
const anioDeHoy = () => new Date().getFullYear();

/*
 * Agenda de instalaciones de Operación (etapa T, 4-dic-2026). Desde el corte (TALLER_AGENDA_DESDE) no habrá hoja
 * CALENDARIO 027: los meses de la agenda se leen de la puerta de Operación (services/agendaOperacion.service.js) y las
 * tres funciones de aquí devuelven LA MISMA forma de siempre. Con TALLER_AGENDA_OPERACION vacía esto ni se calcula: el
 * camino es el de antes, renglón por renglón, y nadie llama a Operación.
 *   'operacion' → la respuesta de la puerta traducida a la forma de la hoja (si Operación falla: el error de siempre,
 *                 nunca un mes vacío);
 *   'fuera'     → un mes de la agenda fuera de la ventana (del corte a hoy + TALLER_AGENDA_MESES_ADELANTE): la forma
 *                 vacía de un año sin libro, sin llamar a nadie (cuida la cuota de la puerta);
 *   null        → lo de siempre (la hoja). En ensayo, además, se lee la puerta aparte y solo se registra.
 */
const agendaDelMes = (mes, anio) => {
  const modo = modoAgendaOperacion();
  // 11-dic-2026 · Sin agenda ni corte, la consulta de la hoja sigue como antes.
  if (modo === 'apagada' && !taller2027SinDrive()) return null;
  const numero = indiceMes(mes) + 1;
  if (!numero) return null;
  const fuente = fuenteDelMes(anio, numero);
  // Ensayo: no espera ni cambia la respuesta (ensayarMes nunca lanza y solo lee una vez cada 10 min por mes).
  if (modo === 'ensayo') ensayarMes(anio, numero).catch(() => {});
  if (fuente === 'operacion' || fuente === 'fuera') return fuente;
  return null;
};

/** El aviso de un mes de la agenda fuera de la ventana (solo nombres de variables y el corte, nunca valores secretos). */
const avisoFueraDeLaVentana = () => `La agenda de Operación sirve de ${agendaDesdeTaller()} a ${mesesAdelante()} meses adelante`;

// Solo para pruebas: un cliente de Sheets de mentira (sin red ni llaves).
let sheetsDePrueba = null;
export const _ponerSheetsParaPrueba = (cliente) => { sheetsDePrueba = cliente; cacheCalendario.clear(); };

/**
 * Autenticar con Google Sheets API usando Service Account
 */
const authenticate = async () => {
  if (sheetsDePrueba) return sheetsDePrueba;
  try {
    let authConfig;

    // En producción, usar variable de entorno
    if (process.env.GOOGLE_CREDENTIALS_JSON) {
      const credentials = JSON.parse(process.env.GOOGLE_CREDENTIALS_JSON);
      authConfig = {
        credentials,
        scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
      };
    }
    // En desarrollo, usar archivo local
    else {
      authConfig = {
        keyFile: path.join(__dirname, '../../google-credentials.json'),
        scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
      };
    }

    const auth = new google.auth.GoogleAuth(authConfig);
    const client = await auth.getClient();
    const sheets = google.sheets({ version: 'v4', auth: client });

    return sheets;
  } catch (error) {
    console.error('Error al autenticar con Google Sheets:', error);
    throw new Error('No se pudo autenticar con Google Sheets API');
  }
};

/**
 * Detectar tipo de proyecto por color de fondo (columnas A,C,E,G,I,K,M)
 */
const getTipoProyectoFromColor = (backgroundColor) => {
  if (!backgroundColor) return 'NORMAL';

  const { red = 0, green = 0, blue = 0 } = backgroundColor;

  // Amarillo suave - MANTENIMIENTO (R:1.000 G:0.949 B:0.800)
  if (red > 0.99 && green > 0.93 && blue > 0.77 && blue < 0.82) {
    return 'MANTENIMIENTO';
  }

  // Rojo suave - GARANTIA (R:0.957 G:0.800 B:0.800)
  if (red > 0.94 && red < 0.97 && green > 0.77 && green < 0.82 && blue > 0.77 && blue < 0.82) {
    return 'GARANTIA';
  }

  // Blanco o cualquier otro - NORMAL
  return 'NORMAL';
};

/**
 * Detectar equipo por color de hora (columnas B,D,F,H,J,L,N)
 * Exportada (4-dic-2026) para que la agenda de Operación (agendaOperacion.service) saque el tipoEquipo con ESTA misma
 * función y dé lo mismo que la hoja.
 */
export const getEquipoFromColor = (backgroundColor) => {
  if (!backgroundColor) return null;

  const { red = 0, green = 0, blue = 0 } = backgroundColor;

  // Azul - EQUIPO I (dos tonos)
  // Azul claro: RGB(207, 226, 243) = (0.812, 0.886, 0.953)
  // Azul oscuro: RGB(159, 197, 232) = (0.624, 0.773, 0.910)
  if (blue > 0.90 && blue < 0.97 &&
    ((red > 0.79 && red < 0.84 && green > 0.86 && green < 0.91) || // Azul claro
      (red > 0.60 && red < 0.65 && green > 0.75 && green < 0.80))) { // Azul oscuro
    return 'EQUIPO I';
  }

  // Verde claro - EQUIPO II (R:0.851 G:0.918 B:0.827)
  // Verde tiene el componente green más alto que los otros
  if (red > 0.83 && red < 0.87 && green > 0.90 && green < 0.94 && blue > 0.80 && blue < 0.85) {
    return 'EQUIPO II';
  }

  // Gris - EQUIPO III. El calendario usa dos tonos de gris según el mes: 204,204,204 (0.80)
  // y 217,217,217 (0.851). El apartado de DISTRIBUCIÓN DE EQUIPOS manda: ahí EQUIPO III está
  // pintado de 204 y así están pintadas sus citas. Con el rango corto, las de ENCARGADO C salían
  // sin equipo (caso CLIENTE K, 25-sep-2026). El gris del ALMACÉN (183 = 0.718) queda
  // fuera del rango a propósito.
  if (red > 0.78 && red < 0.87 && green > 0.78 && green < 0.87 && blue > 0.78 && blue < 0.87) {
    const diff = Math.abs(red - green) + Math.abs(green - blue) + Math.abs(red - blue);
    if (diff < 0.05) { // Solo si los valores son muy similares (gris)
      return 'EQUIPO III';
    }
  }

  // Naranja - EQUIPO IV (R:0.965 G:0.698 B:0.420)
  if (red > 0.94 && green > 0.65 && green < 0.73 && blue > 0.38 && blue < 0.46) {
    return 'EQUIPO IV';
  }

  // Morado - EQUIPO V (R:0.557 G:0.486 B:0.765)
  if (red > 0.54 && red < 0.58 && green > 0.46 && green < 0.51 && blue > 0.74 && blue < 0.79) {
    return 'EQUIPO V';
  }

  // Amarillo - MANUFACTURA (R:1.0 G:0.898 B:0.600)
  if (red > 0.98 && green > 0.87 && green < 0.92 && blue > 0.58 && blue < 0.62) {
    return 'MANUFACTURA';
  }

  // Rosa/Rojo claro - HERRERIA (R:0.918 G:0.600 B:0.600)
  if (red > 0.90 && red < 0.94 && green > 0.58 && green < 0.62 && blue > 0.58 && blue < 0.62) {
    return 'HERRERIA';
  }

  // Blanco - PINTURA (R:1.0 G:1.0 B:1.0)
  if (red > 0.99 && green > 0.99 && blue > 0.99) {
    return 'PINTURA';
  }

  // Gris medio - ALMACEN (R:0.718 G:0.718 B:0.718)
  if (red > 0.70 && red < 0.74 && green > 0.70 && green < 0.74 && blue > 0.70 && blue < 0.74) {
    return 'ALMACEN';
  }

  // Rojo oscuro - FALLA (R:0.800 G:0.000 B:0.000)
  if (red > 0.75 && red < 0.85 && green < 0.05 && blue < 0.05) {
    return 'FALLA';
  }

  // Si no coincide, null
  return null;
};

/**
 * Leer calendario del mes actual desde Google Sheets
 */
// Leer una pestaña del calendario cuesta caro (todo el formato de las celdas) y se pide
// desde muchos lados a la vez: el panel de cada navegador cada 2 min, la sincronización cada
// 5, la agenda del bot, las citas de PERSONA B. El 29-sep-2026 eso agotó la cuota de lecturas
// por minuto de Sheets, el calendario se cayó y la agenda contestó con las fechas del Índice
// (una pregunta a ENCARGADO A se cerró sola). Una caché de un minuto no envejece nada —el
// calendario no cambia tan rápido— y corta las lecturas repetidas.
const CACHE_CAL_MS = Number(process.env.CALENDARIO_CACHE_MS || 60 * 1000);
const cacheCalendario = new Map();

/**
 * Un año sin libro CALENDARIO configurado: el mes vacío (sin semanas ni citas) y un aviso. Nunca se lee el libro de otro
 * año: el 1-ene-2027, sin libro de 2027, la pestaña ENERO de 2026 ya no sale como si fuera de 2027.
 */
const calendarioSinLibro = (mes, anio) => {
  avisarSinConfigurar('calendario', anio);
  return {
    success: true,
    data: { mes, semanas: [], proyectos: [], anio, sinLibro: true },
    aviso: `El CALENDARIO de ${anio} no está configurado (TALLER_CALENDARIO_POR_ANIO)`,
    ultimaActualizacion: new Date().toISOString()
  };
};

/**
 * Un mes de la agenda fuera de la ventana (etapa T): la misma respuesta de un año sin libro, con el aviso de la agenda y
 * sin el aviso de libro sin configurar (ese mes no tendrá libro: es de la agenda). Los consumidores no leen `aviso`.
 */
const mesFueraDeLaVentana = (mes, anio) => ({
  success: true,
  data: { mes, semanas: [], proyectos: [], anio, sinLibro: true },
  aviso: avisoFueraDeLaVentana(),
  ultimaActualizacion: new Date().toISOString()
});

export const leerCalendarioMes = async (mes = 'NOVIEMBRE', anio = anioDeHoy()) => {
  const anioLibro = Number(anio) || anioDeHoy();
  const claveCache = `${anioLibro}|${String(mes).toUpperCase()}`;
  const guardado = cacheCalendario.get(claveCache);
  if (guardado && Date.now() - guardado.t < CACHE_CAL_MS) return guardado.valor;
  // Etapa T: los meses de la agenda de Operación (con TALLER_AGENDA_OPERACION vacía, agendaDelMes da null: lo de siempre).
  // Sin el export de comentarios de Drive: la falla de la agenda ya trae su motivo.
  const agenda = agendaDelMes(mes, anioLibro);
  if (agenda === 'operacion') {
    const resultado = mesComoHoja(await mesDeOperacionOError(mes, anioLibro), String(mes).toUpperCase(), { sinEquipo: sinEquipoAgenda() });
    cacheCalendario.set(claveCache, { t: Date.now(), valor: resultado });
    return resultado;
  }
  if (agenda === 'fuera') return mesFueraDeLaVentana(mes, anioLibro);
  const spreadsheetId = libroDelAnio(anioLibro);
  if (!spreadsheetId) return calendarioSinLibro(mes, anioLibro);
  try {
    const sheets = await authenticate();

    // Validar que el nombre del mes sea válido
    const mesesValidos = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
      'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

    if (!mesesValidos.includes(mes.toUpperCase())) {
      console.warn(`⚠️ Mes no válido: ${mes}. Meses válidos: ${mesesValidos.join(', ')}`);
    }

    // Índice del mes de la pestaña (0-11) y año base para resolver fechas reales.
    // Necesario para manejar semanas cruzadas entre meses (ej. la 1ª semana de
    // JULIO arrastra 28/29/30 de JUNIO antes de 1/2/3 de julio).
    const tabMonthIndex = mesesValidos.indexOf(mes.toUpperCase());
    const baseYear = anioLibro;

    // Definir el rango a leer (todo el calendario visible)
    // Aumentamos hasta fila 100 para capturar todos los meses (algunos tienen 5-6 semanas)
    const range = `${mes}!A6:Z100`;

    // Obtener datos y formato de las celdas
    const response = await sheets.spreadsheets.get({
      spreadsheetId,
      ranges: [range],
      includeGridData: true,
    });

    const sheetData = response.data.sheets[0];
    const rowData = sheetData.data[0].rowData || [];

    // Comentarios anclados a celdas de esta pestaña (motivo de las fallas).
    // Si falla la lectura, el calendario se sirve igual, solo sin los motivos.
    let comentariosHoja = {};
    try {
      const todos = await obtenerComentariosPorHoja(spreadsheetId);
      comentariosHoja = todos[mes.toUpperCase()] || {};
    } catch (e) {
      console.warn('⚠️ No se pudieron leer los comentarios del calendario:', e.message);
    }

    // Estructura para almacenar el calendario
    const calendario = {
      mes: mes,
      semanas: [],
      proyectos: [],
    };

    let semanaActual = null;
    let filaEncabezadoDias = null;

    // Procesar fila por fila
    for (let rowIndex = 0; rowIndex < rowData.length; rowIndex++) {
      const cells = rowData[rowIndex].values || [];

      // Detectar si esta fila contiene encabezados de días
      let esFilaEncabezados = false;
      cells.forEach((cell) => {
        const value = (cell.formattedValue || '').toUpperCase();
        if (['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SÁBADO', 'SABADO'].includes(value)) {
          esFilaEncabezados = true;
        }
      });

      // Si encontramos encabezados de días, es el inicio de una nueva semana
      if (esFilaEncabezados) {
        // Guardar la semana anterior si existe
        if (semanaActual && semanaActual.dias.length > 0) {
          calendario.semanas.push(semanaActual);
        }

        // Crear nueva semana
        semanaActual = { dias: [] };
        filaEncabezadoDias = rowIndex;

        // Crear estructura de días para esta semana
        // La estructura es: DÍA (col impar), NÚMERO (col par)
        // Ej: DOMINGO (A), 2 (B), LUNES (C), 3 (D), etc.
        // Los proyectos de cada día están en AMBAS columnas (nombre y número)
        // IMPORTANTE: Siempre agregamos 7 días para mantener la estructura visual
        const diasSemana = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SÁBADO', 'SABADO'];
        let diaIndex = 0;

        for (let colIndex = 0; colIndex < cells.length - 1 && diaIndex < 7; colIndex += 2) {
          const cellDia = cells[colIndex];
          const cellNumero = cells[colIndex + 1];

          const nombreDia = (cellDia?.formattedValue || '').toUpperCase();
          const numeroDia = cellNumero?.formattedValue || '';

          // Si encontramos un nombre de día válido, lo agregamos
          if (diasSemana.includes(nombreDia)) {
            // Parsear el número, permitiendo null si no es un número válido
            let numero = null;
            if (numeroDia && numeroDia.trim() !== '') {
              const parsedNum = parseInt(numeroDia);
              if (!isNaN(parsedNum) && numeroDia.length <= 2) {
                numero = parsedNum;
              }
            }

            semanaActual.dias.push({
              nombre: nombreDia.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
              numero: numero,
              proyectos: [],
              columnas: [colIndex, colIndex + 1] // El día ocupa 2 columnas
            });

            diaIndex++;
          }
        }

        // Resolver a qué mes pertenece cada día de la semana (semanas cruzadas).
        // Convención del sheet: la 1ª semana de una pestaña puede arrastrar la
        // cola del mes anterior (ej. JULIO empieza 28,29,30,1,2..). Detectamos el
        // punto donde el número de día decrece = frontera entre dos meses.
        const esPrimeraSemana = calendario.semanas.length === 0;
        const numerosSemana = semanaActual.dias.map(d => d.numero);
        let dropIdx = -1;
        for (let k = 1; k < numerosSemana.length; k++) {
          if (numerosSemana[k] != null && numerosSemana[k - 1] != null && numerosSemana[k] < numerosSemana[k - 1]) {
            dropIdx = k;
            break;
          }
        }
        semanaActual.dias.forEach((d, idx) => {
          let offset = 0;
          if (dropIdx !== -1) {
            // Antes de la frontera en la 1ª semana = mes anterior.
            // Desde la frontera en otras semanas = mes siguiente (cola del mes).
            if (esPrimeraSemana && idx < dropIdx) offset = -1;
            else if (!esPrimeraSemana && idx >= dropIdx) offset = 1;
          }
          d.monthOffset = offset;
        });
      }
      // Si no es fila de encabezados y tenemos una semana activa, buscar proyectos
      else if (semanaActual && rowIndex > filaEncabezadoDias) {
        // Procesar por día, agrupando columnas pares (proyecto) con impares (hora)
        semanaActual.dias.forEach(dia => {
          const [colProyecto, colHora] = dia.columnas;

          // Obtener celdas del proyecto y la hora
          const cellProyecto = cells[colProyecto];
          const cellHora = cells[colHora];

          const nombreProyecto = cellProyecto?.formattedValue || '';
          const hora = cellHora?.formattedValue || '';
          const backgroundColorProyecto = cellProyecto?.effectiveFormat?.backgroundColor;
          const backgroundColorHora = cellHora?.effectiveFormat?.backgroundColor;

          // Solo procesar si hay un nombre de proyecto válido
          if (nombreProyecto && nombreProyecto.length > 2) {
            // Ignorar encabezados repetidos (días de la semana y meses)
            const textosSistema = [
              'DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SÁBADO', 'SABADO',
              'ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
              'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'
            ];
            if (textosSistema.includes(nombreProyecto.toUpperCase())) {
              return;
            }

            const tipoProyecto = getTipoProyectoFromColor(backgroundColorProyecto);
            const equipoHora = getEquipoFromColor(backgroundColorHora);

            // El rango leído arranca en A6, así que rowIndex 0 = fila 6 de la hoja
            const filaHoja = rowIndex + 6;
            const comentarioCelda =
              comentariosHoja[`${letraColumna(colHora)}${filaHoja}`] ||
              comentariosHoja[`${letraColumna(colProyecto)}${filaHoja}`] ||
              null;

            // Parsear el proyecto (formato: "NOMBRE / CLIENTE" o "NOMBRE"). Todo lo que va después
            // de la primera diagonal se queda en `cliente`: con solo la segunda parte se perdía la
            // tercera, que es donde dice de qué es la cita. "CLIENTE M/MTO/ RETIRO" quedaba
            // como MTO y el retiro contaba como instalación; "CLIENTE E / GTIA / CIMENTACIÓN"
            // quedaba como GTIA y a ENCARGADO A se le preguntó por una cimentación (5-nov-2026).
            const partes = nombreProyecto.split('/').map(p => p.trim());
            const nombre = partes[0];
            const cliente = partes.length > 1 ? partes.slice(1).filter(Boolean).join(' / ') || null : null;

            // Resolver la fecha real (YYYY-MM-DD) según el mes al que pertenece
            // el día (considerando semanas cruzadas entre meses).
            let fechaISO = null;
            let mesResuelto = tabMonthIndex;
            let anioResuelto = baseYear;
            if (dia.numero != null && tabMonthIndex >= 0) {
              mesResuelto = tabMonthIndex + (dia.monthOffset || 0);
              if (mesResuelto < 0) { mesResuelto = 11; anioResuelto -= 1; }
              else if (mesResuelto > 11) { mesResuelto = 0; anioResuelto += 1; }
              fechaISO = `${anioResuelto}-${String(mesResuelto + 1).padStart(2, '0')}-${String(dia.numero).padStart(2, '0')}`;
            }

            const proyecto = {
              nombre: nombre,
              cliente: cliente,
              hora: hora && hora.trim() !== '' ? hora : null,
              tipoProyecto: tipoProyecto,
              equipoHora: equipoHora,
              fecha: fechaISO,
              mesIndex: fechaISO ? mesResuelto : null,
              anio: fechaISO ? anioResuelto : null,
              color: backgroundColorProyecto ? {
                red: Math.round((backgroundColorProyecto.red || 0) * 255),
                green: Math.round((backgroundColorProyecto.green || 0) * 255),
                blue: Math.round((backgroundColorProyecto.blue || 0) * 255)
              } : null,
              colorHora: backgroundColorHora ? {
                red: Math.round((backgroundColorHora.red || 0) * 255),
                green: Math.round((backgroundColorHora.green || 0) * 255),
                blue: Math.round((backgroundColorHora.blue || 0) * 255)
              } : null,
              dia: dia.numero,
              nombreDia: dia.nombre,
              // Comentario de la celda: cuando la hora se marca en rojo (FALLA)
              // ahí se escribe el motivo por el que hay que reprogramar.
              nota: comentarioCelda?.texto || cellHora?.note || cellProyecto?.note || null,
              notaResuelta: comentarioCelda?.resuelto || false
            };

            dia.proyectos.push(proyecto);
            calendario.proyectos.push(proyecto);
          }
        });
      }
    }

    // Agregar la última semana si existe
    if (semanaActual && semanaActual.dias.length > 0) {
      calendario.semanas.push(semanaActual);
    }

    // Limpiar el campo 'columnas' de los días antes de devolver
    calendario.semanas.forEach(semana => {
      semana.dias.forEach(dia => {
        delete dia.columnas;
        delete dia.monthOffset;
      });
    });

    const resultado = {
      success: true,
      data: calendario,
      ultimaActualizacion: new Date().toISOString()
    };
    cacheCalendario.set(claveCache, { t: Date.now(), valor: resultado });
    return resultado;

  } catch (error) {
    console.error('❌ Error al leer calendario:', error);

    // Error específico cuando no se encuentra la pestaña del mes
    if (error.message && error.message.includes('Unable to parse range')) {
      throw new Error(`La pestaña "${mes}" no existe en el Google Sheet. Verifica que exista una pestaña con este nombre exacto.`);
    }

    throw new Error(`Error al leer calendario del mes ${mes}: ${error.message}`);
  }
};

/**
 * Obtener proyectos de un día específico
 */
export const obtenerProyectosDia = async (mes, dia, anio = anioDeHoy()) => {
  try {
    const calendario = await leerCalendarioMes(mes, anio);

    const proyectosDia = calendario.data.proyectos.filter(p => p.dia === parseInt(dia));

    return {
      success: true,
      data: {
        dia: parseInt(dia),
        mes: mes,
        proyectos: proyectosDia,
        total: proyectosDia.length
      }
    };
  } catch (error) {
    console.error('Error al obtener proyectos del día:', error);
    throw error;
  }
};

/**
 * Obtener distribución de equipos del día actual
 * Busca dinámicamente la tabla de distribución en las columnas P-Z
 * La tabla puede estar desde la fila 7 hacia abajo y siempre ocupa 10 filas
 */
export const obtenerDistribucionEquipos = async (mes = 'NOVIEMBRE', anio = anioDeHoy()) => {
  // Etapa T: la tabla de equipos del mes de la agenda sale de la MISMA respuesta de la puerta (caché de 60 s por mes).
  // Sin tabla en la agenda: la respuesta de hoy cuando no se halla la tabla, con su aviso (nunca un error).
  const agenda = agendaDelMes(mes, Number(anio) || anioDeHoy());
  if (agenda === 'operacion') return equiposComoHoja(await mesDeOperacionOError(mes, Number(anio) || anioDeHoy()));
  if (agenda === 'fuera') return { success: true, data: { equipos: [], total: 0 }, sinLibro: true, warning: avisoFueraDeLaVentana() };
  const spreadsheetId = libroDelAnio(Number(anio) || anioDeHoy());
  if (!spreadsheetId) {
    avisarSinConfigurar('calendario', Number(anio) || anioDeHoy());
    return { success: true, data: { equipos: [], total: 0 }, sinLibro: true, warning: `El CALENDARIO de ${Number(anio) || anioDeHoy()} no está configurado` };
  }
  try {
    const sheets = await authenticate();

    // Leer un rango amplio desde la fila 7 hacia abajo, columnas P-Z
    // Buscamos hasta la fila 100 para asegurar que capturamos la tabla donde esté
    const rangeCompleto = `${mes}!P7:Z100`;

    const response = await sheets.spreadsheets.get({
      spreadsheetId,
      ranges: [rangeCompleto],
      includeGridData: true,
    });

    const sheetData = response.data.sheets[0];
    const rowData = sheetData.data[0].rowData || [];

    // Buscar la fila que contiene los nombres de equipos
    // Esta fila se identifica porque tiene:
    // 1. Múltiples celdas con texto (nombres de equipos)
    // 2. Celdas con colores de fondo (azul, verde, gris, naranja, morado, etc.)
    let filaInicioTabla = -1;

    for (let rowIndex = 0; rowIndex < rowData.length; rowIndex++) {
      const cells = rowData[rowIndex].values || [];

      // Contar cuántas celdas tienen texto y color
      let celdasConTextoYColor = 0;
      let celdasConTexto = 0;

      for (let colIndex = 0; colIndex < cells.length; colIndex++) {
        const cell = cells[colIndex];
        const texto = cell?.formattedValue || '';
        const backgroundColor = cell?.effectiveFormat?.backgroundColor;

        if (texto && texto.trim() !== '' && texto.length > 2) {
          celdasConTexto++;

          // Si tiene color de fondo (no es blanco), es probable que sea un nombre de equipo
          if (backgroundColor) {
            const { red = 1, green = 1, blue = 1 } = backgroundColor;
            const esBlanco = red > 0.99 && green > 0.99 && blue > 0.99;

            if (!esBlanco) {
              celdasConTextoYColor++;
            }
          }
        }
      }

      // Si encontramos al menos 3 celdas con texto y color, es probable que sea la fila de nombres de equipos
      if (celdasConTextoYColor >= 3 || (celdasConTexto >= 4 && celdasConTextoYColor >= 2)) {
        filaInicioTabla = rowIndex;
        break;
      }
    }

    // Si no encontramos la tabla, devolver vacío con información de depuración
    if (filaInicioTabla === -1) {
      console.warn(`⚠️ No se encontró la tabla de distribución de equipos para el mes: ${mes}`);
      console.warn('📍 Se buscó en el rango P7:Z100');
      console.warn('💡 Verifica que la hoja de Google Sheets tenga una pestaña con el nombre del mes y la estructura esperada');
      return {
        success: true,
        data: {
          equipos: [],
          total: 0
        },
        warning: 'No se encontró la tabla de distribución de equipos en el rango especificado'
      };
    }

    // Leer las 10 filas a partir de la fila encontrada
    console.log(`✅ Tabla de distribución encontrada en fila ${filaInicioTabla + 7} del mes ${mes}`);
    const filaFin = Math.min(filaInicioTabla + 10, rowData.length);
    const filasTabla = rowData.slice(filaInicioTabla, filaFin);

    const equipos = [];

    // La estructura es:
    // Fila 0: Categorías/Áreas (INSTALACION, TALLER, etc.) - IGNORAR
    // Fila 1: Nombres reales de equipos (EQUIPO I, EQUIPO II, MANUFACTURA, etc.) - USAR
    // Filas 2-9: Integrantes de cada equipo

    if (filasTabla.length >= 2) {
      // Leer la SEGUNDA fila (índice 1) que contiene los nombres de equipos
      const filaNombresEquipos = filasTabla[1].values || [];

      // Estructura de columnas:
      // P (índice 0) = RESPONSABLE o encabezado (ignorar)
      // Q (índice 1) = Equipo 1 (EQUIPO I)
      // R (índice 2) = Equipo 2 (EQUIPO II)
      // S (índice 3) = Equipo 3 (EQUIPO III)
      // T (índice 4) = Equipo 4 (EQUIPO IV)
      // U (índice 5) = Equipo 5 (EQUIPO V)
      // V (índice 6) = Manufactura
      // W (índice 7) = Herrería
      // X (índice 8) = Pintura
      // Y (índice 9) = Almacén
      // Z (índice 10) = Faltas (ignorar)

      // Procesar solo las columnas Q-Y (índices 1-9)
      for (let colIndex = 1; colIndex <= 9 && colIndex < filaNombresEquipos.length; colIndex++) {
        const cellNombre = filaNombresEquipos[colIndex];
        const nombreEquipo = cellNombre?.formattedValue || '';
        const backgroundColor = cellNombre?.effectiveFormat?.backgroundColor;

        // Solo procesar si hay nombre de equipo
        if (nombreEquipo && nombreEquipo.trim() !== '') {
          const integrantes = [];

          // Leer las filas siguientes (integrantes) - empezar desde fila 2 (índice 2)
          for (let rowIndex = 2; rowIndex < filasTabla.length; rowIndex++) {
            const filaActual = filasTabla[rowIndex].values || [];
            const cellIntegrante = filaActual[colIndex];
            const nombreIntegrante = cellIntegrante?.formattedValue || '';

            // Agregar integrante si tiene nombre
            if (nombreIntegrante && nombreIntegrante.trim() !== '') {
              integrantes.push(nombreIntegrante.trim());
            }
          }

          // Solo agregar el equipo si tiene al menos un integrante
          if (integrantes.length > 0) {
            const equipo = {
              nombre: nombreEquipo.trim(),
              responsable: integrantes[0] || null, // El primer integrante es el responsable
              integrantes: integrantes,
              totalIntegrantes: integrantes.length,
              color: backgroundColor ? {
                red: Math.round((backgroundColor.red || 0) * 255),
                green: Math.round((backgroundColor.green || 0) * 255),
                blue: Math.round((backgroundColor.blue || 0) * 255)
              } : null,
              tipoEquipo: getEquipoFromColor(backgroundColor)
            };

            equipos.push(equipo);
          }
        }
      }
    }

    return {
      success: true,
      data: {
        equipos: equipos,
        total: equipos.length,
        filaEncontrada: filaInicioTabla + 7 // +7 porque empezamos desde la fila 7
      }
    };
  } catch (error) {
    console.error('❌ Error al obtener distribución de equipos:', error);

    // Error específico cuando no se encuentra la pestaña del mes
    if (error.message && error.message.includes('Unable to parse range')) {
      throw new Error(`La pestaña "${mes}" no existe en el Google Sheet. Verifica que exista una pestaña con este nombre exacto.`);
    }

    throw new Error(`Error al obtener distribución de equipos del mes ${mes}: ${error.message}`);
  }
};

/**
 * Leer anuncios desde el calendario buscando la palabra "ANUNCIOS"
 * Los anuncios están siempre en columnas W, X, Y, Z
 * La función busca la palabra "ANUNCIOS" y lee las filas siguientes
 * @param {string} mes - Nombre del mes (ENERO, FEBRERO, etc.)
 * @returns {Promise<Object>} - Lista de anuncios del calendario
 */
export const leerAnunciosCalendario = async (mes, anio = anioDeHoy()) => {
  // Etapa T: los anuncios del mes de la agenda salen de la misma respuesta de la puerta. Fuera de la ventana, como un año
  // sin libro: se lanza (no hay de dónde leer y una lista vacía apagaría los anuncios de hoy).
  const agenda = agendaDelMes(mes, Number(anio) || anioDeHoy());
  if (agenda === 'operacion') return anunciosComoHoja(await mesDeOperacionOError(mes, Number(anio) || anioDeHoy()));
  if (agenda === 'fuera') throw new Error(avisoFueraDeLaVentana());
  // Sin libro de ese año no hay de dónde leer: se lanza (quien llama ya lo trata como un error de lectura y no apaga los
  // anuncios de hoy, que es lo que haría con una lista vacía).
  const spreadsheetId = libroDelAnio(Number(anio) || anioDeHoy());
  if (!spreadsheetId) {
    avisarSinConfigurar('calendario', Number(anio) || anioDeHoy());
    throw new Error(`El CALENDARIO de ${Number(anio) || anioDeHoy()} no está configurado (TALLER_CALENDARIO_POR_ANIO)`);
  }
  try {
    console.log(`📢 Buscando anuncios del mes: ${mes}`);

    const sheets = await authenticate();

    // Leer un rango amplio de columnas W:Z (filas 1 a 100)
    const range = `${mes}!W1:Z100`;

    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: range,
    });

    const rows = response.data.values || [];

    if (rows.length === 0) {
      console.log('⚠️ No se encontraron datos en las columnas W:Z');
      return {
        success: true,
        data: {
          anuncios: [],
          total: 0
        }
      };
    }

    // Buscar la fila que contiene "ANUNCIOS"
    let filaAnuncios = -1;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row && row.length > 0) {
        // Buscar "ANUNCIOS" en cualquier celda de la fila
        const contieneAnuncios = row.some(cell =>
          cell && cell.toString().toUpperCase().includes('ANUNCIOS')
        );
        if (contieneAnuncios) {
          filaAnuncios = i;
          console.log(`✅ Palabra "ANUNCIOS" encontrada en fila ${i + 1}`);
          break;
        }
      }
    }

    if (filaAnuncios === -1) {
      console.log('⚠️ No se encontró la palabra "ANUNCIOS" en las columnas W:Z');
      return {
        success: true,
        data: {
          anuncios: [],
          total: 0
        },
        warning: 'No se encontró la palabra "ANUNCIOS" en el calendario'
      };
    }

    // Leer las filas siguientes a "ANUNCIOS" (hasta encontrar una fila vacía o máximo 10 filas)
    const anuncios = [];
    for (let i = filaAnuncios + 1; i < rows.length && i < filaAnuncios + 11; i++) {
      const row = rows[i];

      // Si la fila está vacía o la primera celda está vacía, dejamos de leer
      if (!row || row.length === 0 || !row[0] || row[0].toString().trim() === '') {
        break;
      }

      anuncios.push({
        numero: anuncios.length + 1,
        textoAnuncio: row[0] || '', // Columna W
        proyecto: row[1] || '',     // Columna X
        equipo: row[2] || '',       // Columna Y
        categoria: row[3] || ''     // Columna Z
      });
    }

    console.log(`✅ Anuncios encontrados: ${anuncios.length}`);
    anuncios.forEach((a, i) => {
      console.log(`   ${i + 1}. "${a.textoAnuncio}" - ${a.proyecto || 'Sin proyecto'}`);
    });

    return {
      success: true,
      data: {
        anuncios: anuncios,
        total: anuncios.length,
        filaEncontrada: filaAnuncios + 1
      }
    };

  } catch (error) {
    console.error('❌ Error al leer anuncios del calendario:', error);

    if (error.message && error.message.includes('Unable to parse range')) {
      throw new Error(`La pestaña "${mes}" no existe en el Google Sheet`);
    }

    throw new Error(`Error al leer anuncios del calendario: ${error.message}`);
  }
};

export default {
  leerCalendarioMes,
  obtenerProyectosDia,
  obtenerDistribucionEquipos,
  leerAnunciosCalendario
};
