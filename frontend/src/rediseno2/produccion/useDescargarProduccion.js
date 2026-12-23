// «Descargar producciones»: ¿está encendido para esta persona? Pregunta UNA vez por sesión y solo si es administración. 404
// (TALLER_DESCARGAR_PRODUCCION apagada) o cualquier error = apagado: el tablero se ve como siempre.
import { useEffect, useState } from 'react';
import { estadoDescargarProduccion } from '../../services/descargarProduccion.service';

const consultas = new WeakMap();
const consultar = (usuario) => {
  if (!consultas.has(usuario)) {
    consultas.set(usuario, estadoDescargarProduccion()
      .then((d) => (d?.activo === true && d.puedeDescargar === true ? { maxObras: Number(d.maxObras) || 50 } : null))
      .catch(() => null));
  }
  return consultas.get(usuario);
};

/** { maxObras } si puede descargar; null si no (o mientras responde). */
export function useDescargarProduccion(usuario) {
  const [resultado, setResultado] = useState(null);
  const puede = usuario?.rol === 'administrador';
  useEffect(() => {
    if (!puede) return undefined;
    let vigente = true;
    consultar(usuario).then((estado) => { if (vigente) setResultado({ usuario, estado }); });
    return () => { vigente = false; };
  }, [puede, usuario]);
  return puede && resultado?.usuario === usuario ? resultado.estado : null;
}
