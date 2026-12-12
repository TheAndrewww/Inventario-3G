// «Subir producción»: ¿está encendido para esta persona? Pregunta UNA vez por sesión a /api/produccion/subir-produccion/estado
// (solo los roles que abren la ventana de la obra), igual que el panel de calidad. 404 (TALLER_SUBIR_PRODUCCION apagada) o
// cualquier error = apagado: la ventana de la obra se ve como hoy.
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { estadoSubirProduccion } from '../../services/subirProduccion.service';
import { ROLES_VEN_CARPETA } from './reglasSubida';

const APAGADO = { activo: false, puedeSubir: false, arriba: false };

let usuarioConsultado;
let consulta = null;
let resultado = null;

function leer(userId) {
  if (usuarioConsultado !== userId) { usuarioConsultado = userId; consulta = null; resultado = null; }
  if (!consulta) {
    consulta = estadoSubirProduccion()
      .then((d) => ({
        activo: d?.activo === true,
        puedeSubir: d?.puedeSubir === true,
        maxMB: Number(d?.maxMB) || 25,
        maxArchivos: Number(d?.maxArchivos) || 10,
        // N.º 38 (5-dic): el botón de arriba del tablero, solo si el servidor lo dice (TALLER_SUBIR_PRODUCCION_ARRIBA)
        arriba: d?.arriba === true,
        // TAL-07 (11-dic-2026) · Las dos entradas a la subida usan las opciones de dibujo que manda el servidor.
        ...(d?.imagenes === true ? { imagenes: true, dibujoApp: d.dibujoApp } : {}),
      }))
      .catch(() => APAGADO)
      .then((r) => { resultado = r; return r; });
  }
  return consulta;
}

/** { activo, puedeSubir, maxMB, maxArchivos, arriba, cargando[, imagenes, dibujoApp] } */
export function useSubirProduccion() {
  const { user } = useAuth();
  const puede = !!user && ROLES_VEN_CARPETA.includes(user.rol);
  const [estado, setEstado] = useState(() => (puede && resultado && usuarioConsultado === user?.id
    ? { ...resultado, cargando: false }
    : { ...APAGADO, cargando: puede }));
  useEffect(() => {
    if (!puede) { setEstado({ ...APAGADO, cargando: false }); return undefined; }
    let vivo = true;
    leer(user.id).then((r) => { if (vivo) setEstado({ ...r, cargando: false }); });
    return () => { vivo = false; };
  }, [puede, user?.id]);
  return estado;
}
