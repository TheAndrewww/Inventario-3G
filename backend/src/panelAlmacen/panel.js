import { canalOficina } from '../canalOficina.js';
import { accesoInventario } from '../middleware/auth.middleware.js';
import { serviciosPlanta } from './planta.js';
import { titularAlmacen } from './titular.js';

import { Rechazo } from './rechazo.js';
const exigir = (ok, mensaje = 'Revisa los datos del registro.') => {
  if (!ok) throw new Rechazo(mensaje);
};
const positivo = (x) => Number.isSafeInteger(x) && x > 0;
// Una página como JPEG (no JSON): la ruta la manda tal cual, con cuántas páginas tiene.
export class Imagen {
  constructor(datos, paginas = 1) { this.datos = datos; this.paginas = paginas; }
}
function imagen(r, falta) {
  if (r?.error) throw new Rechazo(r.error, r.status && r.status < 500 ? r.status : 400);
  if (!r?.datos) throw new Rechazo(falta, 404);
  return new Imagen(r.datos, r.paginas || 1);
}
const campos = (b, nombres) => exigir(Object.keys(b).every((k) => nombres.split(' ').includes(k)));
export async function consultar(accion, b, s, usuario) {
  switch (accion) {
    case 'inventario':
      // 21-dic-2026 (el dueño: «lo mismo que en el de Susana») · Completo, para buscar y filtrar como en Oficina.
      if (b.completo === true) {
        campos(b, 'completo');
        return s.inventarioCompleto();
      }
      campos(b, 'q pagina bajo');
      exigir(positivo(b.pagina) && b.pagina <= 100000 && typeof b.q === 'string' && b.q.length <= 100);
      return s.inventario(b.q.trim(), b.pagina, b.bajo === true);
    case 'tickets':
    case 'pedidos':
    case 'recepciones':
    case 'produccion':
    case 'conteo':
    case 'conteoHistorial':
    case 'recibidasAlmacen':
    case 'requisiciones':
    case 'movimientos':
      campos(b, '');
      return s[accion]();
    case 'miniaturas':
      // 21-dic-2026 · La foto chica de cada artículo, igual que en Oficina (incrustada, en lotes de 60).
      campos(b, 'ids');
      exigir(Array.isArray(b.ids) && b.ids.length > 0 && b.ids.length <= 60 && b.ids.every(positivo));
      return s.miniaturas(b.ids);
    case 'calendario':
      campos(b, 'mes anio');
      exigir(positivo(b.mes) && b.mes <= 12 && positivo(b.anio) && b.anio >= 2020 && b.anio <= 2100);
      return s.calendario(b.mes, b.anio);
    case 'campana':
      campos(b, 'anio');
      exigir(positivo(b.anio) && b.anio >= 2020 && b.anio <= 2100);
      return s.campana(b.anio);
    // 21-dic-2026 · Cerrar pendientes desde la ventana de Almacén y Taller (Almacén y Dirección). Nada más se escribe aquí.
    case 'cerrarTicket':
      campos(b, 'id');
      exigir(positivo(b.id));
      return s.cerrarTicket(b.id, usuario);
    case 'responderPedido':
      campos(b, 'id estado nota');
      exigir(positivo(b.id) && ['surtida', 'parcial', 'rechazada'].includes(b.estado) && typeof b.nota === 'string' && b.nota.length <= 500);
      exigir(b.estado === 'surtida' || b.nota.trim().length >= 3, 'Escribe qué faltó o por qué no se puede.');
      return s.responderPedido(b.id, b.estado, b.nota.trim(), usuario);
    case 'camionetas':
      campos(b, '');
      return s.camionetas();
    case 'registrarMovimiento': {
      campos(b, 'operacion articulo_id cantidad destino_tipo destino_area camioneta_id');
      const cantidad = Number(b.cantidad);
      exigir(['entrada', 'salida'].includes(b.operacion) && positivo(b.articulo_id) && Number.isFinite(cantidad) && cantidad > 0 &&
        cantidad <= 1e6 && Math.round(cantidad * 100) === cantidad * 100);
      exigir(b.destino_tipo === 'camioneta' ? positivo(b.camioneta_id) && b.destino_area == null
        : b.destino_tipo === 'area' && ['manufactura', 'herreria', 'pintura'].includes(b.destino_area) && b.camioneta_id == null, 'Elige el área o la camioneta.');
      return s.registrarMovimiento({ ...b, cantidad }, usuario);
    }
    case 'cerrarIncompleta':
    case 'recibirOrden':
      campos(b, 'id fecha articulos nota');
      exigir(positivo(b.id) && typeof b.fecha === 'string' && typeof b.nota === 'string' && b.nota.length <= 300);
      exigir(Array.isArray(b.articulos) && b.articulos.length > 0 && b.articulos.length <= 200 &&
        b.articulos.every((a) => a && typeof a === 'object' && positivo(a.detalle_id) && Number.isFinite(Number(a.cantidad)) && Number.isFinite(Number(a.recibidas))));
      return s[accion]({ ...b, articulos: b.articulos.map((a) => ({ detalle_id: a.detalle_id, cantidad: Number(a.cantidad), recibidas: Number(a.recibidas) })) }, usuario);
    // 22-dic-2026 · Inventario como el de Planta (almacén → sección → consumibles / herramientas) en Almacén y Taller.
    case 'inventarioPlanta':
      campos(b, '');
      return s.inventarioPlanta(usuario);
    case 'articuloPlanta':
      campos(b, 'id');
      exigir(positivo(b.id));
      return s.articuloPlanta(b.id);
    case 'ajustarStock': {
      campos(b, 'operacion articulo_id cantidad observaciones');
      const cantidad = Number(b.cantidad);
      exigir(['entrada', 'salida'].includes(b.operacion) && positivo(b.articulo_id) && Number.isFinite(cantidad) && cantidad > 0 &&
        cantidad <= 1e6 && Math.round(cantidad * 100) === cantidad * 100);
      exigir(b.observaciones == null || (typeof b.observaciones === 'string' && b.observaciones.length <= 300));
      return s.ajustarStock({ operacion: b.operacion, articulo_id: b.articulo_id, cantidad, observaciones: b.observaciones?.trim() || null }, usuario);
    }
    case 'guardarArticulo': {
      const permitidos = 'id nombre descripcion codigo_ean13 codigo_tipo categoria_id ubicacion_id seccion_id proveedor_id stock_actual stock_minimo stock_maximo unidad es_herramienta';
      campos(b, permitidos);
      exigir(b.id == null || positivo(b.id));
      exigir(b.nombre === undefined ? !!b.id : typeof b.nombre === 'string' && b.nombre.trim().length >= 2 && b.nombre.length <= 200, 'Escribe el nombre del artículo.');
      exigir(b.descripcion == null || (typeof b.descripcion === 'string' && b.descripcion.length <= 1000));
      exigir(b.codigo_ean13 == null || (typeof b.codigo_ean13 === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(b.codigo_ean13)));
      exigir(b.codigo_tipo == null || ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'CODE128', 'CODE39', 'QRCODE', 'DATAMATRIX'].includes(b.codigo_tipo));
      exigir(['categoria_id', 'ubicacion_id', 'seccion_id', 'proveedor_id'].every((k) => b[k] == null || positivo(b[k])));
      exigir(['stock_actual', 'stock_minimo', 'stock_maximo'].every((k) => b[k] == null || (Number.isFinite(b[k]) && b[k] >= 0 && b[k] <= 1e7)));
      exigir(b.unidad == null || (typeof b.unidad === 'string' && b.unidad.length <= 30));
      exigir(b.es_herramienta == null || typeof b.es_herramienta === 'boolean');
      const limpio = Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
      return s.guardarArticulo(limpio, usuario);
    }
    // 22-dic-2026 · Conteo cíclico desde el panel: abrir el del día y contar (cantidad física, con nota opcional).
    case 'iniciarConteo':
      campos(b, '');
      return s.iniciarConteo();
    case 'contarConteo':
    case 'contarExtra': {
      campos(b, 'articulo_id cantidad nota');
      const cantidad = Number(b.cantidad);
      exigir(positivo(b.articulo_id) && b.cantidad !== '' && b.cantidad != null && Number.isFinite(cantidad) && cantidad >= 0 &&
        cantidad <= 1e7 && Math.round(cantidad * 100) === cantidad * 100, 'Escribe cuántos contaste.');
      exigir(b.nota == null || (typeof b.nota === 'string' && b.nota.length <= 300));
      return s[accion === 'contarExtra' ? 'contarExtra' : 'contarConteo']({ articulo_id: b.articulo_id, cantidad, nota: b.nota?.trim() || null }, usuario);
    }
    // 23-dic-2026 · Hacer crecer el conteo cíclico: agregar (o quitar lo agregado) un artículo a la rotación.
    case 'agregarAlCiclo':
    case 'quitarDelCiclo':
      campos(b, 'articulo_id');
      exigir(positivo(b.articulo_id));
      return s[accion]({ articulo_id: b.articulo_id }, usuario);
    // 23-dic-2026 · Requisición desde el panel (Almacén y Dirección): Planta revisa el rol y la avisa en Compras.
    case 'pedirCompra': {
      campos(b, 'articulo_id cantidad prioridad motivo');
      const cantidad = Number(b.cantidad);
      exigir(positivo(b.articulo_id) && Number.isFinite(cantidad) && cantidad > 0 && cantidad <= 1e6 && Math.round(cantidad * 1000) === cantidad * 1000, 'Escribe cuánto se necesita.');
      exigir(['baja', 'media', 'alta', 'urgente'].includes(b.prioridad));
      exigir(typeof b.motivo === 'string' && b.motivo.trim().length >= 3 && b.motivo.length <= 500, 'Escribe para qué se necesita.');
      return s.pedirCompra({ articulo_id: b.articulo_id, cantidad, prioridad: b.prioridad, motivo: b.motivo.trim() }, usuario);
    }
    case 'etiquetas':
      campos(b, 'ids');
      exigir(Array.isArray(b.ids) && b.ids.length > 0 && b.ids.length <= 60 && b.ids.every(positivo), 'Elige de 1 a 60 artículos.');
      return s.etiquetas([...new Set(b.ids)], usuario);
    // 23-dic-2026 (el dueño: «Charly puede ver detalles del proyecto, fotos, generales sin costos, órdenes de producción,
    // tickets, como fichas de proyecto, como lo vemos todos») · La carpeta de producción de la obra (manufactura, herrería
    // y órdenes de salida) y los tickets, en miniatura: lo mismo que Dirección y que almacén/calidad ven en el tablero.
    case 'carpetaObra':
      campos(b, 'id');
      exigir(positivo(b.id));
      return s.carpetaObra({ id: b.id });
    case 'paginaObra':
      campos(b, 'id archivo modo pagina');
      exigir(positivo(b.id) && typeof b.archivo === 'string' && /^[\w.-]{1,200}$/.test(b.archivo) && ['miniatura', 'vista'].includes(b.modo) &&
        Number.isSafeInteger(b.pagina) && b.pagina >= 1 && b.pagina <= 200 && (b.modo === 'vista' || b.pagina === 1));
      return imagen(await s.paginaObra({ id: b.id, archivo: b.archivo, modo: b.modo, pagina: b.pagina }), 'Ese archivo ya no está en la carpeta. Actualiza la lista.');
    case 'ticketsObra':
      campos(b, 'proyecto limite');
      exigir(typeof b.proyecto === 'string' && b.proyecto.trim().length > 0 && b.proyecto.length <= 250 && (b.limite == null || (Number.isSafeInteger(b.limite) && b.limite > 0 && b.limite <= 60)));
      return s.ticketsObra({ proyecto: b.proyecto.trim(), limite: b.limite ?? 40 });
    case 'paginaTicket':
      campos(b, 'id modo');
      exigir(positivo(b.id) && ['miniatura', 'vista'].includes(b.modo));
      return imagen(await s.paginaTicket({ id: b.id, modo: b.modo }), 'Ese ticket ya no existe.');
    default:
      throw new Rechazo('Solo se permiten consultas de Almacén.');
  }
}

// Cada consulta comprueba el usuario activo de Planta y su rol real. Sin rol delegado.
export function panelAlmacen(env = process.env, s = serviciosPlanta) {
  return [
    ...canalOficina('PLANTA_ALMACEN_CONSULTA', env),
    async (req, res, next) => {
      const { sub } = res.locals.oficina;
      const titular = titularAlmacen(sub, env);
      let perfil = titular;
      if (!titular && (env.OFICINA_DIRECCION_SUB || '').split(',').includes(sub)) {
        try {
          const mapa = JSON.parse(env.OFICINA_DIRECCION_USUARIOS);
          if (Object.hasOwn(mapa, sub)) perfil = mapa[sub];
        } catch {}
      }
      const negar = () =>
        res.status(403).json({ error: 'Esta cuenta no tiene acceso a la consulta de Almacén.' });
      const id = Number(perfil?.id);
      const correo = typeof perfil?.correo === 'string' ? perfil.correo.trim().toLowerCase() : '';
      if (env.PANEL_ALMACEN_CONSULTA !== '1' || sub === env.OFICINA_SUB || !positivo(id) || !correo)
        return negar();
      const u = await s.usuario(id);
      if (
        !u ||
        !u.activo ||
        u.id !== id ||
        u.rol !== (titular ? 'almacen' : 'administrador') ||
        u.email?.trim().toLowerCase() !== correo
      )
        return negar();
      req.usuario = { id: u.id, rol: u.rol, nombre: u.nombre };
      next();
    },
    accesoInventario,
    async (req, res) => {
      try {
        const data = await consultar(res.locals.oficina.accion, req.body, s, req.usuario);
        if (data instanceof Imagen) {
          res.set({ 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store', 'X-Oficina-Paginas': String(data.paginas) });
          return res.type('image/jpeg').send(data.datos);
        }
        res.json({ data });
      } catch (e) {
        if (e instanceof Rechazo) return res.status(e.status).json({ error: e.message });
        res.status(503).json({ error: 'No se pudo consultar Planta.' });
      }
    },
  ];
}
