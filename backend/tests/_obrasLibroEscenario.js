/**
 * Frente 09 (5-dic-2026) · Un mismo escenario de pedidos de Operación CON el bloque `libro` para dos usos:
 *   - guardar lo que hace hoy el #28 (tests/obras-libro-apagado.json, generado con el código del #28 antes del frente 09);
 *   - comprobar que con TALLER_LIBRO_OBRAS apagada el resultado sigue siendo ese, idéntico.
 * Solo muestras genéricas: «CLIENTE n», «OBRA n», teléfonos 46200000xx e ID 3G 3G-27-000n.
 */

/** Un pedido con la forma del contrato de Operación (pedidosCambios.ts › pedidoDelContrato) y, si se da, su bloque `libro`. */
export const pedidoConLibro = (n, x = {}, libro) => ({
    id: `ckobra000${n}`,
    cambio: '2027-01-05T18:00:00.000Z',
    fuente: 'panel',
    tipo: 'NUEVO',
    situacion: 'en_carpeta',
    espera: null,
    nombre: `CLIENTE ${n}`,
    telefono: `46200000${String(n).padStart(2, '0')}`,
    fechas: { pedido: '2027-01-05', ingreso: '2027-01-05T12:00:00-06:00', entregaMaxima: '2027-01-21' },
    carpetas: { nombre: `CLIENTE ${n} | CONTACTO / CIUDAD - OBRA ${n} / B`, ventasId: `carpeta-ventas-${n}`, produccionId: `carpeta-produccion-${n}` },
    renglon: null,
    obra: null,
    pregunta: null,
    ...x,
    ...(libro === undefined ? {} : { libro })
});

/** El bloque `libro` del contrato (frentes/01 §5.3) con valores genéricos. */
export const bloqueLibro = (n, x = {}) => ({
    id: `cklibro000${n}`,
    id3g: `3G-27-000${n}`,
    anio: 2027,
    mes: 'ENERO',
    letra: null,
    cancelado: false,
    entregado: false,
    fechaEntregaReal: null,
    fechaEntregaMaxima: '2027-01-21',
    producto: null,
    equipo: null,
    actualizado: '2027-01-05T18:00:00.000Z',
    ...x
});

/** Primera pasada: obras nuevas de todos los casos del frente. */
export const primeraPasada = () => [
    pedidoConLibro(1, {}, bloqueLibro(1, { letra: 'B', producto: 'TOLDO' })),
    pedidoConLibro(2, { tipo: 'MANTENIMIENTO' }, bloqueLibro(2, { producto: 'EXTENSIVO' })),
    pedidoConLibro(3, { tipo: 'GARANTIA' }, bloqueLibro(3, { producto: 'PREMIUM' })),
    pedidoConLibro(4, {}, bloqueLibro(4, { letra: 'C', entregado: true, fechaEntregaReal: '2027-01-18', fechaEntregaMaxima: null })),
    pedidoConLibro(5, {}, bloqueLibro(5, { letra: 'B', cancelado: true, fechaEntregaMaxima: null })),
    pedidoConLibro(6, { tipo: 'MANTENIMIENTO' }, null),
    pedidoConLibro(7, { tipo: 'MANTENIMIENTO' }),
    pedidoConLibro(8, { tipo: 'MANTENIMIENTO' }, bloqueLibro(8, { producto: 'BASICO' }))
];

/** Segunda pasada: los mismos pedidos cambian (CORREGIR PEDIDO, entregado, desmarcado, cancelado). */
export const segundaPasada = () => [
    pedidoConLibro(1, {}, bloqueLibro(1, { letra: 'B', entregado: true, fechaEntregaReal: '2027-01-20', fechaEntregaMaxima: null })),
    pedidoConLibro(4, {}, bloqueLibro(4, { letra: 'C', entregado: false })),
    pedidoConLibro(8, { tipo: 'MANTENIMIENTO', carpetas: { nombre: 'CLIENTE 8 | CONTACTO / CIUDAD - OBRA 8 / MTO', produccionId: 'carpeta-produccion-8' } }, bloqueLibro(8, { producto: 'EXTENSIVO' })),
    pedidoConLibro(2, { tipo: 'MANTENIMIENTO' }, bloqueLibro(2, { producto: 'EXTENSIVO', cancelado: true }))
];

/** La base en memoria (la misma forma que tests/obras-operacion.test.js), con las marcas del libro. */
export const repoEnMemoria = () => {
    const obras = new Map();
    const ids = new Map();
    const marcasLibro = new Map();
    const marcas = [];
    let marca = null;
    let sig = 1;
    return {
        obras, ids, marcas, marcasLibro,
        leerMarca: async () => marca,
        guardarMarca: async (m) => { marca = m; marcas.push(m); },
        buscarObra: async (llave) => obras.get(llave) || null,
        obraActivaConId: async (obraId, llave) => [...obras.values()].map((o) => ({ ...o, obra_id: ids.get(o.id) }))
            .find((o) => o.activo && o.obra_id === obraId && o.spreadsheet_row_id !== llave) || null,
        crearObra: async (datos) => {
            const o = { id: sig++, ...datos };
            Object.defineProperty(o, 'update', { enumerable: false, value: async (c) => Object.assign(o, c) });
            obras.set(datos.spreadsheet_row_id, o);
            return o;
        },
        guardarObraId: async (id, obraId) => { if (!ids.has(id)) ids.set(id, obraId); return 'guardado'; },
        leerMarcasLibro: async (id) => ({ ...(marcasLibro.get(id) || { completo: false, desactivo: false }) }),
        guardarMarcasLibro: async (id, m) => { marcasLibro.set(id, { completo: !!m.completo, desactivo: !!m.desactivo }); }
    };
};

/** Una página de la puerta de mentira por cada lista de pedidos; anota las URL que se pidieron. */
export const fetchDeMentira = (paginas) => {
    const llamadas = [];
    const fn = async (url) => {
        llamadas.push(url);
        const pedidos = paginas[llamadas.length - 1] || [];
        return { ok: true, status: 200, json: async () => ({ hayMas: false, siguiente: { desde: `2027-01-0${5 + llamadas.length}T10:00:00.000Z`, despues: null }, pedidos }) };
    };
    return { fn, llamadas };
};

/** Lo que se compara: cada obra sin fechas de reloj, el ID 3G guardado, los contadores, las URL y las marcas. */
export const foto = (repo, resultados, llamadas) => ({
    obras: [...repo.obras.values()].map((o) => {
        const { fecha_completado, ...resto } = o;
        return { ...resto, fecha_completado: fecha_completado instanceof Date ? 'AHORA' : fecha_completado ?? null, obra_id: repo.ids.get(o.id) ?? null };
    }),
    resultados,
    llamadas,
    marcas: repo.marcas
});

/** Corre las dos pasadas con `env` y devuelve la foto. `O` = el módulo obrasOperacion.service.js. */
export const correrEscenario = async (O, env) => {
    const repo = repoEnMemoria();
    const { fn, llamadas } = fetchDeMentira([primeraPasada(), segundaPasada()]);
    const r1 = await O.sincronizarObrasOperacion({ env, fetchFn: fn, repo });
    const r2 = await O.sincronizarObrasOperacion({ env, fetchFn: fn, repo });
    return { repo, foto: foto(repo, [r1, r2], llamadas) };
};
