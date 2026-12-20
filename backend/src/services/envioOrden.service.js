/**
 * 20-dic-2026 (el dueño) · Órdenes de compra al proveedor por el WhatsApp de Oficina.
 *
 * Planta no tiene WhatsApp: deja la orden por mandar y Finanzas, que tiene la línea de Oficina, la toma y reporta.
 * Reglas:
 *   - Solas: al autorizarse, solo a los proveedores marcados y con teléfono; de lunes a viernes de 8 a 21 h (la regla del
 *     jefe para proveedores, 30-sep-2026). Con el botón salen en el momento.
 *   - Sin teléfono conectado no salen: a la media hora quedan «no salió» y se mandan con el botón. Así, al reconectar, no
 *     sale de golpe todo lo viejo.
 *   - Si se corta justo al mandarla no se sabe si salió: queda «por confirmar» y nunca se repite sola.
 *   - La orden se vuelve a revisar al tomarla: si ya se canceló o se rechazó, no sale.
 */
import { Op } from 'sequelize';
import { sequelize } from '../config/database.js';
import { Articulo, ArticuloProveedor, DetalleOrdenCompra, OrdenCompra, Proveedor } from '../models/index.js';
import { OrdenEnvio, ProveedorEnvio } from '../models/EnvioProveedor.js';

export const ESPERA_MS = 30 * 60000;
const CORTE_MS = 5 * 60000;
const ABIERTAS = ['enviada', 'parcial'];
const SIN_LINEA = 'El WhatsApp de Oficina no estaba conectado.';
const MX = 6 * 3600000; // México no cambia de horario

export const diezDigitos = (v) => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length === 10 || (d.startsWith('52') && d.length >= 12 && d.length <= 13) ? d.slice(-10) : null;
};

/** El momento en que ya se le puede escribir a un proveedor: lunes a viernes de 8 a 21 h de México. Pura. */
export function salirDesde(ahora = new Date()) {
  const d = new Date(ahora.getTime() - MX);
  const habil = () => d.getUTCDay() >= 1 && d.getUTCDay() <= 5;
  if (habil() && d.getUTCHours() >= 8 && d.getUTCHours() < 21) return ahora;
  if (!habil() || d.getUTCHours() >= 21) do d.setUTCDate(d.getUTCDate() + 1); while (!habil());
  d.setUTCHours(8, 0, 0, 0);
  return new Date(d.getTime() + MX);
}

/** Lo que se ve de un envío, aunque Finanzas no haya podido pasar a cerrarlo. Pura. */
export function envioVisible(e, ahora = Date.now()) {
  if (!e) return null;
  let { estado, error } = e;
  if (estado === 'pendiente' && ahora - new Date(e.salir_desde).getTime() > ESPERA_MS) [estado, error] = ['no_salio', SIN_LINEA];
  if (estado === 'enviando' && ahora - new Date(e.tomado_en).getTime() > CORTE_MS) estado = 'por_confirmar';
  return { estado, automatico: !!e.automatico, salir_desde: e.salir_desde, enviado_en: e.enviado_en || null, telefono: e.telefono || null,
    contacto: e.contacto || null, error: error || null };
}

/** El mensaje que acompaña al PDF. Sin importes. Pura. */
export function textoOrden(orden) {
  const nombre = String(orden.proveedor?.contacto || '').trim().split(/\s+/)[0];
  const cosas = orden.detalles.map((d) =>
    '• ' + [Number(d.cantidad_solicitada).toLocaleString('es-MX'), d.articulo?.unidad, d.articulo?.nombre].filter(Boolean).join(' '));
  return [
    `Buen día${nombre ? ' ' + nombre : ''}. Le comparto la orden de compra ${orden.ticket_id} de 3G:`,
    '',
    ...cosas.slice(0, 25),
    ...(cosas.length > 25 ? [`• y ${cosas.length - 25} más, en el PDF`] : []),
    '',
    '¿Me confirma de recibido y qué día la podemos tener? Gracias.',
  ].join('\n');
}

const incluir = [
  { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre', 'contacto', 'telefono'] },
  { model: DetalleOrdenCompra, as: 'detalles', attributes: ['id', 'cantidad_solicitada'],
    include: [{ model: Articulo, as: 'articulo', attributes: ['nombre', 'unidad'] }] },
];

/** Al autorizarse una orden. Nunca lanza: no puede estorbar la autorización. */
export async function encolarAutomatico(orden, ahora = new Date()) {
  try {
    if (!orden?.id) return false;
    const o = await OrdenCompra.findByPk(orden.id, { attributes: ['id', 'estado', 'proveedor_id'] });
    if (o?.estado !== 'enviada' || !o.proveedor_id) return false;
    const [marca, proveedor] = await Promise.all([
      ProveedorEnvio.findByPk(o.proveedor_id),
      Proveedor.findByPk(o.proveedor_id, { attributes: ['telefono'] }),
    ]);
    if (!marca?.automatico || !diezDigitos(proveedor?.telefono)) return false;
    const nueva = { automatico: true, estado: 'pendiente', salir_desde: salirDesde(ahora), quien: null, error: null, tomado_en: null };
    const [, creada] = await OrdenEnvio.findOrCreate({ where: { orden_id: o.id }, defaults: nueva });
    // Autorizada otra vez: solo vuelve a la fila la que nunca salió.
    if (!creada) await OrdenEnvio.update(nueva, { where: { orden_id: o.id, estado: { [Op.in]: ['pendiente', 'no_salio'] } } });
    return true;
  } catch (e) {
    console.error('No se pudo dejar la orden por mandar al proveedor:', e.message);
    return false;
  }
}

/** El botón «Enviar por WhatsApp». `otraVez` = ya se vio que salió (o quizá salió) y se quiere repetir. */
export async function pedirEnvio({ id, otraVez = false, usuario }) {
  return sequelize.transaction(async (transaction) => {
    const orden = await OrdenCompra.findByPk(id, { attributes: ['id', 'ticket_id', 'estado', 'proveedor_id'], transaction, lock: transaction.LOCK.UPDATE });
    if (!orden) return { status: 404, error: 'No encontré esa orden. Actualiza Compras.' };
    if (!ABIERTAS.includes(orden.estado)) return { status: 409, error: 'Solo se mandan órdenes autorizadas que todavía se esperan.' };
    const p = await Proveedor.findByPk(orden.proveedor_id, { attributes: ['nombre', 'telefono'], transaction });
    if (!diezDigitos(p?.telefono)) return { status: 422, error: `Falta el teléfono de ${p?.nombre || 'este proveedor'}. Ponlo en su ficha.` };
    const previo = await OrdenEnvio.findByPk(id, { transaction });
    const v = envioVisible(previo);
    const manual = { automatico: false, salir_desde: new Date(), estado: 'pendiente', error: null, tomado_en: null, quien: usuario?.nombre || 'Oficina' };
    if (v?.estado === 'enviando') return { status: 409, error: 'Esa orden está saliendo en este momento.' };
    if (v?.estado === 'pendiente' && !v.automatico) return { status: 409, error: 'Esa orden ya está por salir.' };
    if (v && ['enviado', 'por_confirmar'].includes(v.estado) && !otraVez)
      return { status: 409, error: 'Esa orden ya se mandó. Actualiza Compras para ver a quién.' };
    if (previo) await previo.update(manual, { transaction });
    else await OrdenEnvio.create({ orden_id: id, ...manual }, { transaction });
    return { success: true };
  });
}

/** Finanzas toma lo que ya puede salir. Cada orden se entrega una sola vez. */
export async function tomarEnvios({ lista = false, limite = 3, ahora = new Date(), pdf } = {}) {
  await OrdenEnvio.update({ estado: 'no_salio', error: SIN_LINEA },
    { where: { estado: 'pendiente', salir_desde: { [Op.lt]: new Date(ahora.getTime() - ESPERA_MS) } } });
  await OrdenEnvio.update({ estado: 'por_confirmar', error: 'Se cortó al mandarla.' },
    { where: { estado: 'enviando', tomado_en: { [Op.lt]: new Date(ahora.getTime() - CORTE_MS) } } });
  if (!lista) return [];
  const filas = await OrdenEnvio.findAll({ where: { estado: 'pendiente', salir_desde: { [Op.lte]: ahora } }, order: [['salir_desde', 'ASC']], limit: limite });
  const salen = [];
  for (const f of filas) {
    const noSale = (error) => OrdenEnvio.update({ estado: 'no_salio', error }, { where: { orden_id: f.orden_id, estado: 'pendiente' } });
    const orden = await OrdenCompra.findByPk(f.orden_id, { include: incluir });
    const telefono = diezDigitos(orden?.proveedor?.telefono);
    if (!orden || !ABIERTAS.includes(orden.estado)) { await noSale('La orden ya no está autorizada.'); continue; }
    if (!telefono) { await noSale('El proveedor ya no tiene teléfono.'); continue; }
    let archivo;
    try {
      archivo = (await pdf({ id: orden.id, folio: orden.ticket_id }))?.datos;
    } catch (e) { console.error('PDF de la orden por mandar:', e.message); }
    if (!archivo) { await noSale('No se pudo preparar el PDF.'); continue; }
    const contacto = String(orden.proveedor.contacto || '').slice(0, 100) || null;
    const [mia] = await OrdenEnvio.update({ estado: 'enviando', tomado_en: new Date(), telefono, contacto, error: null },
      { where: { orden_id: f.orden_id, estado: 'pendiente' } });
    if (mia !== 1) continue;
    salen.push({ id: orden.id, folio: orden.ticket_id, telefono, texto: textoOrden(orden), pdf: Buffer.from(archivo).toString('base64') });
  }
  return salen;
}

export async function resultadoEnvio({ id, ok, incierto, error }) {
  const estado = ok === true ? 'enviado' : incierto === true ? 'por_confirmar' : 'no_salio';
  const [n] = await OrdenEnvio.update(
    { estado, enviado_en: ok === true ? new Date() : null, error: ok === true ? null : String(error || 'No se pudo mandar.').slice(0, 300) },
    { where: { orden_id: id, estado: { [Op.in]: ['enviando', 'por_confirmar'] } } });
  return n === 1;
}

/** Nombre, teléfono y la marca de envío automático, desde la ficha del proveedor en Oficina. */
export async function guardarContacto({ id, contacto, telefono, automatico, usuario }) {
  const nombre = String(contacto ?? '').replace(/\s+/g, ' ').trim();
  const crudo = String(telefono ?? '').trim();
  const tel = crudo ? diezDigitos(crudo) : null;
  if (nombre.length > 100) return { status: 422, error: 'El nombre es de hasta 100 letras.' };
  if (crudo && !tel) return { status: 422, error: 'El teléfono debe tener 10 dígitos.' };
  if (automatico === true && !tel) return { status: 422, error: 'Para mandarle las órdenes solas hace falta su teléfono.' };
  return sequelize.transaction(async (transaction) => {
    const p = await Proveedor.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!p || !p.activo) return { status: 404, error: 'No encontré ese proveedor. Actualiza Compras.' };
    await p.update({ contacto: nombre || null, telefono: tel }, { transaction });
    await ProveedorEnvio.upsert({ proveedor_id: id, automatico: automatico === true, actualizado_por_id: usuario?.id || null }, { transaction });
    return { success: true };
  });
}

/** Todos sus artículos activos: los que lo tienen como principal y los que lo tienen en su lista de proveedores. */
export async function articulosDeProveedor(id) {
  const ligas = await ArticuloProveedor.findAll({ where: { proveedor_id: id }, attributes: ['articulo_id'], raw: true });
  return Articulo.findAll({
    where: { activo: true, [Op.or]: [{ proveedor_id: id }, { id: { [Op.in]: ligas.map((l) => l.articulo_id) } }] },
    attributes: ['id', 'nombre', 'sku', 'stock_actual', 'stock_minimo', 'unidad', 'proveedor_id'],
    order: [['nombre', 'ASC'], ['id', 'ASC']],
    raw: true,
  });
}

/** Marcas y envíos para Compras. Si algo falla, Compras abre sin ellos. */
export async function enviosDeCompras(ordenes = []) {
  try {
    const [marcas, envios] = await Promise.all([
      ProveedorEnvio.findAll({ where: { automatico: true }, attributes: ['proveedor_id'], raw: true }),
      ordenes.length ? OrdenEnvio.findAll({ where: { orden_id: { [Op.in]: ordenes } }, raw: true }) : [],
    ]);
    return { automaticos: new Set(marcas.map((m) => m.proveedor_id)), envios: new Map(envios.map((e) => [e.orden_id, envioVisible(e)])) };
  } catch (e) {
    console.error('Envíos a proveedores:', e.message);
    return { automaticos: new Set(), envios: new Map() };
  }
}
