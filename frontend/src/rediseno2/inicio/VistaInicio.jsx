// Rediseño 2 · Inicio (/inicio), vista única del Taller por perfil (revisión con dirección del 28-nov-2026). Solo existe con
// PLANTA_VISTA_UNICA encendida en el servidor para el rol (App.jsx la protege con useVistaUnica).
//
// En una sola pantalla: lo que te espera (los números con alarma, mayores que cero), los avisos del Taller (solo
// administración) y, por área (Compras, Calendario, Producción, Almacén, Herramientas…), cada pantalla que tu rol ya ve
// con su número clave al lado. Los accesos salen del mismo riel (mismos permisos y mismas pantallas ocultas); los números,
// de /api/vista-unica/resumen. Ninguna pantalla cambia: cada renglón lleva a la de siempre.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RotateCw, AlertTriangle } from '../../iconos-3g';
import { useAuth } from '../../context/AuthContext';
import { Pagina, EncabezadoPagina, TiraCifras, Seccion, Lista, FilaLista, Nota, Boton, numero, clases, motivoLegible } from '../fundacion';
// 14-dic-2026 · El error del resumen usa la pieza común en escritorio.
import { ErrorCarga } from '../fundacion/piezas/Estados';
import { rielR2, claveOcultosG3 } from '../fundacion/armazon/menuR2';
import { nombreRol } from '../gestion/comunes';
import { resumenVistaUnica } from '../../services/vistaUnica.service';
import { armarInicio } from './vistaUnica';
// 10-dic-2026 · Inicio usa la misma selección del menú que el armazón.
import { useArmazon } from '../fundacion/contexto';
import './inicio.css';

const leerOcultos = (userId) => {
  try {
    const v = JSON.parse(localStorage.getItem(claveOcultosG3(userId)));
    return new Set(Array.isArray(v) ? v : []);
  } catch {
    return new Set();
  }
};

// Los números de una pantalla, a la derecha del renglón: «4 por atender · 2 en borrador»; «—» si no se pudo leer.
function CifrasFila({ cifras }) {
  return (
    <span className="r2i-cifras">
      {cifras.map((c) => {
        const alarma = c.tono && typeof c.valor === 'number' && c.valor > 0;
        return (
          <span key={c.id} className={clases('r2i-cifra', alarma && `r2-tono--${c.tono}`)} title={c.valor == null ? `${c.texto}: no se pudo leer` : c.texto}>
            <b>{c.valor == null ? '—' : numero(c.valor)}</b> {c.corto}
          </span>
        );
      })}
    </span>
  );
}

export default function VistaInicio() {
  const { user } = useAuth();
  const navegar = useNavigate();
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      setDatos(await resumenVistaUnica());
      setError(null);
    } catch (e) {
      setError(e?.response?.data?.message || e?.message || 'Error desconocido');
    } finally {
      setCargando(false);
    }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  // 10-dic-2026 · También se quita de aquí el acceso al calendario para la cuenta seleccionada.
  const menu = useArmazon()?.menu;
  const grupos = useMemo(() => rielR2(user?.rol, user?.id, leerOcultos(user?.id), menu), [user?.rol, user?.id, menu]);
  const inicio = useMemo(
    () => armarInicio({ rol: user?.rol, grupos, cifras: datos?.cifras || [], avisos: datos?.avisos || [], menuLimpio: menu?.activo }),
    [user?.rol, grupos, datos, menu?.activo],
  );
  const nombre = (user?.nombre || '').replace(/\s*\(.*$/, '').split(/\s+/)[0];
  // 14-dic-2026 · Los dos anchos conservan el mismo aviso y el mismo reintento.
  const avisoError = error && `No se pudieron leer los números (${motivoLegible(error)}). Las pantallas abren igual desde aquí.`;

  return (
    <Pagina titulo="Inicio" className="r2i-pagina">
      <EncabezadoPagina titulo={nombre ? `Hola, ${nombre}` : 'Inicio'} dato={nombreRol(user?.rol)}
        secundarias={[{ texto: 'Actualizar', icono: RotateCw, alHacer: cargar, cargando, nivel: 'fantasma' }]} />

      {inicio.urgentes.length > 0 && (
        <TiraCifras etiqueta="Lo que te espera" className="r2i-urgentes"
          cifras={inicio.urgentes.map((c) => ({
            id: c.id, valor: c.valor, texto: c.etiqueta || c.texto, tono: c.tono, titulo: c.texto, alElegir: () => navegar(c.ruta),
          }))} />
      )}

      {avisoError && (
        <>
          <ErrorCarga className="r2-solo-ancho" mensaje={avisoError} alReintentar={cargar} reintentando={cargando} />
          <div className="r2i-nota-error r2-solo-movil" role="status">
            <Nota tono="mal">No se pudieron leer los números ({motivoLegible(error)}). Las pantallas abren igual desde aquí.</Nota>
            <Boton nivel="contorno" tamano="chico" icono={RotateCw} alHacer={cargar} cargando={cargando}>Reintentar</Boton>
          </div>
        </>
      )}
      {!error && datos?.incompleto && <Nota>Algunos números no se pudieron leer y salen con «—».</Nota>}

      {inicio.avisos.length > 0 && (
        <Seccion titulo="Avisos del Taller">
          <ul className="r2i-avisos">
            {inicio.avisos.map((a) => (
              <li key={a.id} className="r2i-aviso">
                <AlertTriangle size={18} aria-hidden="true" className={clases('r2i-aviso-icono', `r2-tono--${a.tono || 'aviso'}`)} />
                <span>{a.valor != null && <b>{numero(a.valor)} · </b>}{a.texto}</span>
              </li>
            ))}
          </ul>
        </Seccion>
      )}

      <div className="r2i-areas">
        {inicio.secciones.map((s) => (
          <Seccion key={s.id} titulo={s.titulo} className="r2i-area">
            <Lista etiqueta={s.titulo}>
              {s.filas.map((f) => {
                const Icono = f.icono;
                return (
                  <FilaLista key={f.clave} href={f.ruta}
                    inicio={Icono ? <Icono size={20} aria-hidden="true" className="r2i-icono" /> : null}
                    principal={f.nombre} secundario={f.descripcion}
                    derecha={f.cifras.length ? <CifrasFila cifras={f.cifras} /> : null} />
                );
              })}
            </Lista>
          </Seccion>
        ))}
      </div>
    </Pagina>
  );
}
