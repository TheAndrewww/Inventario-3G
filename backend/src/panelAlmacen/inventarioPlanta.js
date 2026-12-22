/**
 * 22-dic-2026 (el dueño: «en el inventario, que la estructura y funcionamiento sea similar a la del inventario de Planta…
 * antes de este había otro que funcionaba mejor») · El inventario de Almacén y Taller funciona como el de Planta de antes
 * del rediseño: almacén → sección → Consumibles / Herramientas, con su detalle, entrada/salida, alta y edición de SKUs y
 * etiquetas. Aquí no se decide nada nuevo: cada escritura pasa por el mismo controlador de Planta con el usuario real, así
 * que valen las mismas reglas por rol (Almacén pide entrada/salida a Dirección salvo ajuste directo, sus SKUs nuevos van a
 * Nuevos registros, el stock y la ubicación los autoriza Dirección cuando aplica). Sin precios.
 */
import {
  Articulo, Almacen, Seccion, Categoria, Ubicacion, Proveedor, DetalleMovimiento, Movimiento, Usuario,
} from '../models/index.js';
import { createArticulo, updateArticulo, generarEtiquetasLote } from '../controllers/articulos.controller.js';
import { createMovimiento } from '../controllers/movimientos.controller.js';
import { crearSolicitud } from '../controllers/solicitudesCambio.controller.js';
import { esAjusteDirectoActivo, esEdicionAlmacenActiva } from '../controllers/configuracion.controller.js';
import { Rechazo } from './rechazo.js';

const num = (x) => (x == null ? null : Number(x));

// Corre un controlador de Express y devuelve su respuesta completa (JSON) o el archivo que manda.
async function correr(controlador, { params = {}, body = {}, usuario }) {
  let json = null, archivo = null;
  const res = {
    statusCode: 200, locals: {}, setHeader() {},
    status(n) { this.statusCode = n; return this; },
    json(r) { json = r; },
    send(b) { archivo = b; },
  };
  await controlador({ params, body, query: {}, usuario }, res);
  if (res.statusCode >= 500 || (!json && !archivo)) throw new Error('Sin respuesta de Planta');
  if (res.statusCode >= 400 || json?.success === false)
    throw new Rechazo(json?.message || json?.error || 'No se pudo completar.', res.statusCode >= 400 ? res.statusCode : 400);
  return json ?? archivo;
}

const LADO = 480;
const fotoGrande = (url) => {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com' || !u.pathname.includes('/image/upload/')) return null;
    u.pathname = u.pathname.replace('/image/upload/', `/image/upload/c_limit,w_${LADO},h_${LADO},f_jpg,q_75/`);
    u.search = '';
    return u.toString();
  } catch {
    return null;
  }
};
async function bajarFoto(url, traer = fetch) {
  const chica = fotoGrande(url);
  if (!chica) return null;
  try {
    const r = await traer(chica, { redirect: 'error', signal: AbortSignal.timeout(8000) });
    const tipo = r.headers.get('content-type') || '';
    if (!r.ok || !tipo.startsWith('image/')) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length <= 250_000 ? `data:${tipo.split(';')[0]};base64,${buf.toString('base64')}` : null;
  } catch {
    return null;
  }
}

const TIPOS_MOV = {
  retiro: 'Salida', devolucion: 'Devolución', ajuste_entrada: 'Ajuste (entrada)', ajuste_salida: 'Ajuste (salida)',
  transferencia: 'Transferencia', pedido: 'Pedido', entrada_orden_compra: 'Entrada por orden de compra',
};
const ENTRAN = new Set(['devolucion', 'ajuste_entrada', 'entrada_orden_compra']);

export const serviciosInventarioPlanta = {
  /** Todo lo que pinta el inventario: artículos activos (y los nuevos por autorizar) con sus catálogos y permisos. */
  async inventarioPlanta(usuario) {
    const [arts, almacenes, secciones, categorias, ubicaciones, proveedores, ajusteDirecto, edicionAbierta] = await Promise.all([
      Articulo.findAll({
        where: { activo: true },
        attributes: ['id', 'nombre', 'sku', 'codigo_ean13', 'codigo_tipo', 'descripcion', 'unidad', 'stock_actual', 'stock_minimo',
          'stock_maximo', 'es_herramienta', 'seccion_id', 'categoria_id', 'ubicacion_id', 'proveedor_id', 'pendiente_revision', 'imagen_url'],
        include: [{ association: 'ubicacion', attributes: ['id', 'codigo', 'almacen_id'] }],
        order: [['nombre', 'ASC'], ['id', 'ASC']],
      }),
      Almacen.findAll({ where: { activo: true }, attributes: ['id', 'nombre'], order: [['nombre', 'ASC']], raw: true }),
      Seccion.findAll({ where: { activo: true }, attributes: ['id', 'nombre', 'almacen_id'], order: [['nombre', 'ASC']], raw: true }),
      Categoria.findAll({ attributes: ['id', 'nombre', 'almacen_id'], order: [['nombre', 'ASC']], raw: true }),
      Ubicacion.findAll({ where: { activo: true }, attributes: ['id', 'codigo', 'almacen_id'], order: [['codigo', 'ASC']], raw: true }),
      Proveedor.findAll({ where: { activo: true }, attributes: ['id', 'nombre'], order: [['nombre', 'ASC']], raw: true }),
      esAjusteDirectoActivo(),
      esEdicionAlmacenActiva(),
    ]);
    return {
      articulos: arts.map((a) => ({
        id: a.id, nombre: a.nombre, sku: a.sku, codigo: a.codigo_ean13, codigo_tipo: a.codigo_tipo || 'EAN13',
        descripcion: a.descripcion || '', unidad: a.unidad, stock: Number(a.stock_actual), minimo: Number(a.stock_minimo),
        maximo: num(a.stock_maximo), herramienta: !!a.es_herramienta, almacen: a.ubicacion?.almacen_id ?? null,
        seccion: a.seccion_id, categoria: a.categoria_id, ubicacion: a.ubicacion_id, lugar: a.ubicacion?.codigo || '',
        proveedor: a.proveedor_id, nuevo: !!a.pendiente_revision, foto: !!a.imagen_url,
      })),
      almacenes, secciones, categorias, ubicaciones, proveedores,
      permisos: { rol: usuario.rol, ajusteDirecto: !!ajusteDirecto, edicionAbierta: !!edicionAbierta },
    };
  },

  /** Detalle del artículo: foto grande, proveedores y sus últimos movimientos. */
  async articuloPlanta(id) {
    const a = await Articulo.findByPk(id, {
      attributes: ['id', 'imagen_url'],
      include: [{ association: 'proveedores', attributes: ['id', 'nombre'], through: { attributes: ['es_preferido'] } }],
    }).catch(() => Articulo.findByPk(id, { attributes: ['id', 'imagen_url'] }));
    if (!a) throw new Rechazo('Ese artículo ya no existe.', 404);
    const [foto, detalles] = await Promise.all([
      bajarFoto(a.imagen_url),
      DetalleMovimiento.findAll({
        where: { articulo_id: id },
        attributes: ['id', 'cantidad', 'observaciones'],
        include: [{
          model: Movimiento, as: 'movimiento', attributes: ['tipo', 'fecha_hora', 'proyecto', 'estado'],
          include: [{ model: Usuario, as: 'usuario', attributes: ['nombre'] }],
        }],
        order: [['id', 'DESC']],
        limit: 12,
      }),
    ]);
    return {
      id: a.id,
      foto,
      proveedores: (a.proveedores || []).map((p) => ({ id: p.id, nombre: p.nombre, preferido: !!p.ArticuloProveedor?.es_preferido })),
      movimientos: detalles.map((d) => ({
        tipo: TIPOS_MOV[d.movimiento?.tipo] || d.movimiento?.tipo || 'Movimiento',
        entra: ENTRAN.has(d.movimiento?.tipo),
        cantidad: Number(d.cantidad),
        fecha: d.movimiento?.fecha_hora || null,
        quien: d.movimiento?.usuario?.nombre || '',
        proyecto: d.movimiento?.proyecto || '',
        nota: d.observaciones || '',
      })),
    };
  },

  /** Entrada o salida de un artículo, como los botones de Planta: Dirección ajusta; Almacén pide (o aplica si está abierto). */
  async ajustarStock({ operacion, articulo_id, cantidad, observaciones }, usuario) {
    if (usuario.rol === 'almacen') {
      const r = await correr(crearSolicitud, {
        usuario,
        body: { tipo: operacion === 'entrada' ? 'entrada_stock' : 'salida_stock', articulo_id, payload: { cantidad, observaciones: observaciones || null } },
      });
      return { aplicada: !!r.aplicada, mensaje: r.aplicada ? r.message : 'Se mandó a Dirección para que la autorice.' };
    }
    const a = await Articulo.findByPk(articulo_id, { attributes: ['id', 'nombre'] });
    if (!a) throw new Rechazo('Ese artículo ya no existe.', 404);
    await correr(createMovimiento, {
      usuario,
      body: {
        tipo: operacion === 'entrada' ? 'ajuste_entrada' : 'ajuste_salida',
        articulos: [{ articulo_id, cantidad, observaciones: observaciones || null }],
        observaciones: `${operacion === 'entrada' ? 'Entrada' : 'Salida'} de inventario: ${a.nombre}`,
      },
    });
    return { aplicada: true, mensaje: operacion === 'entrada' ? 'Entrada registrada.' : 'Salida registrada.' };
  },

  /** Alta (sin id) o cambio (con id) de un SKU por los controladores de Planta. */
  async guardarArticulo({ id, ...campos }, usuario) {
    // Como el formulario de Planta: Almacén sin «edición completa» solo pone (o cambia) el nombre y la descripción;
    // Dirección completa lo demás al autorizarlo en Nuevos registros.
    if (usuario.rol === 'almacen' && !(await esEdicionAlmacenActiva())) {
      const extra = Object.keys(campos).filter((k) => !['nombre', 'descripcion'].includes(k));
      if (extra.length) throw new Rechazo('Sin la edición completa, Almacén solo cambia el nombre y la descripción. Lo demás lo pone Dirección.', 403);
    }
    const r = id
      ? await correr(updateArticulo, { params: { id: String(id) }, body: campos, usuario })
      : await correr(createArticulo, { body: campos, usuario });
    const art = r.data?.articulo;
    return {
      id: art?.id ?? id,
      nuevo: !id,
      mensaje: id ? 'Cambios guardados.' : usuario.rol === 'almacen' ? 'SKU creado: queda en Nuevos registros para que Dirección lo autorice.' : 'SKU creado.',
    };
  },

  /** PDF de etiquetas (el mismo lote de Planta), incrustado. */
  async etiquetas(ids, usuario) {
    const pdf = await correr(generarEtiquetasLote, { body: { articulos_ids: ids }, usuario });
    if (!Buffer.isBuffer(pdf)) throw new Error('Sin PDF');
    return { pdf: pdf.toString('base64'), nombre: `etiquetas-${ids.length}.pdf` };
  },
};

export const _prueba = { fotoGrande };
