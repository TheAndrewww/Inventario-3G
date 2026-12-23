import { Op, col } from 'sequelize';
import { canalOficina } from './canalOficina.js';
import {
  Usuario,
  SolicitudCompra,
  Articulo,
  ArticuloProveedor,
  Categoria,
  OrdenCompra,
  DetalleOrdenCompra,
  Proveedor,
} from './models/index.js';
import {
  crearOrdenDesdeSolicitudes,
  crearSolicitudCompraManual,
  obtenerHistorialRecepciones,
} from './controllers/ordenesCompra.controller.js';
import { posponerSolicitud } from './services/noPorAhora.service.js';
import { cancelarDesdeOficina } from './services/cancelarOficina.service.js';
import { cerrarDesdeOficina } from './services/cerrarOrdenOficina.service.js';
import { editarOrdenDesdeOficina } from './services/editarOrdenOficina.service.js';
import { recibirDesdeOficina } from './services/recibirOficina.service.js';
import { articulosDeProveedor, enviosDeCompras, guardarContacto, pedirEnvio } from './services/envioOrden.service.js';
import { miniaturasArticulos } from './services/miniaturas.service.js';

const entero = (x) => Number.isSafeInteger(Number(x)) && Number(x) > 0;

const camposArticulo = ['id', 'nombre', 'sku', 'stock_actual', 'stock_minimo', 'unidad', 'proveedor_id'];

// 20-dic-2026 (el dueño) · Stock bajo completo, para quitar clases (herramienta, tornillos…), filtrar por proveedor
// e imprimir. Muchos artículos no tienen proveedor principal y sí en su lista de proveedores: cuentan los dos.
// `todos`: el inventario entero (son unos cientos), para buscar y filtrar sin páginas.
export async function stockBajoOficina({ articulos = Articulo, categorias = Categoria, enlaces = ArticuloProveedor, todos = false } = {}) {
  const filas = await articulos.findAll({
    where: { activo: true, ...(todos ? {} : { stock_actual: { [Op.lte]: col('stock_minimo') } }) },
    attributes: [...camposArticulo, 'categoria_id', 'es_herramienta'],
    order: [
      ['nombre', 'ASC'],
      ['id', 'ASC'],
    ],
    raw: true,
  });
  const [cats, ligas] = filas.length
    ? await Promise.all([
        categorias.findAll({ attributes: ['id', 'nombre'], raw: true }),
        enlaces.findAll({
          where: { articulo_id: { [Op.in]: filas.map((a) => a.id) } },
          attributes: ['articulo_id', 'proveedor_id'],
          order: [
            ['es_preferido', 'DESC'],
            ['id', 'ASC'],
          ],
          raw: true,
        }),
      ])
    : [[], []];
  const nombre = new Map(cats.map((c) => [c.id, c.nombre]));
  const deArticulo = new Map();
  for (const l of ligas) deArticulo.set(l.articulo_id, [...(deArticulo.get(l.articulo_id) || []), l.proveedor_id]);
  return {
    articulos: filas.map(({ categoria_id, es_herramienta, ...a }) => ({
      ...a,
      clase: es_herramienta ? 'HERRAMIENTA' : nombre.get(categoria_id) || 'SIN CATEGORÍA',
      proveedores: [...new Set([a.proveedor_id, ...(deArticulo.get(a.id) || [])].filter(Boolean))],
    })),
    pagina: 1,
    paginas: filas.length ? 1 : 0,
    total: filas.length,
  };
}

// 23-dic-2026 · Buscar el texto literal en todas las listas, incluso si contiene % o _.
export const patronBusqueda = (q) => '%' + q.replace(/[\\%_]/g, '\\$&') + '%';

// 23-dic-2026 · El servidor elige columnas y tamaño de página. Oficina conserva sus 60 y su búsqueda de siempre.
export async function inventarioOficina(b = {}, modelo = Articulo, {
  limite = 60, seleccion = null, buscarCodigo = false, soloMateriales = false, filtroBusqueda = null,
} = {}) {
  if (b.completo === true) return stockBajoOficina({ todos: b.bajo !== true });
  const where = { activo: true };
  if (b.bajo === true) where.stock_actual = { [Op.lte]: col('stock_minimo') };
  // 23-dic-2026 · Solo el Conector descarta herramientas y mínimos en cero al pedir stock bajo.
  if (b.bajo === true && soloMateriales) {
    where.stock_minimo = { [Op.gt]: 0 };
    where.es_herramienta = false;
  }
  if (entero(b.proveedor)) where.proveedor_id = Number(b.proveedor);
  const q = String(b.q || '')
    .trim()
    .slice(0, 100);
  // 23-dic-2026 · Oficina conserva su búsqueda literal si la puerta no proporciona un filtro por palabras.
  if (filtroBusqueda) where[Op.and] = filtroBusqueda;
  else if (q) {
    const patron = patronBusqueda(q);
    where[Op.or] = [{ nombre: { [Op.iLike]: patron } }, { sku: { [Op.iLike]: patron } }];
    if (buscarCodigo) where[Op.or].push({ codigo_ean13: { [Op.iLike]: patron } });
  }
  const pagina = entero(b.pagina) ? Math.min(Number(b.pagina), 1000000) : 1;
  const { rows, count } = await modelo.findAndCountAll({
    where,
    ...(seleccion || { attributes: camposArticulo }),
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

// 23-dic-2026 · Compartir los renglones sin traer los contactos ni imponer los 90 días de Oficina al Conector.
export function detallesDeCompras(ids, { articulo = false, importes = false } = {}) {
  return DetalleOrdenCompra.findAll({
    where: { orden_compra_id: ids },
    attributes: ['id', 'orden_compra_id', 'articulo_id', 'cantidad_solicitada', 'cantidad_recibida',
      ...(importes ? ['costo_unitario', 'subtotal'] : [])],
    ...(articulo ? { include: [{ model: Articulo, as: 'articulo', attributes: ['nombre', 'unidad'] }] } : {}),
    order: [['id', 'ASC']],
  });
}

// Las fichas y los PDF consultan la misma ventana de órdenes.
function visibles() {
  return {
    [Op.or]: [
      { estado: { [Op.in]: ['pendiente_aprobacion', 'enviada', 'parcial', 'borrador'] } },
      { created_at: { [Op.gte]: new Date(Date.now() - 90 * 86400000) } },
    ],
  };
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
      // 16-dic-2026 · Quién pidió, como en Solicitudes de compra de Planta.
      include: [{ model: Usuario, as: 'solicitante', attributes: ['nombre', 'rol'], required: false }],
      order: [['id', 'ASC']],
    }),
    OrdenCompra.findAll({
      where: visibles(),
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
        'motivo_rechazo',
        'cierre_incompleto',
        'created_at',
      ],
      order: [['id', 'DESC']],
    }),
  ]);
  // 23-dic-2026 · Oficina sigue usando los mismos campos y el mismo orden.
  const detalles = await detallesDeCompras(ordenes.map((o) => o.id));
  const ids = [...new Set([...solicitudes, ...detalles].map((x) => x.articulo_id).filter(Boolean))];
  const articulos = ids.length
    ? await Articulo.findAll({
        where: { id: { [Op.in]: ids } },
        // 16-dic-2026 · Existencia, mínimo y categoría para pintar la tabla igual que Planta.
        attributes: ['id', 'nombre', 'proveedor_id', 'unidad', 'stock_actual', 'stock_minimo'],
        include: [{ model: Categoria, as: 'categoria', attributes: ['nombre'], required: false }],
        order: [['id', 'ASC']],
      })
    : [];
  // 20-dic-2026 · A quién se le mandan solas y en qué quedó cada orden.
  const { automaticos, envios } = await enviosDeCompras(ordenes.map((o) => o.id));
  return {
    articulos: articulos.map((a) => {
      const { categoria, ...resto } = a.get({ plain: true });
      return { ...resto, categoria: categoria?.nombre || null };
    }),
    proveedores: proveedores.map((p) => ({ ...p.get({ plain: true }), envio_automatico: automaticos.has(p.id) })),
    solicitudes: solicitudes.map((x) => {
      const { solicitante, ...resto } = x.get({ plain: true });
      return { ...resto, solicitante: solicitante?.nombre || null, solicitante_rol: solicitante?.rol || null };
    }),
    ordenes: ordenes.map((o) => ({ ...o.get({ plain: true }), envio: envios.get(o.id) || null })),
    detalles,
  };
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
    verArchivoOrden: async (datos) => {
      const { archivoOrden } = await import('./archivoOrdenOficina.js');
      return archivoOrden(datos, visibles());
    },
    inventario: inventarioOficina,
    solicitud: crearSolicitudCompraManual,
    orden: crearOrdenDesdeSolicitudes,
    recepciones: obtenerHistorialRecepciones,
    noPorAhora: posponerSolicitud,
    recibir: recibirDesdeOficina,
    cancelarCompra: cancelarDesdeOficina,
    editarOrden: editarOrdenDesdeOficina,
    cerrarOrden: cerrarDesdeOficina,
    miniaturas: miniaturasArticulos,
    articulosProveedor: articulosDeProveedor,
    guardarContacto,
    enviarOrden: pedirEnvio,
    detallePendiente: async (id) => (await import('./services/detalleDireccion.service.js')).detalleParaDireccion(id),
    completarEtapa: async (datos) => (await import('./services/completarEtapaDireccion.service.js')).completarDesdeDireccion(datos),
    campana: async (datos) => (await import('./services/campanaDireccion.service.js')).leerCampana(datos),
    calificarCampana: async (datos) => (await import('./services/campanaDireccion.service.js')).calificarCampana(datos),
    carpetaObra: async (datos) => (await import('./services/carpetaObraOficina.service.js')).carpetaDeObra(datos),
    paginaObra: async (datos) => (await import('./services/carpetaObraOficina.service.js')).paginaDeArchivo(datos),
    ticketsObra: async (datos) => (await import('./services/ticketsOficina.service.js')).ticketsRecientes(datos),
    paginaTicket: async (datos) => (await import('./services/ticketsOficina.service.js')).paginaTicket(datos),
    pausa: async (datos) => (await import('./services/pausarOficina.service.js')).pausaDeOficina(datos),
    pausar: async (datos) => (await import('./services/pausarOficina.service.js')).pausarDesdeOficina(datos),
    responder: async (datos) => (await import('./services/responderDireccion.service.js')).responderDesdeDireccion(datos),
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
          case 'verArchivoOrden': {
            const { id, folio, modo, pagina, version } = b;
            if (!Number.isSafeInteger(id) || id < 1 || typeof folio !== 'string' || !folio || folio.length > 50 ||
                (version !== undefined && (typeof version !== 'string' || !/^[0-9a-f]{64}$/.test(version))) ||
                !['miniatura', 'vista', 'descarga'].includes(modo) ||
                !Number.isSafeInteger(pagina) || pagina < 1 || (modo !== 'vista' && pagina !== 1)) break;
            const archivo = await servicios.verArchivoOrden({ id, folio, modo, pagina, version });
            if (archivo?.cambio) return res.status(409).json({ error: 'La orden cambió. Actualiza Compras para volver a abrirla.' });
            if (!archivo) return res.status(404).json({ error: 'Orden o página no disponible. Actualiza Compras.' });
            const descarga = modo === 'descarga';
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Content-Disposition', descarga ? 'attachment' : 'inline');
            if (archivo.revision) res.set('X-Oficina-Revision', archivo.revision);
            if (!descarga) res.set('X-Oficina-Paginas', String(archivo.paginas));
            return res.type(descarga ? 'application/octet-stream' : 'image/jpeg').send(archivo.datos);
          }
          case 'inventario':
            return res.json(await servicios.inventario(b));
          case 'recepciones':
            if (!entero(b.id)) break;
            req.params = { id: String(Number(b.id)) };
            return await servicios.recepciones(req, res);
          // 18-dic-2026 · «Ya llegó»: Oficina marca la llegada con su fecha. Entra por la misma recepción de Almacén.
          case 'recibir':
            if (!entero(b.id)) break;
            req.body = { id: Number(b.id), fecha: b.fecha, articulos: b.articulos, nota: b.nota, ...(b.errorAlmacen === true ? { errorAlmacen: true } : {}) };
            return await servicios.recibir(req, res);
          // 18-dic-2026 · Cancelar una compra autorizada que no ha llegado: sin avisos, solo el reporte diario de Sofía.
          case 'cancelarCompra': {
            if (!entero(b.id)) break;
            const r = await servicios.cancelarCompra({ id: Number(b.id), usuario: req.usuario });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json(r);
          }
          // 20-dic-2026 · Cerrar una orden recibida en parte: lo que falta se anula.
          case 'cerrarOrden': {
            if (!entero(b.id)) break;
            const r = await servicios.cerrarOrden({ id: Number(b.id), recibidas: b.recibidas, nota: b.nota, usuario: req.usuario });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json(r);
          }
          // 20-dic-2026 · Ficha del proveedor: sus artículos, su contacto y mandar una orden por WhatsApp.
          case 'proveedorArticulos':
            if (!entero(b.id)) break;
            return res.json({ articulos: await servicios.articulosProveedor(Number(b.id)) });
          case 'guardarContacto':
          case 'enviarOrden': {
            if (!entero(b.id)) break;
            const r = res.locals.oficina.accion === 'enviarOrden'
              ? await servicios.enviarOrden({ id: Number(b.id), otraVez: b.otraVez === true, usuario: req.usuario })
              : await servicios.guardarContacto({ id: Number(b.id), contacto: b.contacto, telefono: b.telefono, automatico: b.automatico === true, usuario: req.usuario });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json(r);
          }
          // 19-dic-2026 · Corregir una orden rechazada (cantidades, agregar o quitar) y mandarla otra vez a Dirección.
          case 'editarOrden': {
            if (!entero(b.id) || !Array.isArray(b.articulos)) break;
            const r = await servicios.editarOrden({ id: Number(b.id), articulos: b.articulos, fecha: b.fecha,
              observaciones: b.observaciones, usuario: req.usuario });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json(r);
          }
          // 19-dic-2026 · Lo que hay detrás de un pendiente: artículos, precios, quién lo pidió y para qué.
          case 'detallePendiente': {
            if (!direccion) return res.status(403).json({ error: 'Solo Dirección puede consultarlo.' });
            if (!/^planta-(oc-[a-z0-9-]{1,50}|cambio-\d{1,9})$/.test(b.id)) break;
            const d = await servicios.detallePendiente(b.id);
            return d ? res.json(d) : res.status(404).json({ error: 'Ese pendiente ya se resolvió. Actualiza la lista.' });
          }
          // 18-dic-2026 · «Sí» / «No» en Por aprobar: solo una cuenta de Dirección, con su propio usuario de administrador.
          case 'responder': {
            if (!direccion) return res.status(403).json({ error: 'Solo Dirección puede responder.' });
            if (!/^planta-(oc-[a-z0-9-]{1,50}|cambio-\d{1,9})$/.test(b.id) || !['si', 'no'].includes(b.respuesta) ||
                typeof b.visto !== 'string' || b.visto.length > 300) break;
            const r = await servicios.responder({ id: b.id, respuesta: b.respuesta, visto: b.visto,
              usuario: { id: u.id, nombre: u.nombre, email: u.email, rol: 'administrador' } });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json({ ok: true, mensaje: r.mensaje });
          }
          // 19-dic-2026 · Completar una etapa desde el widget Producción: solo Dirección, con su usuario de administrador.
          case 'completarEtapa': {
            if (!direccion) return res.status(403).json({ error: 'Solo Dirección puede completar etapas aquí.' });
            if (!entero(b.id) || typeof b.etapa !== 'string' || b.etapa.length > 30 || ![undefined, false].includes(b.hecha)) break;
            const r = await servicios.completarEtapa({ id: Number(b.id), etapa: b.etapa, hecha: b.hecha !== false,
              usuario: { id: u.id, nombre: u.nombre, email: u.email, rol: 'administrador' } });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json({ ok: true, mensaje: r.mensaje });
          }
          // 19-dic-2026 · Campaña de control en el panel de Dirección: ver el año y calificar un área de una semana.
          case 'campanaControl':
          case 'calificarCampana': {
            if (!direccion) return res.status(403).json({ error: 'Solo Dirección puede abrir la campaña aquí.' });
            const anio = (x) => Number.isSafeInteger(x) && x >= 2026 && x <= 2100;
            if (res.locals.oficina.accion === 'campanaControl') {
              if (b.anio !== undefined && !anio(b.anio)) break;
              return res.json(await servicios.campana({ anio: b.anio }));
            }
            const { semana, area, estado, nota, antes } = b;
            const textoCorto = (x) => typeof x === 'string' && x.length <= 8000;
            if (!anio(b.anio) || !Number.isSafeInteger(semana) || typeof area !== 'string' || !textoCorto(nota) ||
                !antes || typeof antes !== 'object' || !textoCorto(antes.nota)) break;
            const r = await servicios.calificarCampana({ anio: b.anio, semana, area, estado: estado ?? null, nota,
              antes: { estado: antes.estado ?? null, nota: antes.nota }, usuario: { id: u.id, nombre: u.nombre } });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json(r);
          }
          // 23-dic-2026 (el dueño) · Diseño e ingeniería: las producciones subidas y las órdenes de salida de una obra, en
          // miniatura. Solo Dirección. La lista es la carpeta del tablero; la imagen, solo de un archivo de esa lista.
          case 'carpetaObra': {
            if (!direccion) return res.status(403).json({ error: 'Solo Dirección puede consultarlo.' });
            if (!entero(b.id)) break;
            const r = await servicios.carpetaObra({ id: Number(b.id) });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json(r);
          }
          case 'paginaObra': {
            if (!direccion) return res.status(403).json({ error: 'Solo Dirección puede consultarlo.' });
            const { id, archivo, modo, pagina } = b;
            if (!entero(id) || typeof archivo !== 'string' || !/^[\w.-]{1,200}$/.test(archivo) || !['miniatura', 'vista'].includes(modo) ||
                !Number.isSafeInteger(pagina) || pagina < 1 || pagina > 200 || (modo === 'miniatura' && pagina !== 1)) break;
            const r = await servicios.paginaObra({ id: Number(id), archivo, modo, pagina });
            if (!r) return res.status(404).json({ error: 'Ese archivo ya no está en la carpeta. Actualiza la lista.' });
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Content-Disposition', 'inline');
            res.set('X-Oficina-Paginas', String(r.paginas));
            return res.type('image/jpeg').send(r.datos);
          }
          // 23-dic-2026 · Los tickets de salida en miniatura (todas las obras o una). Solo Dirección.
          case 'ticketsObra': {
            if (!direccion) return res.status(403).json({ error: 'Solo Dirección puede consultarlo.' });
            const proyecto = b.proyecto == null ? null : String(b.proyecto).trim().slice(0, 250);
            if (b.proyecto != null && !proyecto) break;
            return res.json(await servicios.ticketsObra({ proyecto, limite: Number.isSafeInteger(b.limite) ? b.limite : 30 }));
          }
          case 'paginaTicket': {
            if (!direccion) return res.status(403).json({ error: 'Solo Dirección puede consultarlo.' });
            if (!entero(b.id) || !['miniatura', 'vista'].includes(b.modo)) break;
            const r = await servicios.paginaTicket({ id: Number(b.id), modo: b.modo });
            if (!r) return res.status(404).json({ error: 'Ese ticket ya no existe.' });
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Content-Disposition', 'inline');
            res.set('X-Oficina-Paginas', '1');
            return res.type('image/jpeg').send(r.datos);
          }
          // 19-dic-2026 · La pausa del tablero de producción, desde la ventana del Índice (Oficina o Dirección).
          case 'pausaProyecto':
            if (typeof b.nombre !== 'string' || !b.nombre.trim() || b.nombre.length > 250) break;
            return res.json(await servicios.pausa({ nombre: b.nombre }));
          case 'pausarProyecto': {
            const motivo = String(b.motivo || '').replace(/\s+/g, ' ').trim().slice(0, 300);
            if (!entero(b.id) || typeof b.nombre !== 'string' || b.nombre.length > 250 || typeof b.pausar !== 'boolean') break;
            if (b.pausar && motivo.length < 3) return res.status(400).json({ error: 'Escribe el motivo de la pausa.' });
            const r = await servicios.pausar({ id: Number(b.id), nombre: b.nombre, pausar: b.pausar, motivo, usuario: req.usuario });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json(r);
          }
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
          case 'miniaturas': {
            // 18-dic-2026 · Foto chica de cada artículo, incrustada (el panel no carga imágenes de fuera).
            if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 60 || !b.ids.every(entero)) break;
            return res.json(await servicios.miniaturas(b.ids.map(Number)));
          }
          case 'noPorAhora': {
            // 18-dic-2026 · Hace falta pero no se compra ahora: se cierra y el barrido no la repite.
            const motivo = String(b.motivo || '').trim().slice(0, 300);
            if (!entero(b.id) || motivo.length < 5) break;
            const r = await servicios.noPorAhora({ id: Number(b.id), motivo, usuario: req.usuario });
            if (r?.error) return res.status(r.status || 400).json({ error: r.error });
            return res.json(r);
          }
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
