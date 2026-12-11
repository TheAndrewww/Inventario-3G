// 10-dic-2026 · Calendario y TV usan el mes resuelto en México por el servidor al pedir «hoy».
export async function cargarMesCalendario({ meses, mes, automatico, leerMes, leerEquipos }) {
    const peticionActual = leerMes(mes, automatico ? { hoy: '1' } : undefined);
    // 11-dic-2026 · Se aprovecha una respuesta inmediata. Si hay que esperar, se empieza con el mes de la pantalla.
    const inmediata = await Promise.race([peticionActual, null]);
    const operativoInicial = automatico ? inmediata?.mesOperativo : null;
    const leerResto = (operativo) => {
        const mesCargado = operativo?.mes ?? mes;
        const i = meses.indexOf(mesCargado);
        const anterior = meses[(i + 11) % 12];
        const siguiente = meses[(i + 1) % 12];
        const conAnio = (delta) => operativo ? { anio: operativo.anio + Math.floor((i + delta) / 12) } : undefined;
        return Promise.all([
            leerMes(siguiente, conAnio(1)),
            leerMes(anterior, conAnio(-1)).catch(() => ({ data: null })),
            leerEquipos(mesCargado, operativo ? { ...conAnio(0), hoy: '1' } : undefined)
        ]);
    };
    const inicial = leerResto(operativoInicial);
    // 11-dic-2026 · Si cambia el mes, las peticiones del mes descartado pueden fallar sin afectar el resultado.
    inicial.catch(() => {});
    const actual = inmediata ?? await peticionActual;
    const operativo = automatico ? actual.mesOperativo : null;
    // 11-dic-2026 · Ante una falla histórica se conserva la vista anterior y se muestra el error de carga.
    if (actual.avisoHistorico) throw new Error(actual.avisoHistorico);
    const cambioDeMes = operativo && operativo.mes !== (operativoInicial?.mes ?? mes);
    const [calendarioSiguiente, calendarioAnterior, equipos] = await (cambioDeMes ? leerResto(operativo) : inicial);
    if (equipos.avisoHistorico) throw new Error(equipos.avisoHistorico);
    let distribucion = equipos.data;
    if (!operativo && !distribucion?.equipos?.length) {
        const anterior = meses[(meses.indexOf(mes) + 11) % 12];
        const respaldo = await leerEquipos(anterior).catch(() => null);
        if (respaldo?.data?.equipos?.length) distribucion = respaldo.data;
    }
    return { actual, calendarioSiguiente, calendarioAnterior, distribucion, operativo };
}
