// 12-dic-2026 · El modo de pantalla se decide al cargar el documento.
import { useSyncExternalStore } from 'react';
import { comprobarMarco, crearMarco, enviarAlInicio, marcoDelInicio } from './protocolo.js';
import { ubicacionDe } from '../services/cuentas3gValores.js';

const bandera = import.meta.env.VITE_PLANTA_EN_MARCO;
const ventana = typeof window === 'undefined' ? undefined : window;
export const marco = crearMarco(ventana, bandera);
export const enMarco = () => marco.estado() === 'activo';
export const avisar = marco.avisar;
export const useEstadoMarco = () => useSyncExternalStore(marco.suscribir, marco.estado, marco.estado);
export const useEnMarco = () => useSyncExternalStore(marco.suscribir, enMarco, enMarco);

// 12-dic-2026 · En las entradas, la marca viaja en el destino de Cuentas 3G.
export const entradaDelInicio = () => marcoDelInicio(ventana, bandera);
export const entradaEnMarco = (destino) => entradaDelInicio() && Boolean(destino &&
  comprobarMarco(ventana, bandera, ubicacionDe(destino)?.search || '') === 'activo');
export const avisarAccesoDeEntrada = (destino, motivo) => {
  if (entradaEnMarco(destino)) enviarAlInicio(ventana, 'necesita-entrar', { motivo });
};

// 12-dic-2026 · También se protege el formulario si la SPA llega a /login sin cargar su cabecera.
export const entradaIncrustada = bandera === '1' && Boolean(ventana && ventana.self !== ventana.top);
