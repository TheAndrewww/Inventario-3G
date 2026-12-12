import { useEffect, useState } from 'react';
import api from '../../services/api';

// 11-dic-2026 · Comparte una consulta por sesión, incluso si se vuelve a entrar con la misma cuenta.
const consultas = new WeakMap();

export function consultarPermisosAlmacen(usuario) {
  if (!usuario) return Promise.resolve(null);
  if (!consultas.has(usuario)) {
    // Un error de esta consulta opcional deja la bandera apagada y permite seguir en la pantalla.
    const consulta = api.get('/auth/permisos-almacen', { validateStatus: () => true })
      .then(({ status, data }) => status === 200 && data?.data?.activo === true ? { activo: true } : null)
      .catch(() => null);
    consultas.set(usuario, consulta);
  }
  return consultas.get(usuario);
}

// 11-dic-2026 · La respuesta de una sesión anterior no cambia la pantalla de la sesión actual.
export function usePermisosAlmacen(usuario) {
  const [resultado, setResultado] = useState(null);
  useEffect(() => {
    if (!usuario) return undefined;
    let vigente = true;
    consultarPermisosAlmacen(usuario).then((estado) => {
      if (vigente) setResultado({ usuario, estado });
    });
    return () => { vigente = false; };
  }, [usuario]);
  return resultado && resultado.usuario === usuario ? resultado.estado : null;
}
