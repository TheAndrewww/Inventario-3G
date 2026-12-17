// Rediseño 2 · Entradas y salidas (/entradas-salidas), vista encendida. La página guarda el estado (destino, operación,
// lista), la carga, la pistola y el registro; aquí solo se pinta.
//
// Plano (DISENO-v2 §5.2): encabezado con la pistola → franja de arriba con destino (chips) y Salida | Entrada; ya elegido
// el destino la franja se resume en una línea («Salida a Equipo I · Cambiar destino») → buscador/escáner grande → la lista
// como tabla (existencia, cantidad con − y +, «⋯ Quitar») → barra fija «Confirmar salida» / «Confirmar entrada».
import { useState } from 'react';
// 12-dic-2026 · Dirección puede ir directo a descontar metros por rollo.
import { Link } from 'react-router-dom';
import { ArrowDownToLine, ArrowUpFromLine, Check, ChevronDown, PackageOpen, Trash2, Truck } from '../../iconos-3g';
import {
  Pagina, EncabezadoPagina, BarraAccion, Boton, Segmentado, Tabla, Lista, MenuAcciones, Miniatura, Vacio, ErrorCarga, Cargando,
  useEsCelular, cantidad, numero, plural, clases,
} from '../fundacion';
import { CampoEscaner, CantidadTicket, EstadoPistola, ListaResultados } from './comunes';
import { getImageUrl } from '../../utils/imageUtils';
import './tickets.css';

export default function VistaEntradasSalidas({ s }) {
  const celular = useEsCelular();
  const [cambiando, setCambiando] = useState(false);
  const esSalida = s.operacion === 'salida';
  // 11-dic-2026 · Por ubicación se puede dejar la salida sin destino.
  const titulo = s.salidaSinTicket ? 'Salida sin ticket' : 'Entradas y salidas';
  const eligiendo = (!s.destino && !s.ubicacion) || cambiando;
  const puedeBuscar = s.salidaSinTicket ? s.puedeBuscar : Boolean(s.destino);
  const textoBloqueado = s.ubicacion ? 'Elige un almacén con artículos' : 'Primero elige el destino';
  // 12-dic-2026 · Almacén también registra directo cuando la lista solo tiene membranas.
  const textoSalida = s.capturarSalida
    ? (s.salidaMembranas || s.salidaSinTicket.puedeAutorizar ? 'Registrar salida' : 'Pedir autorización')
    : 'Confirmar salida';
  const destinos = [
    ...s.camionetas.map((c) => ({ clave: `cam-${c.id}`, nombre: c.nombre, icono: Truck, activo: s.destino?.tipo === 'camioneta' && s.destino.id === c.id,
      elegir: () => s.setDestino({ tipo: 'camioneta', id: c.id, nombre: c.nombre }) })),
    ...s.AREAS.map((a) => ({ clave: a.valor, nombre: a.nombre, icono: a.icon, activo: s.destino?.tipo === 'area' && s.destino.valor === a.valor,
      elegir: () => s.setDestino({ tipo: 'area', valor: a.valor, nombre: a.nombre }) })),
  ];
  const DestinoIcono = destinos.find((d) => d.activo)?.icono || Truck;
  const idResultados = 'r2-tk-resultados-es';
  const verResultados = s.resultados.length > 0;

  const operacion = s.salidaSinTicket ? null : (
    <Segmentado etiqueta="Operación" valor={s.operacion} alCambiar={s.setOperacion} anchoCompleto={celular}
      opciones={[
        { valor: 'salida', texto: 'Salida', icono: ArrowUpFromLine },
        { valor: 'entrada', texto: 'Entrada', icono: ArrowDownToLine },
      ]} />
  );

  const existencia = (a) => {
    const excede = esSalida && (parseFloat(a.cantidad) || 0) > a.stock_actual;
    return excede ? (
      <span className="r2-tk-falta r2-tono--mal"><span className="r2-estado-punto" aria-hidden="true" />Solo hay {s.formatCantidad(a.stock_actual)} {a.unidad}</span>
    ) : (
      <span className="r2-num">Hay {s.formatCantidad(a.stock_actual)} {a.unidad}</span>
    );
  };
  const cantidadDe = (a) => (
    <CantidadTicket valor={a.cantidad} decimales etiqueta={`Cantidad de ${a.nombre}`}
      alMenos={() => s.cambiarCantidad(a.id, -1)} alMas={() => s.cambiarCantidad(a.id, 1)} alEscribir={(v) => s.fijarCantidad(a.id, v)} />
  );
  const quitarDe = (a) => [{ texto: 'Quitar de la lista', icono: Trash2, peligro: true, alHacer: () => s.quitar(a.id) }];

  const resultados = s.resultados.map((a) => ({
    id: a.id, original: a, nombre: a.nombre, foto: getImageUrl(a.imagen_url) || null,
    // «Hay 120 piezas» no se parte en dos renglones (espacios que no cortan)
    marca: s.ubicacion ? a.ubicacion?.codigo : undefined,
    detalle: `${a.sku ? `Clave ${a.sku} · ` : ''}${`Hay ${s.formatCantidad(a.stock_actual)} ${a.unidad || ''}`.trim().replace(/ /g, '\u00a0')}`,
  }));

  if (s.cargando) {
    return (
      <Pagina titulo={titulo} densidad="comoda" className="">
        <EncabezadoPagina titulo={titulo} />
        {s.selectorModo}
        <Cargando forma="lista" filas={3} etiqueta="Cargando destinos y artículos…" />
      </Pagina>
    );
  }

  const n = s.seleccionados.length;
  // 12-dic-2026 · La barra explica qué falta para registrar las membranas.
  const falta = s.faltaMembranas || (s.sinStock.length > 0
    ? `Solo hay ${[String(s.formatCantidad(s.sinStock[0].stock_actual)), s.sinStock[0].unidad].filter(Boolean).join(' ')} de ${s.sinStock[0].nombre}`
    : null);

  return (
    <Pagina titulo={titulo} densidad="comoda" espacioInferior={n > 0} className="r2-tk-pagina-barra">
      <EncabezadoPagina titulo={titulo}
        ayuda={celular || s.salidaSinTicket ? null : 'Material que se lleva o regresa una camioneta o un área de planta. No genera ticket.'}
        extra={celular || s.ubicacion ? null : <EstadoPistola activa={Boolean(s.destino)} />} />

      {/* 11-dic-2026 · La búsqueda por almacén conserva los artículos que ya se juntaron. */}
      {s.selectorModo}
      {s.ubicacion && (
        <section className="r2-tk-franja" aria-label="Almacén de origen">
          <label className="r2-campo r2-tk-almacen-salida">
            <span className="r2-campo-etiqueta">Almacén de origen</span>
            <span className="r2-selector-caja">
              <select className="r2-entrada r2-selector" value={s.ubicacion.almacen}
                onChange={(e) => { s.ubicacion.elegirAlmacen(e.target.value); s.setBusqueda(''); }}>
                <option value="">Elige un almacén</option>
                {s.ubicacion.almacenes.map((a) => <option key={a.almacen} value={a.almacen}>{a.almacen}</option>)}
              </select>
              <ChevronDown size={18} className="r2-selector-flecha" aria-hidden="true" />
            </span>
          </label>
        </section>
      )}

      {/* 12-dic-2026 · Solo en salidas: la liga aparece si Dirección elige Membranas o agrega una membrana (no al regresar material). */}
      {s.capturarSalida && s.salidaSinTicket?.puedeAutorizar && (s.ubicacion?.almacen === 'Membranas' || s.hayMembranas) && (
        <Link className="r2-boton r2-boton--fantasma" to="/rollos-membrana">Descontar metros en Rollos de membrana</Link>
      )}

      {(s.errorCarga || s.ubicacion?.error) && (
        <ErrorCarga mensaje="No se pudieron cargar los artículos." motivo={(s.errorCarga || s.ubicacion?.error)?.message}
          alReintentar={() => window.location.reload()} />
      )}

      {/* Destino y operación */}
      {eligiendo ? (
        <section className="r2-tk-franja r2-tk-franja--es" aria-label="Destino y operación">
          <div className="r2-tk-paso">
            <h2 className="r2-tk-paso-titulo">{s.salidaSinTicket
              ? (esSalida ? '¿A dónde va el material?' : '¿De dónde regresa el material?')
              : '¿A dónde va o de dónde regresa?'}</h2>
            <div className="r2-tk-destinos" role="radiogroup" aria-label="Destino">
              {destinos.map((d) => (
                <button key={d.clave} type="button" role="radio" aria-checked={d.activo}
                  className={clases('r2-tk-destino', d.activo && 'r2-tk-destino--activo')}
                  onClick={() => { d.elegir(); setCambiando(false); }}>
                  <d.icono size={20} aria-hidden="true" />
                  <span>{d.nombre}</span>
                </button>
              ))}
            </div>
            {s.camionetas.length === 0 && <p className="r2-tk-paso-nota">No hay camionetas registradas; usa las áreas.</p>}
          </div>
          {/* 11-dic-2026 · En el modo por ubicación se puede quitar el destino. */}
          {s.ubicacion && (
            <button type="button" className="r2-boton r2-boton--fantasma"
              onClick={() => { s.setDestino(null); setCambiando(false); }}>Dejar sin destino</button>
          )}
          {operacion && (
            <div className="r2-tk-paso r2-tk-paso--operacion">
              <h2 className="r2-tk-paso-titulo">¿Sale o regresa?</h2>
              {operacion}
            </div>
          )}
        </section>
      ) : (
        <section className="r2-tk-franja r2-tk-franja--resumen" aria-label="Destino y operación">
          {operacion}
          {s.destino && (
            <span className="r2-tk-destino-elegido">
              <DestinoIcono size={20} aria-hidden="true" />
              <span>{esSalida ? 'Sale a' : 'Regresa de'} <strong>{s.destino.nombre}</strong></span>
            </span>
          )}
          {/* 12-dic-2026 · Las membranas necesitan destino también al buscar por ubicación. */}
          <Boton nivel="fantasma" alHacer={() => setCambiando(true)}>{s.destino ? 'Cambiar destino'
            : s.salidaMembranas ? 'Elegir destino' : 'Agregar destino (opcional)'}</Boton>
        </section>
      )}

      {/* Buscador / escáner */}
      <section className="r2-tk-buscador" aria-label="Agregar piezas">
        <div className="r2-tk-buscador-fila">
          <div className="r2-tk-buscador-campo">
            <CampoEscaner ref={s.inputBusquedaRef} valor={s.busqueda} alCambiar={s.setBusqueda} alTecla={s.handleEnterBusqueda}
              alLimpiar={() => s.setBusqueda('')} deshabilitado={!puedeBuscar}
              texto={puedeBuscar ? (s.ubicacion ? 'Busca por nombre o clave' : celular ? 'Escanea o busca' : 'Escanea el código o busca por nombre o clave') : textoBloqueado}
              etiqueta={s.ubicacion ? 'Buscar artículo en el almacén' : 'Escanear o buscar artículo'} controla={s.ubicacion ? undefined : idResultados} expandido={verResultados} />
            {!s.ubicacion && verResultados && (
              <ListaResultados id={idResultados} items={resultados} alElegir={s.agregarArticulo} etiqueta="Artículos encontrados" />
            )}
          </div>
        </div>
        {/* 11-dic-2026 · El listado del almacén se puede recorrer sin tapar los artículos capturados. */}
        {s.ubicacion && puedeBuscar && !s.ubicacion.error && (
          <div className="r2-tk-resultados-ubicacion">
            <ListaResultados id={idResultados} items={resultados} alElegir={s.agregarArticulo}
              buscando={s.ubicacion.consultando} etiqueta="Artículos del almacén"
              vacio={<p className="r2-tk-resultados-vacio">No se encontraron artículos.</p>} />
          </div>
        )}
        {celular && !s.ubicacion && <p className="r2-tk-buscador-ayuda"><EstadoPistola activa={Boolean(s.destino)} /></p>}
      </section>

      {/* Lista capturada */}
      <section className="r2-tk-orden" aria-label="Piezas capturadas">
        {n > 0 && <h2 className="r2-tk-subtitulo">Piezas capturadas <span className="r2-tk-subtitulo-dato">{numero(n)}</span></h2>}
        {n === 0 ? (
          <div className="r2-tabla-vacia">
            <Vacio icono={PackageOpen}
              titulo={puedeBuscar ? 'Escanea o busca las piezas' : textoBloqueado}
              texto={s.ubicacion ? undefined : (puedeBuscar
                ? 'Con la pistola no hace falta tocar el campo: cada lectura suma una pieza.'
                : 'Elige la camioneta o el área de arriba; después escanea o busca las piezas.')} />
          </div>
        ) : celular ? (
          <Lista etiqueta="Piezas capturadas" className="r2-tk-lista-orden">
            {s.seleccionados.map((a) => (
              <li key={a.id} className="r2-tk-fila-orden">
                <div className="r2-tk-fila-orden-arriba">
                  <Miniatura src={getImageUrl(a.imagen_url) || null} alt={a.nombre} tamano={48} />
                  <span className="r2-tk-articulo-lineas">
                    <span className="r2-tk-articulo-nombre">{a.nombre}</span>
                    <span className="r2-tk-articulo-clave">{existencia(a)}</span>
                  </span>
                  <MenuAcciones titulo={a.nombre} acciones={quitarDe(a)} />
                </div>
                <div className="r2-tk-fila-orden-abajo">{cantidadDe(a)}</div>
              </li>
            ))}
          </Lista>
        ) : (
          <Tabla etiqueta="Piezas capturadas" clave="id" densidad="comoda" filas={s.seleccionados} masAcciones={quitarDe}
            columnas={[
              {
                id: 'articulo', titulo: 'Artículo', sinBoton: true,
                celda: (a) => (
                  <span className="r2-tk-articulo">
                    <Miniatura src={getImageUrl(a.imagen_url) || null} alt={a.nombre} tamano={40} />
                    <span className="r2-tk-articulo-nombre">{a.nombre}</span>
                  </span>
                ),
              },
              { id: 'existencia', titulo: 'Existencia', alinear: 'der', ancho: 220, celda: existencia },
              { id: 'cantidad', titulo: 'Cantidad', alinear: 'centro', ancho: 220, sinBoton: true, celda: cantidadDe },
            ]} />
        )}
      </section>

      {/* 11-dic-2026 · Las observaciones viajan con la lista que revisa Dirección. */}
      {s.capturarSalida && n > 0 && (
        <label className="r2-campo">
          <span className="r2-campo-etiqueta">Observaciones (opcional)</span>
          <textarea className="r2-entrada r2-area" value={s.observaciones}
            onChange={(e) => s.setObservaciones(e.target.value)} rows={2} />
        </label>
      )}
      {n > 0 && (
        <BarraAccion
          resumen={`${s.ubicacion && !s.destino ? 'Salida sin destino' : `${esSalida ? 'Salida a' : 'Entrada de'} ${s.destino?.nombre || '—'}`} · ${plural(n, 'artículo', 'artículos')} · ${cantidad(s.formatCantidad(s.totalPiezas), 'piezas')}`}
          falta={falta}
          principal={{
            texto: s.guardando ? 'Guardando…' : (esSalida ? textoSalida : 'Confirmar entrada'),
            icono: Check, alHacer: s.confirmar, cargando: s.guardando, deshabilitado: s.guardando,
          }} />
      )}
    </Pagina>
  );
}
