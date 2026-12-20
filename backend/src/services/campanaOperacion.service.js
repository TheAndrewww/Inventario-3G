/**
 * 20-dic-2026 · Con la campaña de control mudada al panel de Dirección, el error de registro de Almacén se anota en Operación:
 *   POST {OPERACION_URL}/api/sistemas/v1/campana/error-almacen   (alcance campana.almacen)
 * Repetir la misma nota no la duplica, así que se intenta dos veces. Contesta { codigo } como marcarCampana.
 */
export async function tacheEnOperacion({ nota, fecha }, _modelo, _origen, { env = process.env, pedir = fetch } = {}) {
  const url = String(env.OPERACION_URL || '').trim().replace(/\/+$/, '');
  const llave = String(env.LLAVE_HACIA_OPERACION || '').trim();
  if (!url || !llave) throw new Error('falta OPERACION_URL o LLAVE_HACIA_OPERACION');
  let problema;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await pedir(`${url}/api/sistemas/v1/campana/error-almacen`, {
        method: 'POST', body: JSON.stringify({ nota, fecha }), signal: AbortSignal.timeout(5000), redirect: 'error',
        headers: { Authorization: `Bearer ${llave}`, 'X-3G-Origen': 'planta', 'Content-Type': 'application/json', Accept: 'application/json' },
      });
      const j = await r.json().catch(() => null);
      if (r.ok && j?.ok === true) return { codigo: 200, cuerpo: { ok: true } };
      problema = `Operación contestó ${r.status}${j?.error ? `: ${j.error}` : ''}`;
      if (r.status < 500) break;
    } catch (e) { problema = e.message; }
  }
  throw new Error(problema);
}
