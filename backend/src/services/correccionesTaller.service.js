import { createHash } from 'node:crypto';
import { Op, literal } from 'sequelize';
import { Configuracion, ProduccionProyecto, sequelize } from '../models/index.js';
import { respetarEdicionesManuales } from '../config/correccionesTaller.js';
import { calidadAvalCierra } from '../utils/banderasCalidad.js';

// 11-dic-2026 · Guardar correcciones y propuestas junto al cambio, con la tabla de configuración que ya existe.
const PREFIJO = 'taller-correcciones:';
const claveDe = (tipo, id) => `${PREFIJO}${tipo}:${id}`;

// 11-dic-2026 · Escribir únicamente cuando cambió el registro leído bajo el candado.
const conRegistro = async (clave, transaction, aplicar) => {
    const fila = await Configuracion.findOne({ where: { clave }, transaction });
    const registro = fila ? JSON.parse(fila.valor) : {};
    const anterior = JSON.stringify(registro);
    const salida = await aplicar(registro);
    const valor = JSON.stringify(registro);
    if (valor !== anterior) {
        if (fila) await fila.update({ valor }, { transaction });
        else await Configuracion.create({ clave, valor, descripcion: 'Correcciones y propuestas del Taller' }, { transaction });
    }
    return salida;
};

export const conCorreccionTaller = async (tipo, id, aplicar) => {
    if (!respetarEdicionesManuales()) return aplicar(null, undefined);
    const clave = claveDe(tipo, id);
    return sequelize.transaction(async (transaction) => {
        await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:clave))', {
            replacements: { clave }, transaction
        });
        return conRegistro(clave, transaction, registro => aplicar(registro, transaction));
    });
};

// 11-dic-2026 · Usar el orden de Calidad: candado en memoria, renglón de la obra y luego su registro.
export const conCorreccionDeEtapa = async (id, leer, aplicar) => {
    if (!respetarEdicionesManuales()) return aplicar(await leer());
    const guardar = () => sequelize.transaction(async (transaction) => {
        const obra = await leer({ transaction, lock: transaction.LOCK.UPDATE });
        if (!obra) return aplicar(obra);
        return conRegistro(claveDe('etapa', id), transaction, async registro => {
            const salida = await aplicar(obra, registro, transaction);
            limpiarEtapasCerradas(registro, obra);
            return salida;
        });
    });
    if (!calidadAvalCierra()) return guardar();
    const { conCandado } = await import('./calidad.service.js');
    return conCandado(`obra:${id}`, guardar);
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
export const listarCorreccionesTaller = async ({ tipo, despues, pendientes = false }) => {
    // 11-dic-2026 · Filtrar antes de paginar para que las lecturas de fuentes no llenen la revisión.
    const valor = `(CASE WHEN "clave" LIKE '${PREFIJO}%' THEN CAST("valor" AS jsonb) ELSE '{}'::jsonb END)`;
    const conPropuestas = `COALESCE(${valor}->'propuestas', '{}'::jsonb) <> '{}'::jsonb`;
    // 11-dic-2026 · La oficina también consulta el origen de los cierres que no tuvieron corrección.
    const conRevision = literal(`(${conPropuestas} OR ${valor}->'manual' IS NOT NULL OR ${valor}->'cierres' IS NOT NULL)`);
    const filas = await Configuracion.findAll({
        where: {
            clave: pendientes
                ? { [Op.or]: ['etapa', 'campana'].map(nombre => ({ [Op.startsWith]: `${PREFIJO}${nombre}:` })) }
                : { [Op.startsWith]: tipo ? `${PREFIJO}${tipo}:` : PREFIJO },
            id: { [Op.gt]: despues },
            ...(pendientes ? { [Op.and]: literal(conPropuestas) }
                : tipo === 'etapa' ? { [Op.and]: conRevision }
                    : !tipo ? { [Op.or]: [{ clave: { [Op.notLike]: `${PREFIJO}etapa:%` } }, conRevision] } : {})
        },
        order: [['id', 'ASC']],
        limit: 101
    });
    const registros = filas.slice(0, 100).map(fila => ({
        clave: fila.clave.slice(PREFIJO.length), ...JSON.parse(fila.valor)
    }));
    const siguiente = filas.length > 100 ? filas[99].id : null;
    if (!pendientes) return { registros, siguiente };

    // 11-dic-2026 · El tablero necesita el nombre aunque la obra ya no esté en su lista de activas.
    const ids = registros.filter(fila => fila.clave.startsWith('etapa:')).map(fila => Number(fila.clave.split(':')[1]));
    const obras = ids.length ? await ProduccionProyecto.findAll({ attributes: ['id', 'nombre'], where: { id: ids } }) : [];
    const nombres = new Map(obras.map(obra => [obra.id, obra.nombre]));
    return { siguiente, registros: registros.map(fila => ({
        clave: fila.clave,
        nombre: nombres.get(Number(fila.clave.split(':')[1])),
        propuestas: Object.entries(fila.propuestas).map(([clave, propuesta]) => ({
            clave, etapa: propuesta.etapa, origen: propuesta.origen, fecha: propuesta.fecha,
            nota: propuesta.nota ?? propuesta.motivo, entregado: propuesta.entregado
        }))
    })) };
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

// 11-dic-2026 · Distinguir una reapertura de un cierre incluso cuando el tablero queda en la misma columna.
const etapaCerrada = (obra, etapa) => obra.etapa_actual === 'completado'
    || (CAMPOS_ETAPA[etapa] ?? []).some(campo => Boolean(obra[campo]))
    || (etapa?.startsWith('herreria_') && Boolean(obra.herreria_completado));

// 11-dic-2026 · Conservar la corrección general y retirar las marcas y propuestas de las etapas resueltas.
const limpiarEtapasCerradas = (registro, obra) => {
    for (const etapa of Object.keys(registro.etapas ?? {})) {
        if (etapaCerrada(obra, etapa)) delete registro.etapas[etapa];
    }
    for (const [clave, propuesta] of Object.entries(registro.propuestas ?? {})) {
        if (!clave.startsWith('puerta:')) continue;
        const vigente = correccionParaCierre(registro, obra, propuesta.etapa);
        if (!vigente || vigente.fecha !== propuesta.correccion?.fecha) quitarPropuesta(registro, clave);
    }
};

// 11-dic-2026 · El aval ya tiene bloqueado el renglón y puede retirar las marcas en su propia transacción.
export const limpiarTrasAval = (obra, transaction) => {
    if (transaction && respetarEdicionesManuales()) {
        return conRegistro(claveDe('etapa', obra.id), transaction, registro => limpiarEtapasCerradas(registro, obra));
    }
};

export const anotarEtapaManual = (registro, obra, previa, quien, etapa, cerrada = false) => {
    if (!registro) return;
    const manual = { quien, fecha: new Date().toISOString(), de: previa, a: obra.etapa_actual };
    registro.manual = manual;
    registro.etapas ??= {};
    for (const [nombre, campos] of Object.entries(CAMPOS_ETAPA)) {
        const volvioAProduccion = etapa === 'produccion' && previa === 'instalacion' && ['manufactura', 'herreria'].includes(nombre);
        if (nombre !== etapa && !volvioAProduccion && !campos.some(campo => obra.changed(campo))) continue;
        if (etapaCerrada(obra, nombre) || (cerrada && nombre === etapa)) delete registro.etapas[nombre];
        else registro.etapas[nombre] = { ...manual, abierta: true };
    }
    for (const origen of ['indice', 'libro']) {
        if (registro[origen]) delete registro[origen].cambioDespues;
        quitarPropuesta(registro, origen);
    }
};

// 11-dic-2026 · Solo una transición de Entregado posterior a la corrección deja pasar a la fuente.
export const compararFuenteEtapa = (registro, obra, origen, entregado, { leidoEn, actualizado, observacion } = {}) => {
    if (!registro) return { proteger: false };
    const marca = Boolean(entregado);
    const guardada = registro[origen];
    const manual = registro.manual;
    const fechaManual = manual ? Date.parse(manual.fecha) : 0;
    // 11-dic-2026 · Si es la primera lectura con corrección, una observación anterior es la única referencia en memoria.
    const observadaAntes = observacion?.momento <= fechaManual ? observacion : undefined;
    const anterior = manual ? guardada ?? observadaAntes
        : observacion?.momento > (guardada?.momento ?? 0) ? observacion : guardada;
    const momento = Date.parse(actualizado) || leidoEn || Date.now();
    if (anterior?.momento > momento) return { proteger: true };
    const referencia = anterior?.entregado ?? (origen === 'indice' && !manual ? obra.etapa_actual === 'completado' : marca);
    const posterior = manual && momento > fechaManual;
    const transicion = Boolean(posterior && marca !== referencia);
    const cambioDespues = Boolean(guardada?.cambioDespues || transicion);
    // 11-dic-2026 · Una E igual al estado de la obra sirve de referencia sin crear ni reescribir una fila.
    if (manual || origen === 'libro' || marca !== referencia) {
        registro[origen] = { entregado: marca, momento, ...(cambioDespues ? { cambioDespues } : {}) };
    }

    const proteger = Boolean(manual && !cambioDespues);
    let propuesta;
    if (proteger && marca !== (obra.etapa_actual === 'completado')) {
        if (registro.propuestas?.[origen]?.entregado !== marca) quitarPropuesta(registro, origen);
        propuesta = dejarPropuesta(registro, origen, { origen, entregado: marca, etapa: obra.etapa_actual, correccion: manual });
    } else quitarPropuesta(registro, origen);
    return { proteger, transicion, propuesta };
};

// 11-dic-2026 · Los cierres de puerta consultan los sellos que pueden modificar, incluida la herrería completa.
export const correccionParaCierre = (registro, obra, etapa) => {
    const etapas = registro?.etapas;
    if (!etapas || !etapa || etapaCerrada(obra, etapa)) return null;
    const otra = etapa === 'herreria_armado' ? 'herreria_pintado' : 'herreria_armado';
    const afectadas = etapa === 'herreria' ? ['herreria', 'herreria_armado', 'herreria_pintado']
        : etapa.startsWith('herreria_') && etapaCerrada(obra, otra) ? [etapa, 'herreria'] : [etapa];
    // 11-dic-2026 · Los registros anteriores solo prueban una reapertura si cambió la etapa hacia atrás.
    const reabiertaAntes = { diseno: 'diseno', compras: 'compras', manufactura: 'produccion', herreria: 'produccion', instalacion: 'instalacion' };
    const etapaSiguiente = { diseno: 'compras', compras: 'produccion', produccion: 'instalacion', instalacion: 'completado' };
    return afectadas.filter(nombre => !etapaCerrada(obra, nombre)).map(nombre => {
        const dato = etapas[nombre];
        if (dato?.abierta === true) return dato;
        return dato && dato.abierta === undefined && reabiertaAntes[nombre] === dato.a
            && etapaSiguiente[dato.a] && etapaSiguiente[dato.a] === dato.de ? dato : null;
    }).filter(Boolean).sort((a, b) => b.fecha.localeCompare(a.fecha))[0] ?? null;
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
