import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { raw } from 'express';
import { titularAlmacen } from './panelAlmacen/titular.js';

// Canal exclusivo de Oficina. La firma cubre los bytes exactos, el destino y la identidad.
// Nunca se convierte en una sesión del panel general.
export function canalOficina(destino, env = process.env) {
  const vistos = new Map();
  return [
    raw({ type: 'application/octet-stream', limit: '4mb', inflate: false }),
    (req, res, next) => {
      res.set('Cache-Control', 'private, no-store');
      const clave = env.OFICINA_CLAVE;
      const firma = req.get('X-Oficina-Firma') || '';
      function negar() {
        res.status(403).json({ error: 'Acceso a Oficina denegado.' });
      }
      if (
        env.PANEL_OFICINA !== '1' ||
        !env.OFICINA_SUB ||
        !clave ||
        clave.length < 32 ||
        !Buffer.isBuffer(req.body) ||
        !/^[a-f0-9]{64}$/.test(firma) ||
        !timingSafeEqual(createHmac('sha256', clave).update(req.body).digest(), Buffer.from(firma, 'hex'))
      )
        return negar();
      let sobre;
      try {
        sobre = JSON.parse(req.body.toString('utf8'));
      } catch {
        return negar();
      }
      const ahora = Date.now();
      if (
        !sobre ||
        sobre.destino !== destino ||
        typeof sobre.sub !== 'string' ||
        !sobre.sub.trim() ||
        (sobre.sub !== env.OFICINA_SUB &&
          !(env.OFICINA_DIRECCION_SUB || '').split(',').includes(sobre.sub) &&
          !(destino === 'PLANTA_ALMACEN_CONSULTA' && titularAlmacen(sobre.sub, env))) ||
        !Number.isSafeInteger(sobre.ts) ||
        Math.abs(ahora - sobre.ts) > 60000 ||
        !/^[a-f0-9]{32}$/.test(sobre.nonce) ||
        typeof sobre.accion !== 'string' ||
        !sobre.datos ||
        Array.isArray(sobre.datos) ||
        typeof sobre.datos !== 'object'
      )
        return negar();
      for (const [k, vence] of vistos) if (vence < ahora) vistos.delete(k);
      if (vistos.has(sobre.nonce)) return negar();
      vistos.set(sobre.nonce, sobre.ts + 60000);
      res.locals.oficina = {
        sub: sobre.sub,
        nombre: String(sobre.nombre || 'Oficina').slice(0, 90),
        accion: sobre.accion,
      };
      // Solo lecturas firmadas. Si la respuesta es idéntica el navegador conserva su copia en memoria.
      if (
        [
          'agenda',
          'bandeja',
          'proyectos',
          'compras',
          'inventario',
          'caja',
          'personal',
          'faltas',
          'gestiones',
        ].includes(sobre.accion)
      ) {
        const json = res.json.bind(res);
        res.json = (valor) => {
          if (res.statusCode !== 200 || valor === undefined) return json(valor);
          const texto = JSON.stringify(valor);
          const revision = createHash('sha256').update(texto).digest('hex');
          res.set('X-Oficina-Revision', revision);
          if (revision === sobre.revision) return res.status(204).end();
          return res.type('application/json').send(texto);
        };
      }
      req.body = sobre.datos;
      next();
    },
  ];
}
