/**
 * 23-dic-2026 (el dueño: «deben de salir las miniaturas en los tickets») · En el panel de Dirección, Diseño e ingeniería:
 * las órdenes de salida (tickets) en miniatura, las de todas las obras y las de un proyecto. La imagen sale del MISMO
 * PDF del ticket que se sube a Drive (utils/ticketPDF.js), armado aquí desde la orden: sale aunque el ticket no esté en
 * Drive. Solo lee; nada se guarda en disco (las imágenes quedan un rato en memoria).
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database.js';
import { palabrasObra } from '../routes/sistemas/salidas.js';

const clave = (t) => [...palabrasObra(t)].sort().join(' ');
const cache = new Map(); // `${id}|${modo}` → { datos, paginas }

/** Folios de los tickets que ya están en la carpeta de esa obra («Ticket-PED-051226-0340-01.pdf»). */
async function foliosDeCarpeta(proyecto, db) {
  const filas = await db.query('SELECT archivos_ticket FROM produccion_proyectos WHERE nombre = :proyecto',
    { replacements: { proyecto }, type: QueryTypes.SELECT });
  return new Set(filas.flatMap((f) => (Array.isArray(f.archivos_ticket) ? f.archivos_ticket : []))
    .map((a) => /PED-\d{6}-\d{4}-\d+/i.exec(a?.nombre || '')?.[0].toUpperCase()).filter(Boolean));
}

/** Los tickets de obra más recientes; con `proyecto`, solo los de esa obra: mismo nombre o (24-dic-2026) su PDF está en la
 *  carpeta de la obra, porque el ticket puede traer el nombre escrito distinto (caso VILLASANTE & FREYMAN). `db` para las pruebas. */
export async function ticketsRecientes({ proyecto = null, limite = 30 } = {}, db = sequelize) {
  const filas = await db.query(`SELECT m.id, m.ticket_id AS folio, m.proyecto, m.created_at AS fecha, m.estado,
        COALESCE(SUM(d.cantidad), 0)::float AS piezas, COUNT(d.id)::int AS renglones
      FROM movimientos m LEFT JOIN detalle_movimientos d ON d.movimiento_id = m.id
     WHERE m.tipo = 'pedido' AND m.ticket_id IS NOT NULL AND m.estado NOT IN ('cancelado', 'rechazado')
       AND m.created_at > NOW() - INTERVAL '18 months' ${proyecto ? '' : "AND m.tipo_pedido = 'proyecto'"}
     GROUP BY m.id ORDER BY m.created_at DESC LIMIT ${proyecto ? 3000 : Math.min(60, Math.max(1, limite))}`, { type: QueryTypes.SELECT });
  const suya = proyecto ? clave(proyecto) : null;
  const folios = proyecto ? await foliosDeCarpeta(proyecto, db) : new Set();
  return {
    tickets: filas.filter((t) => !suya || clave(t.proyecto) === suya || folios.has(String(t.folio).toUpperCase())).slice(0, Math.min(60, Math.max(1, limite)))
      .map((t) => ({ id: Number(t.id), folio: t.folio, proyecto: t.proyecto ?? null, fecha: new Date(t.fecha).toISOString(), estado: t.estado, piezas: Number(t.piezas), renglones: Number(t.renglones) })),
  };
}

/** El ticket como JPEG: miniatura (la parte de arriba) o vista (completo). null si no existe. `s` para las pruebas. */
export async function paginaTicket({ id, modo = 'miniatura' }, s = {}) {
  const k = `${id}|${modo}`;
  if (cache.has(k)) return cache.get(k);
  const { cargarPedidoParaTicket } = s.cargar ? { cargarPedidoParaTicket: s.cargar } : await import('./ticketDrive.service.js');
  const pedido = await cargarPedidoParaTicket(Number(id));
  if (!pedido?.ticket_id) return null;
  const generar = s.generar || (await import('../utils/ticketPDF.js')).generarTicketPDF;
  const pdf = await generar(pedido);
  const { paginaPdf } = await import('./carpetaObraOficina.service.js');
  const mini = modo === 'miniatura';
  const r = await paginaPdf(pdf, { ancho: mini ? 360 : 900, calidad: mini ? 78 : 88, alto: mini ? 480 : null });
  if (!r) return null;
  cache.set(k, { datos: r.datos, paginas: 1 });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return cache.get(k);
}
