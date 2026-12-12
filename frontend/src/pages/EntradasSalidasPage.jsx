import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Factory, Hammer, PaintBucket } from 'lucide-react';
import toast from 'react-hot-toast';
import articulosService from '../services/articulos.service';
import camionetasService from '../services/camionetas.service';
import movimientosService from '../services/movimientos.service';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import VistaEntradasSalidas from '../rediseno2/tickets/VistaEntradasSalidas';
// 11-dic-2026 · La salida nueva conserva la captura y el escáner.
import { registrarSalidaSinTicket } from '../services/salidaSinTicket.service';
import useBusquedaSalidaUbicacion from '../hooks/useBusquedaSalidaUbicacion';

// Áreas de planta que reciben material sin pasar por un ticket de diseño
const AREAS = [
    { valor: 'manufactura', nombre: 'Manufactura', icon: Factory, color: 'amber' },
    { valor: 'herreria', nombre: 'Herrería', icon: Hammer, color: 'red' },
    { valor: 'pintura', nombre: 'Pintura', icon: PaintBucket, color: 'blue' }
];

const formatCantidad = (n) => {
    const v = parseFloat(n) || 0;
    return Number.isInteger(v) ? v : parseFloat(v.toFixed(2));
};

// 11-dic-2026 · La misma lista sirve para los dos modos y para el regreso.
const EntradasSalidasPage = ({ salidaSinTicket = null, modo = null, selectorModo = null }) => {
    const porUbicacion = Boolean(salidaSinTicket) && modo === 'ubicacion';
    const capturarSalida = Boolean(salidaSinTicket) && modo !== 'regreso';
    const [observaciones, setObservaciones] = useState('');
    const [articulos, setArticulos] = useState([]);
    const [camionetas, setCamionetas] = useState([]);
    const [cargando, setCargando] = useState(true);

    const [destino, setDestino] = useState(null);       // { tipo: 'camioneta'|'area', id?, valor?, nombre }
    const [operacion, setOperacion] = useState(modo === 'regreso' ? 'entrada' : 'salida');
    const [seleccionados, setSeleccionados] = useState([]);
    const [busqueda, setBusqueda] = useState('');
    const [guardando, setGuardando] = useState(false);

    // 11-dic-2026 · En el modo por ubicación solo se busca dentro del almacén elegido.
    const ubicacion = useBusquedaSalidaUbicacion(porUbicacion, busqueda);
    const puedeBuscar = porUbicacion ? Boolean(ubicacion.almacen) : Boolean(destino);
    const inputBusquedaRef = useRef(null);
    // Rediseño 2: la vista nueva enseña el error de carga (el aviso flotante de siempre no cambia)
    const [errorCargaR2, setErrorCargaR2] = useState(null);

    useEffect(() => {
        const cargar = async () => {
            try {
                setCargando(true);
                const [arts, cams] = await Promise.all([
                    porUbicacion ? Promise.resolve([]) : articulosService.getAll(),
                    camionetasService.obtenerTodos().catch(() => ({ data: { camionetas: [] } }))
                ]);
                // 12-dic-2026 · El buscador incluye las membranas para la salida a un destino.
                setArticulos((arts || []).filter(a => a.activo !== false && !a.es_herramienta));
                setCamionetas((cams?.data?.camionetas || []).filter(c => c.activo !== false));
            } catch (error) {
                setErrorCargaR2(error);
                console.error('Error al cargar datos:', error);
                toast.error('Error al cargar artículos');
            } finally {
                setCargando(false);
            }
        };
        cargar();
    }, [porUbicacion]);

    // Agrega el artículo o le suma 1 si ya está en la lista
    const agregarArticulo = (articulo) => {
        setSeleccionados(prev => {
            const existente = prev.find(a => a.id === articulo.id);
            if (existente) {
                // 11-dic-2026 · Si se vació la cantidad, una lectura empieza otra vez en uno.
                return prev.map(a => a.id === articulo.id ? { ...a, cantidad: (salidaSinTicket ? Number(a.cantidad) : a.cantidad) + 1 } : a);
            }
            return [...prev, {
                id: articulo.id,
                nombre: articulo.nombre,
                unidad: articulo.unidad,
                imagen_url: articulo.imagen_url,
                stock_actual: parseFloat(articulo.stock_actual) || 0,
                cantidad: 1,
                // 12-dic-2026 · La pantalla nueva usa el mismo almacén de la ubicación que Rollos de membrana.
                ...(salidaSinTicket && {
                    esMembrana: articulo.ubicacion?.almacen === 'Membranas'
                })
            }];
        });
        setBusqueda('');
    };

    // 11-dic-2026 · La búsqueda de ubicación usa los resultados del almacén seleccionado.
    const articulosParaCodigo = porUbicacion ? ubicacion.articulos : articulos;
    const buscarPorCodigo = (codigo) => (
        articulosParaCodigo.find(a => a.codigo_ean13 === codigo)
        || articulosParaCodigo.find(a => a.sku === codigo)
        || articulosParaCodigo.find(a => a.codigo_ean13?.includes(codigo))
    );

    // Pistola de códigos: busca por código y agrega sin tocar el teclado
    const handleEscaneo = (codigo) => {
        const encontrado = buscarPorCodigo(codigo);

        if (!encontrado) {
            toast.error(`Código no encontrado: ${codigo}`);
            return;
        }
        agregarArticulo(encontrado);
        toast.success(`${encontrado.nombre} +1`);
    };

    // El hook del escáner se desactiva cuando el foco está en un input, así que
    // el ENTER dentro del buscador también tiene que resolver el escaneo.
    const handleEnterBusqueda = (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();

        const texto = busqueda.trim();
        if (!texto) return;
        // 11-dic-2026 · La búsqueda remota puede seguir en curso al pulsar Enter.
        if (porUbicacion && ubicacion.consultando) return;

        const porCodigo = buscarPorCodigo(texto);
        if (porCodigo) {
            agregarArticulo(porCodigo);
            toast.success(`${porCodigo.nombre} +1`);
            return;
        }

        const coincidencias = porUbicacion ? ubicacion.articulos : resultados;
        if (coincidencias.length > 0) {
            agregarArticulo(coincidencias[0]);
            return;
        }

        toast.error(`No se encontró: ${texto}`);
    };

    // 11-dic-2026 · La pistola automática sigue disponible en el modo por destino y en el regreso.
    useBarcodeScanner(handleEscaneo, { enabled: !cargando && !porUbicacion && puedeBuscar });

    const resultados = useMemo(() => {
        const texto = busqueda.trim().toLowerCase();
        if (texto.length < 2) return [];
        return articulos
            .filter(a =>
                a.nombre?.toLowerCase().includes(texto) ||
                a.sku?.toLowerCase().includes(texto) ||
                a.codigo_ean13?.includes(texto)
            )
            .slice(0, 8);
    }, [busqueda, articulos]);

    const cambiarCantidad = (id, delta) => {
        setSeleccionados(prev => prev.map(a => {
            if (a.id !== id) return a;
            const nueva = Math.max(0, parseFloat((a.cantidad + delta).toFixed(2)));
            return { ...a, cantidad: nueva };
        }).filter(a => a.cantidad > 0));
    };

    const fijarCantidad = (id, valor) => {
        setSeleccionados(prev => prev.map(a =>
            a.id === id ? { ...a, cantidad: valor === '' ? '' : parseFloat(valor) } : a
        ));
    };

    const quitar = (id) => setSeleccionados(prev => prev.filter(a => a.id !== id));

    const totalPiezas = seleccionados.reduce((s, a) => s + (parseFloat(a.cantidad) || 0), 0);

    // Solo en salidas importa el stock: no puede salir lo que no hay
    const sinStock = operacion === 'salida'
        ? seleccionados.filter(a => (parseFloat(a.cantidad) || 0) > a.stock_actual)
        : [];

    // 12-dic-2026 · Cualquier renglón de membrana permite ofrecer la liga, incluso en una lista mezclada.
    const hayMembranas = seleccionados.some(a => a.esMembrana);
    // 12-dic-2026 · Las membranas salen directas, en su propia lista y con destino.
    const salidaMembranas = capturarSalida && hayMembranas && seleccionados.every(a => a.esMembrana);
    const faltaMembranas = capturarSalida && hayMembranas && !salidaMembranas
        ? 'Registra las membranas en una salida separada de los demás artículos'
        : salidaMembranas && !destino ? 'Elige la camioneta o el área para las membranas' : null;

    const confirmar = async () => {
        // 12-dic-2026 · Se conserva la lista para separar los artículos o elegir el destino.
        if (faltaMembranas) {
            toast.error(faltaMembranas);
            return;
        }
        if (!destino && !porUbicacion) {
            toast.error('Elige el destino');
            return;
        }
        const validos = seleccionados.filter(a => (parseFloat(a.cantidad) || 0) > 0);
        // 11-dic-2026 · Una salida nueva confirma toda su lista.
        if (capturarSalida && validos.length !== seleccionados.length) {
            toast.error('Indica la cantidad de cada artículo');
            return;
        }
        if (validos.length === 0) {
            toast.error('Agrega al menos un artículo');
            return;
        }
        if (sinStock.length > 0) {
            toast.error(`Sin stock suficiente: ${sinStock[0].nombre}`);
            return;
        }

        try {
            setGuardando(true);
            const datos = {
                destino_tipo: destino?.tipo,
                camioneta_id: destino?.tipo === 'camioneta' ? destino.id : undefined,
                destino_area: destino?.tipo === 'area' ? destino.valor : undefined,
                articulos: validos.map(a => ({ articulo_id: a.id, cantidad: parseFloat(a.cantidad) }))
            };
            // 12-dic-2026 · Las membranas usan el mismo retiro directo de Entradas y salidas.
            const respuesta = capturarSalida && !salidaMembranas
                ? await registrarSalidaSinTicket({ ...datos, modo, observaciones })
                : await movimientosService.registrarRapido({ operacion, ...datos, ...(salidaMembranas && { observaciones }) });

            toast.success(respuesta.message || 'Movimiento registrado');

            // Refleja el nuevo stock sin recargar toda la página
            const signo = operacion === 'salida' ? -1 : 1;
            // 12-dic-2026 · El retiro directo actualiza la existencia sin esperar una aprobación.
            const aplicada = !capturarSalida || salidaMembranas || respuesta.aplicada;
            if (porUbicacion && aplicada) ubicacion.actualizar();
            if (aplicada) setArticulos(prev => prev.map(art => {
                const usado = validos.find(v => v.id === art.id);
                if (!usado) return art;
                return { ...art, stock_actual: (parseFloat(art.stock_actual) || 0) + signo * parseFloat(usado.cantidad) };
            }));

            // Se queda listo para el siguiente registro con el mismo destino
            setSeleccionados([]);
            setBusqueda('');
            // 11-dic-2026 · Cada captura nueva empieza con sus propias observaciones.
            if (capturarSalida) setObservaciones('');
            inputBusquedaRef.current?.blur(); // devuelve el teclado a la pistola
        } catch (error) {
            console.error('Error al registrar:', error);
            // 11-dic-2026 · La salida muestra el nombre del artículo que ya no alcanza.
            toast.error((capturarSalida && error.response?.data?.message) || error.message || 'Error al registrar el movimiento');
        } finally {
            setGuardando(false);
        }
    };

    return (
        <VistaEntradasSalidas s={{
            camionetas, cargando, errorCarga: errorCargaR2, AREAS, formatCantidad,
            destino, setDestino, operacion, setOperacion, seleccionados, busqueda, setBusqueda, guardando,
            inputBusquedaRef, handleEnterBusqueda, resultados: porUbicacion ? ubicacion.articulos : resultados,
            agregarArticulo, cambiarCantidad, fijarCantidad, quitar, totalPiezas, sinStock, confirmar,
            // 11-dic-2026 · Los campos adicionales solo se pintan en la salida autorizada.
            salidaSinTicket, selectorModo, capturarSalida, puedeBuscar, ubicacion: porUbicacion ? ubicacion : null,
            observaciones, setObservaciones,
            // 12-dic-2026 · La vista distingue si hay membranas y si toda la salida es de membranas.
            hayMembranas, salidaMembranas, faltaMembranas,
        }} />
    );
};

export default EntradasSalidasPage;
