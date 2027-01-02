// N.º 38 (junta con Isa del 5-dic-2026) · Los planos de las obras de 2027 guardados en B2 (TALLER_PRODUCCION_B2). La lista
// de la terminal no trae ligas (es pública): cada plano se pide al servidor con el código de la pantalla (abrirPlano →
// GET /api/produccion/terminal/:id/plano) cuando se abre en el visor, y se enseña desde la memoria de la pantalla (blob).
// Esa copia no vence: el plano abierto nunca se recarga solo ni pierde su página. Al cerrar el visor (o salir) se suelta la
// memoria y al volver a abrirlo se pide otra vez. Con planos de Drive no hace nada (como hoy), salvo los que traen
// `porServidor` (23-dic-2026, COPIA_DRIVE): se piden igual que los de B2.
import { useEffect, useRef, useState } from 'react';
import { motivoPlano, sePideAlServidor } from './obrasPiso';

const soltar = (memoria) => {
  // 2-ene-2027 · Al cerrar tampoco deben quedar reintentos pendientes.
  for (const v of memoria.values()) {
    if (v.espera) clearTimeout(v.espera);
    if (v.src) URL.revokeObjectURL(v.src);
  }
  memoria.clear();
};

// 2-ene-2027 · Dos esperas para que pase el apuro de la copia, que puede durar 15 segundos.
const esperas = [5000, 10000];
const pasajero = (error) => error?.response
  ? [408, 429, 502, 503, 504].includes(error.response.status)
  : error?.code !== 'ERR_CANCELED' && error?.name !== 'AbortError';

// 2-ene-2027 · Cada intento pertenece al visor que lo pidió. Reintentar sustituye el error por una petición nueva.
export function cargarPlano(mapa, obraId, archivo, abrirPlano, actualizar) {
  const { id } = archivo;
  const turno = { cargando: true };
  mapa.set(id, turno);
  actualizar();
  const pedir = async (intento) => {
    if (mapa.get(id) !== turno) return;
    try {
      const blob = await abrirPlano(obraId, archivo);
      if (mapa.get(id) !== turno) return;
      mapa.set(id, { src: URL.createObjectURL(blob) });
    } catch (error) {
      if (mapa.get(id) !== turno) return;
      if (archivo.reintentar && pasajero(error) && intento < esperas.length) {
        turno.espera = setTimeout(() => pedir(intento + 1), esperas[intento]);
        return;
      }
      const fallo = { error: motivoPlano(error, archivo) };
      if (archivo.reintentar && ![403, 404].includes(error?.response?.status)) {
        fallo.reintentar = () => {
          if (mapa.get(id) === fallo) cargarPlano(mapa, obraId, archivo, abrirPlano, actualizar);
        };
      }
      mapa.set(id, fallo);
    }
    actualizar();
  };
  Promise.resolve().then(() => pedir(0));
}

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
    // 2-ene-2027 · Sin la marca del servidor se mantiene un solo intento.
    cargarPlano(memoria.current, obraId, actual, abrirPlano, () => setVuelta((n) => n + 1));
  }, [idB2, obraId, abrirPlano]); // eslint-disable-line react-hooks/exhaustive-deps -- `actual` es el plano de idB2

  // Visor cerrado: se suelta la memoria (y al salir de la pantalla también)
  const abierto = Boolean(visor);
  useEffect(() => { if (!abierto) soltar(memoria.current); }, [abierto]);
  useEffect(() => { const mapa = memoria.current; return () => soltar(mapa); }, []);

  return Object.fromEntries(memoria.current);
}
