// ¿El calendario del Taller dice «Solo para ver»? (junta del 5-dic, n.º 3; TALLER_CALENDARIO_SOLO_VER). Pregunta UNA vez
// por sesión a /api/calendario/solo-ver, como useSubirProduccion. 404 (apagada) o cualquier error = apagado: el
// calendario se ve como hoy.
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import { leerSoloVer } from './soloVer';

const APAGADO = { activo: false, liga: null };

let usuarioConsultado;
let consulta = null;
let resultado = null;

function leer(userId) {
  if (usuarioConsultado !== userId) { usuarioConsultado = userId; consulta = null; resultado = null; }
  if (!consulta) {
    consulta = api.get('/calendario/solo-ver')
      .then((r) => leerSoloVer(r?.data?.data))
      .catch(() => APAGADO)
      .then((r) => { resultado = r; return r; });
  }
  return consulta;
}

/** { activo, liga } */
export function useCalendarioSoloVer() {
  const { user } = useAuth();
  const [estado, setEstado] = useState(() => (user && resultado && usuarioConsultado === user.id ? resultado : APAGADO));
  useEffect(() => {
    if (!user) { setEstado(APAGADO); return undefined; }
    let vivo = true;
    leer(user.id).then((r) => { if (vivo) setEstado(r); });
    return () => { vivo = false; };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return estado;
}
