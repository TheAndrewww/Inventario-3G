import { Op, col } from 'sequelize';
import { canalOficina } from './canalOficina.js';
import { Usuario, SolicitudCompra, Articulo, OrdenCompra, DetalleOrdenCompra, Proveedor } from './models/index.js';
import {
  crearOrdenDesdeSolicitudes,
  crearSolicitudCompraManual,
  obtenerHistorialRecepciones,
} from './controllers/ordenesCompra.controller.js';

const entero = (x) => Number.isSafeInteger(Number(x)) && Number(x) > 0;

const camposArticulo = ['id', 'nombre', 'sku', 'stock_actual', 'stock_minimo', 'unidad', 'proveedor_id'];
export async function inventarioOficina(b = {}, modelo = Articulo) {
  const where = { activo: true };
  if (b.bajo === true) where.stock_actual = { [Op.lte]: col('stock_minimo') };
  if (entero(b.proveedor)) where.proveedor_id = Number(b.proveedor);
  const q = String(b.q || '')
    .trim()
    .slice(0, 100);
  if (q) {
    const patron = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
    where[Op.or] = [{ nombre: { [Op.iLike]: patron } }, { sku: { [Op.iLike]: patron } }];
  }
  const pagina = entero(b.pagina) ? Math.min(Number(b.pagina), 1000000) : 1;
  const limite = 60;
  const { rows, count } = await modelo.findAndCountAll({
    where,
    attributes: camposArticulo,
    order: [
      ['nombre', 'ASC'],
      ['id', 'ASC'],
    ],
    limit: limite,
    offset: limite * (pagina - 1),
    raw: true,
  });
  return { articulos: rows, pagina, paginas: Math.ceil(count / limite), total: count };
}

// Para resolver los pendientes basta con las referencias de sus solicitudes y órdenes.
export async function comprasOficina() {
  const [proveedores, solicitudes, ordenes] = await Promise.all([
    Proveedor.findAll({
      where: { activo: true },
      attributes: ['id', 'nombre', 'contacto', 'telefono', 'email', 'ciudad'],
      order: [
        ['nombre', 'ASC'],
        ['id', 'ASC'],
      ],
    }),
    SolicitudCompra.findAll({
      where: { estado: 'pendiente' },
      attributes: [
        'id',
        'ticket_id',
        'articulo_id',
        'proveedor_id',
        'motivo',
        'cantidad_solicitada',
        'prioridad',
        'created_at',
      ],
      order: [['id', 'ASC']],
    }),
    OrdenCompra.findAll({
      where: {
        [Op.or]: [
          { estado: { [Op.in]: ['pendiente_aprobacion', 'enviada', 'parcial', 'borrador'] } },
          { created_at: { [Op.gte]: new Date(Date.now() - 90 * 86400000) } },
        ],
      },
      attributes: [
        'id',
        'ticket_id',
        'estado',
        'proveedor_id',
        'total_estimado',
        'observaciones',
        'fecha_envio',
        'fecha_recepcion',
        'fecha_llegada_estimada',
        'created_at',
      ],
      order: [['id', 'DESC']],
    }),
  ]);
  const detalles = await DetalleOrdenCompra.findAll({
    where: { orden_compra_id: ordenes.map((o) => o.id) },
    attributes: ['orden_compra_id', 'articulo_id', 'cantidad_solicitada', 'cantidad_recibida'],
    order: [['id', 'ASC']],
  });
  const ids = [...new Set([...solicitudes, ...detalles].map((x) => x.articulo_id).filter(Boolean))];
  const articulos = ids.length
    ? await Articulo.findAll({
        where: { id: { [Op.in]: ids } },
        attributes: ['id', 'nombre', 'proveedor_id'],
        order: [['id', 'ASC']],
        raw: true,
      })
    : [];
  return { articulos, proveedores, solicitudes, ordenes, detalles };
}

// Cada persona de Dirección conserva su propio usuario. Las dos cuentas de una
// misma persona pueden apuntar al mismo registro. Nunca aceptar el autor del formulario.
function vinculoDireccion(env, sub) {
  if (env.OFICINA_DIRECCION_USUARIOS === undefined)
    return { id: env.OFICINA_DIRECCION_ID, correo: env.OFICINA_DIRECCION_CORREO };
  try {
    const usuarios = JSON.parse(env.OFICINA_DIRECCION_USUARIOS);
    if (usuarios && Object.hasOwn(usuarios, sub)) return usuarios[sub];
  } catch {
    // Una configuración inválida no puede atribuir la compra a otra persona.
  }
  return null;
}

export function oficinaPlanta(
  env = process.env,
  servicios = {
    usuario: (id) =>
      Usuario.findOne({ where: { id, activo: true }, attributes: ['id', 'rol', 'nombre', 'email'] }),
    compras: comprasOficina,
    inventario: inventarioOficina,
    solicitud: crearSolicitudCompraManual,
    orden: crearOrdenDesdeSolicitudes,
    recepciones: obtenerHistorialRecepciones,
  }
) {
  return [
    ...canalOficina('PLANTA', env),
    async (req, res) => {
      try {
        // El canal ya comprobó las cuentas permitidas. Usar el id propio del autor y limitar siempre a Compras.
        const { sub } = res.locals.oficina;
        const direccion = sub !== env.OFICINA_SUB;
        const perfil = direccion
          ? vinculoDireccion(env, sub)
          : { id: env.OFICINA_USUARIO_ID, correo: env.OFICINA_CORREO };
        const id = Number(perfil?.id);
        const correo = typeof perfil?.correo === 'string' ? perfil.correo.trim().toLowerCase() : '';
        const u = entero(id) && (await servicios.usuario(id));
        if (
          !u ||
          u.rol !== (direccion ? 'administrador' : 'compras') ||
          !correo ||
          u.email?.trim().toLowerCase() !== correo
        )
          return res.status(403).json({ error: 'Falta vincular la cuenta de Oficina con Compras.' });
        req.usuario = { id: u.id, nombre: u.nombre, rol: 'compras' };
        const b = req.body;
        switch (res.locals.oficina.accion) {
          case 'compras':
            return res.json(await servicios.compras());
          case 'inventario':
            return res.json(await servicios.inventario(b));
          case 'recepciones':
            if (!entero(b.id)) break;
            req.params = { id: String(Number(b.id)) };
            return await servicios.recepciones(req, res);
          case 'solicitud':
            if (
              !entero(b.articulo_id) ||
              !(Number(b.cantidad_solicitada) > 0) ||
              !Number.isFinite(Number(b.cantidad_solicitada))
            )
              break;
            req.body = {
              articulo_id: Number(b.articulo_id),
              cantidad_solicitada: Number(b.cantidad_solicitada),
              prioridad: b.prioridad,
              motivo: String(b.motivo || '').slice(0, 500),
            };
            return await servicios.solicitud(req, res);
          case 'orden':
            if (
              !entero(b.proveedor_id) ||
              !Array.isArray(b.solicitudes_ids) ||
              !b.solicitudes_ids.length ||
              !b.solicitudes_ids.every(entero)
            )
              break;
            req.body = {
              solicitudes_ids: [...new Set(b.solicitudes_ids.map(Number))],
              proveedor_id: Number(b.proveedor_id),
              observaciones: String(b.observaciones || '').slice(0, 500),
              fecha_llegada_estimada: b.fecha_llegada_estimada || null,
            };
            return await servicios.orden(req, res);
        }
        return res.status(400).json({ error: 'Revisa los datos de la solicitud o la orden.' });
      } catch {
        return res.status(503).json({ error: 'No se pudo consultar Planta.' });
      }
    },
  ];
}
