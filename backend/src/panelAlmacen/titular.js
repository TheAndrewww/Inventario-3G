// Vínculo exclusivo de consulta. Los tres datos provienen de la configuración del servidor.
export function titularAlmacen(sub, env) {
  if (env.PANEL_ALMACEN_CONSULTA !== '1' || typeof sub !== 'string' || !sub || /[\s,]/.test(sub) ||
      sub === env.OFICINA_SUB || (env.OFICINA_DIRECCION_SUB || '').split(',').includes(sub)) return null;
  try {
    const perfil = JSON.parse(env.ALMACEN_TITULAR);
    if (perfil?.sub === sub && Number.isSafeInteger(perfil.id) && perfil.id > 0 &&
        typeof perfil.correo === 'string' && perfil.correo.trim()) return perfil;
  } catch { /* Sin vínculo válido el acceso queda cerrado. */ }
  return null;
}
