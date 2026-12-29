import { crearMedidor, esDeIA, leerUsoIA } from './medidor.js';

/**
 * 29-dic-2026 · Lo que Planta cuenta para el panel de Sistemas del Inicio (GET /api/inicio3g/v1/metricas): sus peticiones, los
 * errores que escribe con console.error y lo que le pide a la inteligencia artificial. Importarlo no enciende nada; lo enciende
 * server.js al arrancar. En Railway no hay carpeta que sobreviva a una publicación: se queda en memoria y `desde` lo dice.
 */
export const medidor = crearMedidor({ sistema: 'planta' });

/** Los servicios de Gemini piden con axios: se anota la respuesta (o la falla) sin tocarla. */
export const medirAxios = (cliente, m = medidor) => {
    const anotar = (config, datos, falla) => {
        try {
            const de = esDeIA(config?.url);
            if (de) m.anotarIA({ modelo: de.modelo, falla, uso: falla ? null : leerUsoIA(de.proveedor, datos, { modelo: de.modelo }) });
        } catch { /* medir nunca estorba */ }
    };
    cliente.interceptors.response.use(
        (r) => { anotar(r.config, r.data, false); return r; },
        (e) => { anotar(e?.config, null, true); return Promise.reject(e); }
    );
};

export const encenderMedidor = async () => {
    globalThis.fetch = medidor.conIA(globalThis.fetch);
    medidor.escucharConsola();
    medirAxios((await import('axios')).default);
};
