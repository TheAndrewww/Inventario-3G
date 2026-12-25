/**
 * La puerta de la copia de Drive (Operación), de mentira y en memoria (23-dic-2026). Contesta con la forma del contrato y
 * anota cada petición. Todos los ids, nombres y direcciones son inventados.
 *
 *   const copia = crearCopiaDeMentira({ id: { nombre, padreId, … } });
 *   globalThis.fetch = copia.pedir;
 *   copia.responder = (operacion, peticion) => Response | null;   // null = la respuesta normal
 */
export const ENV_COPIA = { OPERACION_URL: 'https://operacion.ejemplo.invalid', LLAVE_HACIA_OPERACION: 'llave-de-prueba-de-la-copia' };
export const INDICE = '2026-12-22';

export const falla = (status, motivo, headers = {}) =>
    Response.json({ error: 'Texto de prueba', ...(motivo ? { motivo } : {}) }, { status, headers });

export const crearCopiaDeMentira = (arbol = {}) => {
    const archivo = (id) => {
        const a = arbol[id];
        const esCarpeta = a.esCarpeta === true;
        return {
            id, nombre: a.nombre, esCarpeta,
            mime: esCarpeta ? 'application/vnd.google-apps.folder' : a.mime ?? a.mimeCopia ?? 'application/pdf',
            mimeCopia: esCarpeta ? null : a.mimeCopia ?? 'application/pdf',
            extension: esCarpeta ? null : a.extension ?? 'pdf',
            bytes: esCarpeta ? null : 9, creado: '2024-03-01T18:00:00.000Z', modificado: '2024-03-02T18:00:00.000Z',
            padreId: a.padreId ?? null, area: 'obra', anio: 2024, disponible: !esCarpeta && a.disponible !== false, vista: a.vista === true
        };
    };
    const hijosDe = (id, soloCarpetas) => Object.keys(arbol)
        .filter((x) => arbol[x].padreId === id && (!soloCarpetas || arbol[x].esCarpeta)).map(archivo);
    const ancestros = (id) => {
        const lista = [];
        for (let p = arbol[id]?.padreId; p; p = arbol[p]?.padreId) lista.push(p);
        return lista;
    };

    const copia = {
        arbol,
        pedidos: [], // { operacion, cuerpo, consulta, opciones }
        responder: () => null,
        de: (operacion) => copia.pedidos.filter((p) => p.operacion === operacion),
        pedir: async (url, opciones) => {
            const direccion = new URL(url);
            const operacion = direccion.pathname.split('/copia-drive/')[1];
            const peticion = {
                operacion, opciones, origen: direccion.origin,
                cuerpo: opciones.body ? JSON.parse(opciones.body) : null, consulta: Object.fromEntries(direccion.searchParams)
            };
            copia.pedidos.push(peticion);
            const propia = await copia.responder(operacion, peticion);
            if (propia) return propia;

            if (operacion === 'hijos') {
                const { carpetas, niveles = 1, soloCarpetas = false } = peticion.cuerpo;
                const salida = {};
                const poner = (id, nivel) => {
                    const hijos = hijosDe(id, soloCarpetas);
                    const estado = arbol[id] ? 'ok' : hijos.length ? 'parcial' : 'no-esta';
                    salida[id] = { estado, anio: estado === 'ok' ? 2024 : null, omitidos: 0, hijos };
                    if (nivel < niveles) for (const h of hijos) if (h.esCarpeta) poner(h.id, nivel + 1);
                };
                for (const id of carpetas) poner(id, 1);
                return Response.json({ indice: INDICE, carpetas: salida });
            }
            if (operacion === 'metadatos') {
                const archivos = {};
                for (const id of peticion.cuerpo.ids) if (arbol[id]) archivos[id] = { ...archivo(id), ancestros: ancestros(id) };
                return Response.json({ indice: INDICE, archivos });
            }
            const { id, como } = peticion.consulta;
            if (!arbol[id] || arbol[id].esCarpeta) return falla(404, 'no-esta');
            if (arbol[id].disponible === false) return falla(409, 'sin-copia');
            if (como !== 'original' && !arbol[id].vista) return falla(415, 'sin-vista');
            const { mimeCopia, vista } = archivo(id);
            return new Response(`${como}:${id}`, {
                headers: { 'Content-Type': como === 'vista' && vista && /^image/.test(mimeCopia) ? 'image/jpeg' : mimeCopia, 'X-3G-Indice': INDICE }
            });
        }
    };
    return copia;
};
