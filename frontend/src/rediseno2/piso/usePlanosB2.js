// N.º 38 (junta con Isa del 5-dic-2026) · Los planos de las obras de 2027 guardados en B2 (TALLER_PRODUCCION_B2). La lista
// de la terminal no trae ligas (es pública): cada plano se pide al servidor con el código de la pantalla (abrirPlano →
// GET /api/produccion/terminal/:id/plano) cuando se abre en el visor, y se enseña desde la memoria de la pantalla (blob).
// Esa copia no vence: el plano abierto nunca se recarga solo ni pierde su página. Al cerrar el visor (o salir) se suelta la
// memoria y al volver a abrirlo se pide otra vez. Con planos de Drive no hace nada (como hoy), salvo los que traen
// `porServidor` (23-dic-2026, COPIA_DRIVE): se piden igual que los de B2.
import { useEffect, useRef, useState } from 'react';
import { motivoPlano, sePideAlServidor } from './obrasPiso';

const soltar = (memoria) => {
  for (const v of memoria.values()) if (v.src) URL.revokeObjectURL(v.src);
  memoria.clear();
};

/**
 * visor: { obraId, id } | null · lista: los planos de esa obra (de la terminal) · abrirPlano(obraId, archivo) → Promise<Blob>.
 * → { [id]: { src } | { error } | { cargando: true } }
 */
export function usePlanosB2(visor, lista, abrirPlano) {
  const memoria = useRef(new Map());
  const [, setVuelta] = useState(0);
  const indice = visor ? lista.findIndex((a, i) => (a?.id || `plano-${i}`) === visor.id) : -1;
  const actual = visor ? lista[indice < 0 ? 0 : indice] : null;
  const idB2 = sePideAlServidor(actual) ? actual.id : null;
  const obraId = visor?.obraId;

  useEffect(() => {
    if (!idB2 || !abrirPlano || memoria.current.has(idB2)) return;
    const mapa = memoria.current;
    mapa.set(idB2, { cargando: true });
    setVuelta((n) => n + 1);
    Promise.resolve()
      .then(() => abrirPlano(obraId, actual))
      .then((blob) => {
        const src = URL.createObjectURL(blob);
        // Si el visor se cerró mientras llegaba, no se guarda
        if (mapa.get(idB2)?.cargando) mapa.set(idB2, { src }); else URL.revokeObjectURL(src);
      })
      .catch((error) => { if (mapa.get(idB2)?.cargando) mapa.set(idB2, { error: motivoPlano(error, actual) }); })
      .finally(() => setVuelta((n) => n + 1));
  }, [idB2, obraId, abrirPlano]); // eslint-disable-line react-hooks/exhaustive-deps -- `actual` es el plano de idB2

  // Visor cerrado: se suelta la memoria (y al salir de la pantalla también)
  const abierto = Boolean(visor);
  useEffect(() => { if (!abierto) soltar(memoria.current); }, [abierto]);
  useEffect(() => { const mapa = memoria.current; return () => soltar(mapa); }, []);

  return Object.fromEntries(memoria.current);
}
