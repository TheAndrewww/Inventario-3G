// 2-ene-2027 (el dueño: «siguen las acciones ocultas») · En la Lista de Dirección cada etapa es su propio botón.
// La pendiente se completa con 5 s para deshacer (el aviso al grupo sale hasta que se guarda) y la terminada pregunta antes de abrirse.
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Undo2 } from '../../iconos-3g';
import { confirmarG3 } from '../../diseno-3g/dialogosG3';

const ESPERA_DESHACER = 5000;

const EFECTO = {
  instalacion: 'Manufactura y Herrería también quedan pendientes otra vez.',
  herreria: 'Soldadura y Pintura quedan pendientes otra vez.',
};

export function BotonEtapa({ proyecto: p, paso, alMover, children }) {
  const [fase, cambiar] = useState(null); // null | 'espera' | 'guardando'
  const reloj = useRef(null);
  const vivo = useRef(true);
  const actual = useRef({});
  useEffect(() => { actual.current = { alMover, hecho: paso.hecho, id: p.id, clave: paso.clave }; });

  const guardar = async (completado) => {
    reloj.current = null;
    const { alMover: mover, hecho, id, clave } = actual.current;
    if (Boolean(hecho) !== completado) {
      if (vivo.current) cambiar('guardando');
      await mover(id, clave, completado);
    }
    if (vivo.current) cambiar(null);
  };
  const ultimoGuardar = useRef(guardar);
  useEffect(() => { ultimoGuardar.current = guardar; });
  // Si el renglón se quita antes de los 5 s (un filtro, otra pestaña), lo que ya se tocó se guarda; no se pierde.
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
      if (reloj.current) { clearTimeout(reloj.current); ultimoGuardar.current(true); }
    };
  }, []);

  const tocar = async () => {
    if (fase) return;
    if (!paso.hecho) {
      cambiar('espera');
      reloj.current = setTimeout(() => ultimoGuardar.current(true), ESPERA_DESHACER);
      return;
    }
    const si = await confirmarG3({
      titulo: `¿Volver a abrir ${paso.nombre} de «${p.nombre}»?`,
      datos: [['Queda pendiente', EFECTO[paso.clave] || paso.nombre]],
      confirmar: 'Volver a abrir', cancelar: 'No cambiar',
    });
    if (si) await guardar(false);
  };
  const deshacer = () => { clearTimeout(reloj.current); reloj.current = null; cambiar(null); };

  if (fase === 'espera') {
    return (
      <button type="button" className="r2-dir-etapa r2-dir-etapa--espera" onClick={deshacer}
        aria-label={`Deshacer: ${paso.nombre} de ${p.nombre}`}>
        <strong><CheckCircle2 size={15} aria-hidden="true" />{paso.nombre}</strong>
        <span role="status">Completada</span>
        <span className="r2-dir-deshacer"><Undo2 size={14} aria-hidden="true" />Deshacer</span>
      </button>
    );
  }
  return (
    <button type="button" className="r2-dir-etapa" onClick={tocar} disabled={fase === 'guardando'} aria-busy={fase === 'guardando' || undefined}
      aria-label={`${paso.hecho ? 'Volver a abrir' : 'Completar'} ${paso.nombre} de ${p.nombre}`}
      title={paso.hecho ? 'Terminada. Toca para volver a abrirla' : `Toca para completar ${paso.nombre}`}>
      {fase === 'guardando' ? <><strong>{paso.nombre}</strong><span role="status">Guardando…</span></> : children}
    </button>
  );
}
