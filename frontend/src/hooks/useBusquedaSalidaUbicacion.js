// 11-dic-2026 · Busca artículos por almacén sin perder la lista al cambiar de ubicación.
import { useEffect, useState } from 'react';
import { buscarAlmacenes, buscarArticulosPorAlmacen } from '../services/salidaSinTicket.service';

export default function useBusquedaSalidaUbicacion(activa, busqueda) {
  const [almacenes, setAlmacenes] = useState([]);
  const [almacen, setAlmacen] = useState('');
  const [consulta, setConsulta] = useState(null);
  const [errorAlmacenes, setErrorAlmacenes] = useState(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!activa) return;
    let vigente = true;
    buscarAlmacenes().then((datos) => {
      if (vigente) setAlmacenes(datos);
    }).catch((error) => {
      if (vigente) setErrorAlmacenes(error);
    });
    return () => { vigente = false; };
  }, [activa]);

  // 12-dic-2026 · Membranas se puede buscar en el almacén de origen como cualquier otro artículo.
  useEffect(() => {
    if (!activa || !almacen) return;
    let vigente = true;
    const timer = setTimeout(async () => {
      try {
        const articulos = await buscarArticulosPorAlmacen(almacen, busqueda.trim());
        if (vigente) setConsulta({ almacen, busqueda, version, articulos });
      } catch (error) {
        if (vigente) setConsulta({ almacen, busqueda, version, error });
      }
    }, 300);
    return () => {
      vigente = false;
      clearTimeout(timer);
    };
  }, [activa, almacen, busqueda, version]);

  const actual = consulta?.almacen === almacen && consulta.busqueda === busqueda && consulta.version === version ? consulta : null;
  return {
    almacenes, almacen,
    elegirAlmacen: (nuevo) => { setAlmacen(nuevo); setConsulta(null); },
    articulos: actual?.articulos || [],
    consultando: Boolean(almacen) && !actual,
    error: errorAlmacenes || actual?.error,
    actualizar: () => setVersion((v) => v + 1),
  };
}
