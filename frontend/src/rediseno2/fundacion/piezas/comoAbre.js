// Rediseño 2 · cómo abre una opción de «Más acciones» (MenuAcciones). Lógica PURA (la usan MenuAcciones.jsx y las pruebas).
//   'aparte' = href + nuevaPestana: un <a target="_blank"> real (como hoy)
//   'liga'   = href de otro sitio (http/https, mailto, tel) sin nuevaPestana: un <a href> real en la misma pestaña, igual
//              que hace Boton. Antes iba a navegar() de React Router, que lo tomaba como ruta interna
//              («/calendario/https://…») y terminaba en el Inicio (junta del 5-dic, n.º 3: «Mover en la agenda de
//              Operación» en el celular). Hoy ninguna otra opción del sistema trae un href de otro sitio.
//   'ruta'   = href interno: navegar() (como hoy)
//   'accion' = alHacer (como hoy); también cualquier opción deshabilitada (botón apagado, como hoy)
export const esLigaExterna = (href) => /^(https?:|mailto:|tel:)/i.test(String(href || ''));

export function comoAbre(a) {
  if (!a || a.deshabilitado) return 'accion';
  if (a.href && a.nuevaPestana) return 'aparte';
  if (a.href && esLigaExterna(a.href)) return 'liga';
  if (a.href) return 'ruta';
  return 'accion';
}
