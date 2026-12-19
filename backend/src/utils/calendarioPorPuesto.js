/**
 * 18-dic-2026 · Quién ve qué en el calendario (lo pidió el dueño). Nadie edita desde Planta; aquí se decide qué sale del
 * servidor, para que no dependa de lo que la pantalla esconda:
 *   administración, almacén y compras   todo, como Dirección y Oficina;
 *   encargado                           las citas de su equipo y su propio equipo;
 *   diseño                              el calendario, sin la distribución de equipos;
 *   los demás (ventas incluido)         nada: los asesores ven sus proyectos en Ventas.
 * Las rutas públicas (las TV y los otros sistemas) no traen usuario y no cambian.
 */
import { MESES } from './aniosTaller.js';

const COMPLETO = new Set(['administrador', 'almacen', 'compras']);
const clave = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
const palabras = (t) => clave(t).split(/[^A-Z0-9]+/).filter(Boolean);
const equipoDe = (e) => clave(e?.tipoEquipo || e?.nombre);

/**
 * El equipo de un encargado: el renglón de la distribución donde va de responsable. La hoja lo trae con su apodo («GERAS»),
 * que es como empieza su correo; si no, por una palabra de su nombre. Si no hay exactamente uno, null (no se adivina).
 */
export const equipoDelEncargado = (usuario, equipos = []) => {
  const correo = clave(String(usuario?.email || '').split('@')[0]);
  const nombre = palabras(usuario?.nombre);
  const unico = (coincide) => {
    const xs = equipos.filter((e) => coincide(palabras(e.responsable || e.integrantes?.[0]).join(' ')));
    return xs.length === 1 ? xs[0] : null;
  };
  return unico((r) => !!r && r === correo) || unico((r) => !!r && nombre.includes(r));
};

const vacio = (resultado, aviso) => ({
  ...resultado,
  data: {
    ...resultado.data,
    ...(resultado.data?.semanas ? { semanas: resultado.data.semanas.map((s) => ({ ...s, dias: s.dias.map((d) => ({ ...d, proyectos: [] })) })) } : {}),
    ...(resultado.data?.proyectos ? { proyectos: [] } : {}),
    ...(resultado.data?.equipos ? { equipos: [] } : {}),
    ...('total' in (resultado.data || {}) ? { total: 0 } : {}),
    alcance: 'nada', aviso,
  },
});

const esAsueto = (p) => clave(p?.nombre).includes('ASUETO');

/**
 * La respuesta del calendario o de la distribución, recortada a lo que le toca a quien la pide.
 * `leerEquipos(mes, anio)` da la distribución; un mes que aún no la tiene usa la del mes anterior, igual que la pantalla.
 */
export const calendarioParaQuienPide = async (req, resultado, { mes, anio, leerEquipos }) => {
  const usuario = req?.usuario;
  if (!usuario || COMPLETO.has(usuario.rol) || !resultado?.data) return resultado;
  const { data } = resultado;
  if (usuario.rol === 'diseñador') {
    return { ...resultado, data: { ...data, ...(data.equipos ? { equipos: [], total: 0 } : {}), alcance: 'calendario' } };
  }
  if (usuario.rol !== 'encargado') {
    return vacio(resultado, usuario.rol === 'ventas' ? 'Tus proyectos están en el calendario de Ventas.' : 'Tu cuenta no tiene calendario.');
  }
  let equipos = data.equipos;
  if (!equipos?.length) equipos = (await leerEquipos(mes, anio))?.data?.equipos;
  if (!equipos?.length) {
    const i = MESES.indexOf(clave(mes));
    equipos = (await leerEquipos(MESES[(i + 11) % 12], i === 0 ? anio - 1 : anio))?.data?.equipos;
  }
  const mio = equipoDelEncargado(usuario, equipos || []);
  if (!mio) return vacio(resultado, 'No encontramos tu equipo en la distribución de este mes. Avísale a Oficina.');
  const suyo = equipoDe(mio);
  const ver = (p) => clave(p.equipoHora) === suyo || esAsueto(p);
  const proyectos = data.proyectos?.filter(ver);
  return {
    ...resultado,
    data: {
      ...data,
      ...(data.semanas ? { semanas: data.semanas.map((s) => ({ ...s, dias: s.dias.map((d) => ({ ...d, proyectos: (d.proyectos || []).filter(ver) })) })) } : {}),
      ...(proyectos ? { proyectos } : {}),
      ...(data.equipos ? { equipos: data.equipos.filter((e) => e === mio) } : {}),
      ...('total' in data ? { total: proyectos ? proyectos.length : 1 } : {}),
      alcance: 'equipo', equipo: suyo,
    },
  };
};
