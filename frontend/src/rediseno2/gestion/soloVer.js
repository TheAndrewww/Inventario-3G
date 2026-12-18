// Junta con Isa del 5-dic-2026, n.º 3 (parte del Taller): «el calendario lo muevo todos los días; por eso yo prohíbo que lo
// mueva alguien más». El máster es la agenda de Operación; este calendario es solo para ver. Con la bandera
// TALLER_CALENDARIO_SOLO_VER (servidor, apagada) el encabezado lo dice y a administración le da el botón a la agenda de
// Operación. Lógica PURA (sin React ni peticiones): la usan VistaCalendario.jsx, useCalendarioSoloVer.js y las pruebas.

export const TEXTO_SOLO_VER = 'Solo para ver. Las fechas se mueven en el calendario de Operación.';
export const TEXTO_BOTON_AGENDA = 'Mover en el calendario de Operación';

/** Lo que el servidor contestó (GET /api/calendario/solo-ver) → { activo, liga }. Cualquier otra cosa = apagado. */
export function leerSoloVer(data) {
  const liga = typeof data?.liga === 'string' && /^https:\/\/[a-z0-9.-]+\.3gvelarias\.com\//.test(data.liga) ? data.liga : null;
  return { activo: data?.activo === true, liga: data?.activo === true ? liga : null };
}

/**
 * Lo que cambia en el encabezado del calendario: { ayuda, secundarias }. Apagado: { ayuda: undefined, secundarias: [] }
 * (lo mismo que hoy: sin ayuda y sin botones secundarios). icono: el ícono del botón (la vista lo pasa).
 * fuente: de dónde salió el mes que se ve (`calendario.fuente` del servidor). Solo un mes que sale de la agenda de
 * Operación ('operacion': TALLER_AGENDA_OPERACION=1 y desde su corte, el 3-ene-2027) se mueve allá; un mes de la hoja
 * CALENDARIO (diciembre de 2026, o con la agenda apagada o en ensayo) se sigue moviendo en la hoja: ahí no se dice nada.
 */
export function encabezadoSoloVer(estado, icono = null, fuente = null) {
  if (!estado?.activo || fuente !== 'operacion') return { ayuda: undefined, secundarias: [] };
  return {
    ayuda: TEXTO_SOLO_VER,
    secundarias: estado.liga ? [{ texto: TEXTO_BOTON_AGENDA, icono, href: estado.liga }] : [],
  };
}
