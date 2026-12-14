import { Link } from 'react-router-dom';

// 13-dic-2026 · El dibujo del paquete tiene una etiqueta para los lectores de pantalla.
export function LogoCompleto() {
  return <span className="g3-logo-completo" role="img" aria-label="3G Arquitectura Textil" />;
}

// 13-dic-2026 · El riel lleva el nombre y tiene isologo para el modo compacto.
/** @param {{inicio?: import('react-router-dom').To, className: string, paraRiel?: boolean}} props */
export function MarcaTaller({ inicio, className, paraRiel = false }) {
  const clases = `g3-logo g3-logo--completo ${className}`;
  const contenido = (
    <>
      <LogoCompleto />
      {paraRiel && (
        <>
          <span className="g3-logo-sistema">Taller<small>3G Velarias</small></span>
          <span className="g3-logo-marca" aria-hidden="true">3G</span>
        </>
      )}
    </>
  );
  return inicio === undefined
    ? <span className={clases}>{contenido}</span>
    : <Link to={inicio} className={clases} aria-label="Taller, inicio">{contenido}</Link>;
}
