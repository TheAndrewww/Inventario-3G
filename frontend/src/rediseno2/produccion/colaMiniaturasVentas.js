// TAL-06 (10-dic-2026): limita las miniaturas de Ventas para dejar lugar al visor.
/** @param {number} maximo */
export function crearCola(maximo) {
  /** @type {Array<() => void>} */
  const espera = [];
  let activas = 0;

  function avanzar() {
    if (activas < maximo) espera.shift()?.();
  }

  /**
   * @param {AbortSignal} signal
   * @returns {Promise<() => void>}
   */
  function pedirTurno(signal) {
    return new Promise((resolver, rechazar) => {
      if (signal.aborted) {
        rechazar(signal.reason);
        return;
      }

      const alAbortar = () => {
        // TAL-06 (10-dic-2026): un turno entregado ya no pertenece a la fila.
        const indice = espera.indexOf(darTurno);
        if (indice !== -1) espera.splice(indice, 1);
        rechazar(signal.reason);
      };

      const darTurno = () => {
        signal.removeEventListener('abort', alAbortar);
        activas += 1;

        let liberado = false;
        resolver(() => {
          if (liberado) return;
          liberado = true;
          activas -= 1;
          avanzar();
        });
      };

      espera.push(darTurno);
      signal.addEventListener('abort', alAbortar, { once: true });
      avanzar();
    });
  }

  return { pedirTurno, enEspera: () => espera.length, activas: () => activas };
}

// TAL-06 (10-dic-2026): reconoce Ventas por el almacén o por el prefijo del archivo.
/** @param {{ almacen?: string, id?: unknown } | null} [archivo] */
export function esArchivoDeVentas(archivo) {
  return archivo?.almacen === 'ventas' || (typeof archivo?.id === 'string' && archivo.id.startsWith('ven.'));
}
