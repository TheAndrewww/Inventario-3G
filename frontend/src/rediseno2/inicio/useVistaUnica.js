// Vista única (Inicio por perfil): ¿existe para esta persona? Pregunta UNA vez por sesión a /api/vista-unica/yo, igual que
// el panel de calidad. 404 (PLANTA_VISTA_UNICA apagada o sin su rol) o cualquier error = apagada: el riel, la entrada y las
// rutas quedan como hoy. Lo que contesta el servidor se recuerda en el navegador (vistaUnica.js › recordarVistaUnica) solo
// para saber la entrada sin esperar; un 404 lo borra y un error de red no lo toca.
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { yoVistaUnica } from '../../services/vistaUnica.service';
import { recordarVistaUnica, almacenDelNavegador } from './vistaUnica';

const APAGADA = { activo: false, arranque: false, entrada: null };

let usuarioConsultado;
let consulta = null;
let resultado = null;

/** La consulta compartida (una por usuario mientras la página esté abierta). */
export function leerVistaUnica(userId) {
  if (usuarioConsultado !== userId) { usuarioConsultado = userId; consulta = null; resultado = null; }
  if (!consulta) {
    consulta = yoVistaUnica()
      .then((d) => {
        const r = { activo: d?.activo === true, arranque: d?.arranque === true, entrada: d?.entrada ?? null };
        const a = almacenDelNavegador();
        if (a) recordarVistaUnica(a, userId, r);
        return r;
      })
      .catch((e) => {
        const a = almacenDelNavegador();
        if (a && e?.response?.status === 404) recordarVistaUnica(a, userId, APAGADA);
        return APAGADA;
      })
      .then((r) => { resultado = r; return r; });
  }
  return consulta;
}

/** { activo, arranque, entrada, cargando } */
export function useVistaUnica() {
  const { user } = useAuth();
  const id = user?.id;
  const hay = Boolean(user);
  const [estado, setEstado] = useState(() => (hay && resultado && usuarioConsultado === id
    ? { ...resultado, cargando: false }
    : { ...APAGADA, cargando: hay }));
  useEffect(() => {
    if (!hay) { setEstado({ ...APAGADA, cargando: false }); return undefined; }
    let vivo = true;
    leerVistaUnica(id).then((r) => { if (vivo) setEstado({ ...r, cargando: false }); });
    return () => { vivo = false; };
  }, [hay, id]);
  return estado;
}
