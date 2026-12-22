import { canalOficina } from '../canalOficina.js';
import { accesoInventario } from '../middleware/auth.middleware.js';
import { serviciosPlanta } from './planta.js';
import { titularAlmacen } from './titular.js';

import { Rechazo } from './rechazo.js';
const exigir = (ok, mensaje = 'Revisa los datos del registro.') => {
  if (!ok) throw new Rechazo(mensaje);
};
const positivo = (x) => Number.isSafeInteger(x) && x > 0;
const campos = (b, nombres) => exigir(Object.keys(b).every((k) => nombres.split(' ').includes(k)));
export async function consultar(accion, b, s) {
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
      req.usuario = { id: u.id, rol: u.rol };
      next();
    },
    accesoInventario,
    async (req, res) => {
      try {
        const data = await consultar(res.locals.oficina.accion, req.body, s);
        res.json({ data });
      } catch (e) {
        if (e instanceof Rechazo) return res.status(e.status).json({ error: e.message });
        res.status(503).json({ error: 'No se pudo consultar Planta.' });
      }
    },
  ];
}
