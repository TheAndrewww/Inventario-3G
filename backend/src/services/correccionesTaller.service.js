import { createHash } from 'node:crypto';
import { Op } from 'sequelize';
import { Configuracion, sequelize } from '../models/index.js';
import { respetarEdicionesManuales } from '../config/correccionesTaller.js';

// 11-dic-2026 · Guardar correcciones y propuestas junto al cambio, con la tabla de configuración que ya existe.
const PREFIJO = 'taller-correcciones:';
const claveDe = (tipo, id) => `${PREFIJO}${tipo}:${id}`;
export const conCorreccionTaller = async (tipo, id, aplicar) => {
    if (!respetarEdicionesManuales()) return aplicar(null, undefined);
    const clave = claveDe(tipo, id);
    return sequelize.transaction(async (transaction) => {
        await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:clave))', {
            replacements: { clave }, transaction
        });
        const fila = await Configuracion.findOne({ where: { clave }, transaction });
        const registro = fila ? JSON.parse(fila.valor) : {};
        const anterior = JSON.stringify(registro);
        const salida = await aplicar(registro, transaction);
        const valor = JSON.stringify(registro);
        if (valor !== anterior) {
            if (fila) await fila.update({ valor }, { transaction });
            else await Configuracion.create({ clave, valor, descripcion: 'Correcciones y propuestas del Taller' }, { transaction });
        }
        return salida;
    });
};

// 11-dic-2026 · Las vueltas y los reintentos iguales dejan una sola propuesta pendiente.
export const dejarPropuesta = (registro, clave, datos) => {
    registro.propuestas ??= {};
    return registro.propuestas[clave] ??= { ...datos, fecha: new Date().toISOString() };
};

export const quitarPropuesta = (registro, clave) => {
    if (registro?.propuestas) delete registro.propuestas[clave];
};

// 11-dic-2026 · La oficina puede consultar las propuestas persistidas y los cierres anotados.
export const listarCorreccionesTaller = async ({ tipo, despues }) => {
    const filas = await Configuracion.findAll({
        where: {
            clave: { [Op.startsWith]: tipo ? `${PREFIJO}${tipo}:` : PREFIJO },
            id: { [Op.gt]: despues }
        },
        order: [['id', 'ASC']],
        limit: 101
    });
    return {
        registros: filas.slice(0, 100).map(fila => ({
            clave: fila.clave.slice(PREFIJO.length), ...JSON.parse(fila.valor)
        })),
        siguiente: filas.length > 100 ? filas[99].id : null
    };
};

// 11-dic-2026 · Cada factura y partida conserva su propia evidencia, también en los reintentos.
export const huellaCorreccion = (datos) =>
    createHash('sha256').update(JSON.stringify(datos)).digest('hex').slice(0, 24);

// 11-dic-2026 · Registrar los sellos que una corrección humana dejó y reiniciar la comparación con las fuentes.
const CAMPOS_ETAPA = {
    diseno: ['diseno_completado_en'],
    compras: ['compras_completado_en'],
    manufactura: ['manufactura_completado', 'manufactura_completado_en'],
    herreria: ['herreria_completado', 'herreria_completado_en'],
    herreria_armado: ['herreria_armado_completado'],
    herreria_pintado: ['herreria_pintado_completado'],
    instalacion: ['instalacion_completado_en']
};

export const anotarEtapaManual = (registro, obra, previa, quien, etapa) => {
    if (!registro) return;
    const manual = { quien, fecha: new Date().toISOString(), de: previa, a: obra.etapa_actual };
    registro.manual = manual;
    registro.etapas ??= {};
    for (const [nombre, campos] of Object.entries(CAMPOS_ETAPA)) {
        if (nombre !== etapa && !campos.some(campo => obra.changed(campo))) continue;
        registro.etapas[nombre] = manual;
        for (const clave of Object.keys(registro.propuestas ?? {})) {
            if (clave.startsWith(`puerta:${nombre}:`)) quitarPropuesta(registro, clave);
        }
    }
    for (const origen of ['indice', 'libro']) {
        if (registro[origen]) delete registro[origen].cambioDespues;
        quitarPropuesta(registro, origen);
    }
};

// 11-dic-2026 · Solo una transición de Entregado posterior a la corrección deja pasar a la fuente.
export const compararFuenteEtapa = (registro, obra, origen, entregado, { leidoEn, actualizado } = {}) => {
    if (!registro) return { proteger: false };
    const marca = Boolean(entregado);
    const anterior = registro[origen];
    const momento = Date.parse(actualizado) || leidoEn || Date.now();
    const manual = registro.manual;
    if (anterior?.momento > momento) return { proteger: true };
    const referencia = anterior?.entregado ?? marca;
    const posterior = manual && momento > Date.parse(manual.fecha);
    const transicion = Boolean(posterior && marca !== referencia);
    const cambioDespues = Boolean(anterior?.cambioDespues || transicion);
    registro[origen] = { entregado: marca, momento, ...(cambioDespues ? { cambioDespues } : {}) };

    const proteger = Boolean(manual && !cambioDespues);
    let propuesta;
    if (proteger && marca !== (obra.etapa_actual === 'completado')) {
        if (registro.propuestas?.[origen]?.entregado !== marca) quitarPropuesta(registro, origen);
        propuesta = dejarPropuesta(registro, origen, { origen, entregado: marca, etapa: obra.etapa_actual, correccion: manual });
    } else quitarPropuesta(registro, origen);
    return { proteger, transicion, propuesta };
};

// 11-dic-2026 · Los cierres de puerta consultan los sellos que pueden modificar, incluida la herrería completa.
export const correccionParaCierre = (registro, etapa) => {
    const etapas = registro?.etapas;
    if (!etapas) return null;
    const afectadas = etapa === 'herreria' ? ['herreria', 'herreria_armado', 'herreria_pintado']
        : etapa.startsWith('herreria_') ? [etapa, 'herreria'] : [etapa];
    return afectadas.map(nombre => etapas[nombre]).filter(Boolean).sort((a, b) => b.fecha.localeCompare(a.fecha))[0] ?? null;
};

// 11-dic-2026 · Una factura sin hora del mismo día queda para revisión si ya hubo una corrección.
const diaDeMexico = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' });
export const facturaEsPosterior = (fecha, correccion) => {
    const texto = String(fecha ?? '').trim();
    const dia = texto.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return false;
    const calendario = new Date(dia);
    if (!Number.isFinite(calendario.getTime()) || calendario.toISOString().slice(0, 10) !== dia) return false;
    if (texto === dia) return dia > diaDeMexico.format(new Date(correccion.fecha));
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(texto)) return false;
    const instante = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(texto) ? texto : `${texto}-06:00`;
    return Date.parse(instante) > Date.parse(correccion.fecha);
};


// 11-dic-2026 · Identificar la celda antes de que exista para que la pantalla y la puerta compartan el bloqueo.
export const claveCampana = ({ year, quarter, area, week }) => [year, quarter, area, week].join('-');

// 11-dic-2026 · Mostrar la propuesta del barrido en la misma fila que revisa Compras.
export const propuestasDeCompras = async (ids) => {
    if (!ids.length) return new Map();
    const filas = await Configuracion.findAll({
        where: { clave: ids.map(id => claveDe('cantidad', id)) }
    });
    return new Map(filas.map(fila => [Number(fila.clave.split(':').at(-1)), JSON.parse(fila.valor).propuestas?.barrido]));
};
