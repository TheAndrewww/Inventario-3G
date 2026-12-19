/**
 * Pausar o reanudar un proyecto desde la ventana del Índice de Oficina (19-dic-2026, pedido del dueño).
 * Es la MISMA pausa del tablero de producción (pausado, pausado_en y su motivo). El Índice y Planta no comparten número:
 * se busca por nombre, y si hay duda no se toca nada.
 */
import { ProduccionProyecto } from '../models/index.js';

const plano = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const marca = (t) => (plano(t).match(/\b(MTO|GTIA)\b/) || [])[1] || 'NUEVO';
/** [cliente, detalle] sin la marca del servicio: «CLUB UNO | RICARDO / MTO» → ['CLUB UNO', 'RICARDO']. */
const partes = (t) => {
    const [cliente, ...resto] = plano(t).split(/\s+[-/|]\s+|\s*[|/]\s*/);
    return [cliente, resto.filter((x) => x && !/^(MTO|GTIA)( [IVX\d]+)?$/.test(x)).join(' ')];
};

/**
 * El proyecto de Planta que corresponde a un nombre del Índice. Primero el nombre igual; si no, el mismo cliente y servicio
 * cuando uno de los dos no trae detalle y es el único. Ante la duda, null. Pura.
 */
export function proyectoDeNombre(nombre, proyectos) {
    const n = plano(nombre);
    if (!n) return null;
    const iguales = proyectos.filter((p) => plano(p.nombre) === n);
    if (iguales.length) return iguales.length === 1 ? iguales[0] : null;
    const [cliente, detalle] = partes(nombre);
    if (cliente.split(' ').length < 2) return null;
    const mismos = proyectos.filter((p) => partes(p.nombre)[0] === cliente && marca(p.nombre) === marca(nombre));
    return mismos.length === 1 && (!detalle || !partes(mismos[0].nombre)[1]) ? mismos[0] : null;
}

const abiertos = (p) => p && p.activo !== false && p.etapa_actual !== 'completado';
const vista = (p) => ({ id: p.id, nombre: p.nombre, pausado: !!p.pausado, motivo: p.pausado ? p.pausado_motivo || null : null, desde: p.pausado ? p.pausado_en || null : null });
const deLaBase = {
    listar: () => ProduccionProyecto.findAll({ where: { activo: true }, attributes: ['id', 'nombre', 'activo', 'etapa_actual', 'pausado', 'pausado_en', 'pausado_motivo'] }),
    buscar: (id) => ProduccionProyecto.findByPk(id)
};

/** Cómo está en Planta: { proyecto: {id, nombre, pausado, motivo} | null }. */
export async function pausaDeOficina({ nombre }, s = deLaBase) {
    const p = proyectoDeNombre(nombre, (await s.listar()).filter(abiertos));
    return { proyecto: p ? vista(p) : null };
}

export async function pausarDesdeOficina({ id, nombre, pausar, motivo, usuario }, s = deLaBase) {
    const p = await s.buscar(id);
    if (!abiertos(p)) return { status: 404, error: 'Ese proyecto ya no está abierto en Planta.' };
    if (plano(p.nombre) !== plano(nombre)) return { status: 409, error: 'El proyecto cambió en Planta. Ciérralo y vuelve a abrirlo.' };
    if (!!p.pausado === pausar) return { status: 409, error: pausar ? `${p.nombre} ya estaba en pausa.` : `${p.nombre} ya no estaba en pausa.` };
    await p.update({ pausado: pausar, pausado_en: pausar ? new Date() : null, pausado_motivo: pausar ? motivo : null });
    console.log(`⏸️ Oficina (${usuario?.nombre || 'sin nombre'}): "${p.nombre}" ${pausar ? 'pausado' : 'reanudado'}`);
    return { ok: true, proyecto: vista(p), mensaje: pausar ? `${p.nombre} quedó en pausa.` : `${p.nombre} sigue en producción.` };
}
