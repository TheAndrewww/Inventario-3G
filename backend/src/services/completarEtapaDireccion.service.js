/**
 * Completar una etapa desde el widget «Producción» del panel de Dirección (19-dic-2026, pedido del dueño).
 * Usa los MISMOS controladores que el tablero de Planta: el mismo aval de Calidad, el mismo avance y el mismo aviso al grupo.
 * Antes vuelve a leer la obra: si la etapa ya se completó o cambió, no hace nada.
 */
import { ProduccionProyecto } from '../models/index.js';
import { completarEtapa, completarSubEtapa } from '../controllers/produccion.controller.js';
import { completables } from '../panelAlmacen/produccion.js';

const NOMBRES = {
    diseno: 'Diseño', compras: 'Compras', produccion: 'Producción',
    manufactura: 'Manufactura', herreria_armado: 'Soldadura', herreria_pintado: 'Pintura'
};
const PRINCIPALES = ['diseno', 'compras', 'produccion'];
const DESTINOS = { compras: 'Pasó a Compras.', produccion: 'Pasó a Producción.', instalacion: 'Pasó a Preparado.' };
const enCurso = new Set();

/** Corre un controlador de Express y devuelve lo que contestó. */
const correr = (fn, req) => new Promise((listo, falla) => {
    let status = 200;
    const res = { status(c) { status = c; return res; }, json(cuerpo) { listo({ status, cuerpo }); return res; } };
    Promise.resolve(fn(req, res)).catch(falla);
});

export async function completarDesdeDireccion({ id, etapa, usuario }, servicios = {}) {
    const s = { buscar: (n) => ProduccionProyecto.findByPk(n), completarEtapa, completarSubEtapa, ...servicios };
    if (!Object.hasOwn(NOMBRES, etapa)) return { status: 400, error: 'Etapa no válida.' };
    // Dos toques seguidos sobre la misma obra no deben cerrar también la etapa siguiente.
    if (enCurso.has(id)) return { status: 409, error: 'Esa obra se está actualizando. Espera un momento.' };
    enCurso.add(id);
    try {
        const p = await s.buscar(id);
        if (!p || p.activo === false) return { status: 404, error: 'Esa obra ya no está activa en Planta.' };
        if (p.pausado) return { status: 409, error: `${p.nombre} está en pausa. Quita la pausa en Planta para completar etapas.` };
        if (!completables(p).includes(etapa)) return { status: 409, error: `${NOMBRES[etapa]} de ${p.nombre} ya no está pendiente. Actualiza la lista.` };
        const antes = p.etapa_actual;
        const principal = PRINCIPALES.includes(etapa);
        const { status, cuerpo } = await correr(principal ? s.completarEtapa : s.completarSubEtapa,
            { params: { id: String(id) }, body: principal ? {} : { subEtapa: etapa }, query: {}, usuario });
        if (status >= 400 || cuerpo?.success !== true) {
            return { status: status >= 400 && status < 500 ? status : 502, error: cuerpo?.message || 'Planta no pudo completar la etapa.' };
        }
        const ahora = cuerpo.data?.proyecto?.etapa_actual;
        const sigue = cuerpo.data?.esperaCalidad ? 'Espera el aval de Calidad.' : ahora !== antes ? DESTINOS[ahora] : '';
        return { ok: true, mensaje: [`${NOMBRES[etapa]} completada · ${p.nombre}.`, sigue].filter(Boolean).join(' ') };
    } finally {
        enCurso.delete(id);
    }
}
