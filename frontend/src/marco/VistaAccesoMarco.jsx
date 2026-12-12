// 12-dic-2026 · El acceso ocurre en otra pestaña. El marco solo muestra el aviso de Taller.
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { avisar, avisarAccesoDeEntrada, useEstadoMarco } from './enMarco.js';
import { rutaDeEntradaPlanta } from '../../../marco-planta.mjs';
import { destinoInterno } from '../services/cuentas3gValores.js';
import { Cargando } from '../rediseno2/fundacion/piezas/Estados';
import '../rediseno2/gestion/gestion.css';

export function CargandoMarco() {
  return (
    <main className="r2-contenido" aria-busy="true">
      <Cargando forma="tabla" className="w-full" />
    </main>
  );
}

export function VistaAccesoMarco({ motivo = 'sin-sesion', destino = null } = {}) {
  const estado = useEstadoMarco();
  const { pathname, search, hash } = useLocation();
  const ruta = destino || destinoInterno(pathname + search + hash);
  const despues = ruta && !rutaDeEntradaPlanta(ruta.split(/[?#]/, 1)[0]) ? ruta : '/produccion?marco=inicio';
  const entrada = `/entrar/cuentas3g?${new URLSearchParams({ despues })}`;

  // 12-dic-2026 · Las entradas pueden avisar aunque la marca solo esté en su destino.
  useEffect(() => {
    if (estado === 'activo') avisar('necesita-entrar', { motivo });
    else avisarAccesoDeEntrada(destino, motivo);
  }, [estado, destino, motivo]);

  return (
    <div className="r2g-entrar">
      <main className="r2g-entrar-bloque">
        <h1 className="r2g-entrar-titulo">Entrar a Taller</h1>
        <p className="r2g-sec">Entra en otra pestaña y vuelve al Inicio.</p>
        <a className="r2-boton r2-boton--principal r2-boton--normal" href={entrada} target="_blank" rel="noopener noreferrer">
          <span className="r2-boton-texto">Entrar a Taller</span>
        </a>
      </main>
    </div>
  );
}
