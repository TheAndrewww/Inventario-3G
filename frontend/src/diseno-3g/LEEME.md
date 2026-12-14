# Diseño 3G en Planta (Inventario 3G)

## Diseño de Ventas en el Taller (14-dic-2026)

El paquete **2.3.0** trae la barra de escritorio de 72 px con las pestañas de sección en píldoras, la placa a todo lo
ancho del riel, los planos de fondo y el mismo margen en las vistas de trabajo. Los títulos de las vistas quedan
disponibles para lectores de pantalla y «Mi perfil» conserva el título visible. En el panel de Dirección, Taller
conserva su detección del marco y deja ver el fondo de Inicio. El aspecto de la oficina en celular se conserva y el anillo
de foco de la navegación se reserva al teclado.

Huellas cortas del paquete (las completas están abajo):

- `diseno-3g.css` · `fc6a7994153ad546`.
- `diseno-3g.js` · `0961f645452495ca` (nombre local «Taller»).
- `sistemas.json` · `70109293dfe96e6e` (nombre local «Taller»).
- `fondos/fondo-plano-a.svg` · `21ae7a8614199f16`.
- `fondos/fondo-plano-b.svg` · `b2f43552e8937c6f`.

## Logo completo (13-dic-2026)

Esa entrega usó CSS v2.2.1 (placa oscura para el logo completo) y JS y datos v2.1.0 con el renombre local de Planta
a Taller. La placa usaba tinta blanca en ambos temas y esa versión incluía una placa compacta en la barra de escritorio.

## Diseño 3G v2.1.0 (3-dic-2026): el selector lleva a todas las apps

- **Paquete:** `diseno-3g.css`, `diseno-3g.js` y `sistemas.json` se copiaron de **v2.1.0** en esta actualización
  (`Plataforma-3G/diseno-3g/`, ver su `COPIAR-2.1.0.md`). `puentes/` y `fuentes/` no cambiaron. No se quitó nada de la API.
- **Selector de 9 puntos:** las 10 apps tienen su dominio oficial en `3gvelarias.com` (autorizado por el dueño también en
  este repo público) y todas son enlace: ya no sale «Pronto» ni «Ábrela desde Inicio 3G». Entran `sofia` (Sofía) y
  `cuentas` («Tu cuenta», la raíz de Cuentas 3G). Los cuadros de colores pasan a los mosaicos del kit «Familia del isologo»
  (`G3.mosaico(id)`), escritos en el JS sin pedir archivos.
- **Proveedores → Finanzas** (`pages/ProveedoresPage.jsx`): antes decía «Ábrela desde Inicio 3G»; ahora es enlace a
  `https://finanzas.3gvelarias.com` (lo lee de `G3.sistemas`, sin cambiar el código).
- **Íconos de pestaña y de app (kit de íconos, propuesta A):** los de Planta de `Plataforma-3G/iconos-apps/final/planta/`,
  copiados tal cual en `public/iconos/`. `index.html`: `favicon.ico` (sizes 32x32) + `favicon.svg` y
  `apple-touch-icon.png`; `public/manifest.json`: 192 y 512 «any», `icono.svg` y `maskable-512.png` «maskable», fondo
  #0E1414. `theme-color` sigue en #be202e y los nombres («Inventario 3G») no cambiaron. Se quitaron `public/icono-oscuro.svg`,
  `public/apple-touch-icon.png`, `public/icono-192.png` y `public/icono-512.png` (nadie más los usaba). `Logo3G.svg` y
  `vite.svg` (notificaciones) siguen igual. La terminal y Tabletas de calidad son rutas de esta misma app: comparten estos
  íconos (la app «3G Calidad» de la tableta es aparte y no vive en este repo).
- Revisar la copia: `node Plataforma-3G/diseno-3g/herramientas/verificar-sistemas.mjs frontend/src/diseno-3g`.

## Diseño 3G v2.0.0 (3-dic-2026): alineado al libro de marca

- **Paquete (v2.0.0, ya reemplazado por v2.1.0):** misma API y mismas clases que v1: no cambió ninguna pantalla, petición ni
  ruta. `sistemas.json` y `puentes/tailwind-preset.cjs` no cambiaron en v2 (mismo SHA-256).
- **Letra Archivo alojada** en `fuentes/` (woff2 latin + latin-ext y la licencia `OFL.txt`), junto a `diseno-3g.css`. Vite
  resuelve la `url("fuentes/…")` relativa del `@font-face` y publica los archivos en `/assets/` (estáticos, sin sesión). Ya no
  se pide Outfit a Google. La TV clásica no lleva `data-diseno`, así que no usa ni descarga Archivo.
- **Acción = Rojo 3G #BE202E** (oscuro #F2606E con texto #2B0508); **errores = óxido** #B4380E; **foco e información = Azul 3G**
  #0E4E92; **neutros de la marca** (fondo #EEF1F1, superficie #FAFCFC, Niebla #E4E7E7, tinta #0E1414).
- **Oficina:** `r2-vestido.css` ya no fuerza su rojo #c8102e (hover #a10c24, oscuro #ff8a95, foco rojo) ni su fondo gris
  azulado #eef0f3: hereda los tokens del paquete. La «pizarra» de las cabeceras de tabla y de la tira de info pasa a Gris
  profundo #0E1414. Botones `r2-boton` de esquina 10 px (`--g3-r-boton`), búsqueda y segmentado de 12 px, como el paquete.
- **Piso** (terminal, Anuncios, calendario en pantalla completa): los tokens propios de `.r2-piso[data-tema]` son ahora los
  valores del paquete v2 (antes azul acero #0e4e92 / #9cc3f0 y grises #f2f2f2 / #0d0d0d). Mismos tamaños de TV y terminal.
  Sin `:has`, `:is` ni `color-mix` nuevos (TV y tabletas con Chrome < 87).
- **Colores sueltos:** «Atrasadas» y urgente del tablero → `--g3-mal`; «hoy» del calendario → `--g3-primario`; avisos
  flotantes «mal» → óxido; escenario de Anuncios → Gris profundo. `theme-color` del navegador y del manifest → #be202e.
  Iconos de pestaña y de app → los de `Plataforma-3G/diseno-3g/marca/` v2 (cuadro #0E1414).
- **No se tocó:** la TV clásica (`src/tv-clasico`), correos y PDF del servidor.
- **`planta-mapa-tailwind.css`** (regenerado con el script): el rojo 700–900 y el azul 500+ de Tailwind se siguen pintando con
  `--g3-primario` (ahora el Rojo 3G), **menos los anillos de foco**: `focus:`/`focus-visible:`/`focus-within:ring-*` (y un
  `ring-*` suelto que solo se prende al enfocar) van a `--g3-foco` (Azul 3G), de cualquier color. Los anillos fijos siguen la
  regla de bordes: urgente (`ring-red-400`) y «hay que cerrar» (`ring-red-500`) → `--g3-mal`; falla → `--g3-aviso`. Al
  regenerar se fueron ~220 reglas de clases que ya no aparecen en `src/`.

## Solo el diseño nuevo (16-oct-2026)

Decisión del dueño: todos ven solo el Diseño 3G con el rediseño 2 y ya no hay forma de volver a lo viejo. Incluye las
pantallas públicas: las 4 TV de producción, la terminal de las áreas, Anuncios y el Calendario público.

- **Siempre encendido:** `index.html` trae `<html data-diseno="3g">` fijo y el guion de `<head>` lo vuelve a poner antes de
  cualquier CSS. `?diseno=actual` y `?diseno=3g` ya no cambian nada: el guion los quita de la dirección (sin tocar
  `history.state`) antes de que cargue el paquete, para que `diseno-3g.js` no guarde nada al leerlos.
- **Lo guardado en el navegador no se toca:** ni el guion ni la pantalla escriben `localStorage['diseno-3g']`. Si alguien
  tenía «actual» guardado, el paquete quitaría el atributo al cargar; `forzarDiseno3G.js` (importado en `main.jsx` justo
  después del paquete, y en cada cambio de ruta desde `RutaDiseno3G.jsx`) lo vuelve a poner en la misma vuelta y regresa
  lo guardado a su valor. Así, si hubiera que regresar a la versión de antes (Instant Rollback de Vercel o revertir el
  commit), cada persona ve lo que veía antes de publicar.
- **Sin interruptor:** el selector de apps (9 puntos) se monta con `interruptor: false` (`Riel.jsx`). Ya no hay rutas sin
  diseño (`window.G3_RUTAS_SIN_DISENO` se quitó de `index.html`), salvo la TV clásica (19-oct-2026: `/produccion-tv`,
  `/preparados-tv`, `/manufactura-tv`, `/herreria-tv` y `/calendario-publico` van SIN `data-diseno`, con sus propias pantallas
  en `src/tv-clasico`, que no se tocan).
- **El tema** claro/oscuro/auto se sigue respetando (`localStorage['diseno-3g-tema']`), y las TV y la terminal aceptan
  `?tema=claro` u `?tema=oscuro` en la liga (solo esa carga).
- **El paquete no se tocó** (`diseno-3g.js` sigue igual que `Plataforma-3G/diseno-3g/`).
- **La terminal** sigue pidiendo el código del área una vez y lo recuerda (`localStorage['terminal3g-codigos']`, sin cambios).

### Lo viejo se borró (7-nov-2026)

La vista apagada que quedó escondida una semana (marcada `VIEJO: se borra a partir del 24-oct-2026`) ya no está:

- En cada pantalla se quitó el `return` viejo que seguía a `if (d3)` / `if (g3)`, las ramas con `d3`, `g3` o `g3Activo()` en
  false (el `confirm()`/`alert()`/`prompt()` del navegador), las ramas del diseño de TV de la ola 3 (`useTvG3()`), el marcado
  `g3-no`/`g3:hidden` y la clase `g3-si`. `{...etq(g3, 'X')}` quedó como `data-etq="X"`.
- Se fueron `useDiseno3G()`/`leerDiseno3G()` (los dos), `g3Activo`, `siG3`, `etq` y `cx` de `dialogosG3.js`, la regla en
  línea de `.g3-si` en `index.html`, `MarcoPlanta.jsx`, `CabG3.jsx`, `MasAcciones.jsx`, `PiezasTv.jsx`, `planta-tv-3g.css`,
  `planta-tv-mapa.css` (y sus imports), `components/layout/Header.jsx`, `SubPestanasGrupo.jsx`, el componente `Sidebar` (sus
  exportaciones de arriba se quedan: el riel y las rutas salen de ahí), `FichaProveedor.jsx` (la ficha nueva es
  `rediseno2/gestion/FichaMaestra.jsx`) y de `tvG3.js` todo menos `tipoTv()`.
- No cambió ninguna petición ni la lógica. `pedirTextoG3()` conserva su respaldo con `prompt()` cuando el navegador no
  tiene `<dialog>`. La TV clásica (`src/tv-clasico`) no se tocó. `vite.config.js` (cssTarget viejo) y el expansor de
  `inset` de `postcss.config.js` siguen igual.
- Se queda: `planta-mapa-tailwind.css` (lo siguen usando las piezas con clases de Tailwind) y `generar-mapa-tailwind.mjs`
  (su modo `--tv` ya no hace falta). `src/pages/Dashboard*TVPage.jsx` y `pages/CalendarioPublicoPage.jsx` (las TV con el
  rediseño 2) no las importa nadie desde la TV clásica; quedan por si se regresa a ellas (decisión del dueño).

## Cómo se encendía (hasta el 16-oct-2026)

Todo lo de esta carpeta vivía detrás del interruptor **Diseño 3G** (`<html data-diseno="3g">`). Apagado era lo normal.
Desde el 16-oct-2026 ya no aplica: ver «Solo el diseño nuevo».

## Archivos

| Archivo | Origen | Qué es |
|---|---|---|
| `diseno-3g.css` | Diseño 3G v2.3.0, 14-dic-2026. SHA-256 abajo. | Tokens, componentes `.g3-*` y estilos del marco y los planos. |
| `diseno-3g.js`, `sistemas.json` | Diseño 3G v2.3.0, 14-dic-2026, con el nombre local «Taller». SHA-256 abajo. | Selector de apps y API del paquete. |
| `fondos/fondo-plano-a.svg`, `fondos/fondo-plano-b.svg` | Copia de Diseño 3G v2.3.0, 14-dic-2026. SHA-256 abajo. | Máscaras de los planos que Vite empaqueta con el CSS. |
| `puentes/tailwind-preset.cjs` | Diseño 3G v2.1.0, igual que en v1. SHA-256 abajo. | Variante `g3:` de Tailwind. |
| `fuentes/` | Copia de `Plataforma-3G/diseno-3g/fuentes/` (v2.0.0; v2.1.0 no la cambió) | Archivo (woff2 latin y latin-ext, SIL OFL 1.1 en `OFL.txt`) que declara el `@font-face` de `diseno-3g.css`. |
| `planta-mapa-tailwind.css` | **Generado** por `generar-mapa-tailwind.mjs` | Re-pinta con tokens las ~170 clases de color de Tailwind que usa Planta (gris → neutros, rojo 700–900 y azul fuerte → acción `--g3-primario`, que en v2 es el Rojo 3G; anillos de foco → `--g3-foco`; estados…). Si se agregan colores nuevos: `node src/diseno-3g/generar-mapa-tailwind.mjs` desde `frontend/`. |
| `planta-3g.css` | Propio de Planta | Armazón (riel, barra, pestañas, barra inferior), radios, sombras, tablas, formularios y modales de siempre bajo el interruptor. |
| `menuPlanta.js` | Propio | Grupos del riel (Almacén, Compras, Producción, Calendario, Herramientas y cuadrillas, Administración), títulos claros de cada pantalla y secciones con pestañas (Tickets de material, Compras). **Permisos y rutas salen de `ALL_MENU_ITEMS`** (`components/layout/Sidebar.jsx`); si se agrega una pantalla allí y no aquí, aparece en «Otros». |
| `RutaDiseno3G.jsx` | Propio (ola 2) | En cada cambio de ruta llama `forzarDiseno3G()` (lo monta `App.jsx`). Hasta el 16-oct-2026 llamaba `G3.aplicar()`. |
| `forzarDiseno3G.js` | Propio (16-oct-2026) | Deja el diseño encendido al cargar el paquete y en cada cambio de ruta, sin tocar lo guardado en el navegador. |
| `dialogosG3.js` | Propio (ola 2) | `confirmarG3()`, `avisoG3()` y `pedirTextoG3()` (cajón con un campo en lugar de `prompt()`). |
| `tvG3.js` | Propio (ola 3) | Solo `tipoTv()`: nombre completo y color del tipo de trabajo en las tarjetas de producción. |

SHA-256 de los archivos del paquete (para saber si ya hay versión nueva):

```
fc6a7994153ad5465c42dfc72ec2637e9afbd517167686f926838b05b9b3deac  diseno-3g.css  (v2.3.0)
0961f645452495ca8bd10265f03eb3148fcbef73429914fb7fc4c9e8979f7b7e  diseno-3g.js  (v2.3.0, renombre local)
56cb7d88b17f652825667b2de610fe89fa2d69212967ee3bdfe7257ab8aa2de1  fuentes/archivo-latin.woff2
c73b45e56fdb05d119f0088b8fc8f964f352a43adfead275118ba36a3473444c  fuentes/archivo-latin-ext.woff2
70109293dfe96e6e723dbefb73090e9333375bbb771ac90b9e7341300e279aec  sistemas.json  (v2.3.0, renombre local)
21ae7a8614199f169dd5cbda97c202830d96726d592c4b1a08d99761548ea76e  fondos/fondo-plano-a.svg  (v2.3.0)
b2f43552e8937c6f5793cb14d56fc50eff8c5f681274d6e7faedbd372ca144bb  fondos/fondo-plano-b.svg  (v2.3.0)
3030e48847509347cb1d99eed54e067c263a54fe4d0b4d5073278277e929469c  puentes/tailwind-preset.cjs
```

### Marca: v1.2.0 (marca original) 7-nov-2026

- En `diseno-3g.css` cambiaron solo dos cosas, copiadas del paquete: la regla `.g3-logo-marca` ahora dibuja el **isologo
  original** de 3G (letras blancas y el cuadro rojo #BE202E) incrustado sobre un cuadro oscuro #111614, con el texto «3G» del
  HTML solo para lectores de pantalla; y el token claro `--g3-rojo-3g` pasa de #c4122f a **#be202e** (el oscuro #d9203d no
  cambia). Todas las marcas «3G» del rediseño 2 (riel, barra, entrada, TV, terminal, anuncios) ya usaban `.g3-logo-marca`.
- Icono de pestaña: `public/icono-oscuro.svg` (isologo en cuadro oscuro). `apple-touch-icon` → `public/apple-touch-icon.png`
  y los íconos de `public/manifest.json` → `public/icono-192.png` y `public/icono-512.png` (todos de `Plataforma-3G/diseno-3g/marca/`).
  `public/Logo3G.svg` (ícono de las notificaciones) no se tocó. **3-dic-2026:** esos cuatro archivos se quitaron; los íconos de Planta viven
  en `public/iconos/` (ver v2.1.0 arriba).

## Reglas para seguir trabajando

1. CSS nuevo, siempre bajo `[data-diseno="3g"]` (o la variante `g3:` de Tailwind).
2. Ya no hay vista apagada (se borró el 7-nov-2026): el marcado nuevo va directo, sin `useDiseno3G` ni `g3-si`/`g3-no`.
3. Las rutas no cambian (ligas de WhatsApp y correo). Los permisos por rol no se tocan: solo la forma del menú.
4. `confirm()` / `alert()`: `confirmarG3` / `avisoG3` (vista previa armada solo con datos que ya están en pantalla). La
   petición de después es la misma y todo lo que se manda se calcula **antes** de abrir el diálogo. Nada de vistas previas
   que llamen al servidor.
   `prompt()` (ola 3): `pedirTextoG3({...})` abre un cajón con el campo y devuelve **lo mismo que `prompt()`** (el
   texto tal cual, aunque esté vacío, o `null` al regresar o con Esc); la validación de la pantalla sigue igual después.
   Excepción: el escáner con la cámara encendida conserva su `confirm()` nativo (detiene la lectura mientras pregunta).
5. Un solo botón principal por renglón; lo demás en «Más acciones» (mismo manejador que el botón de siempre). Rojo = peligro:
   un botón destructivo con `bg-red-700/800` lleva `g3:!bg-g3-mal` (el mapa pinta el rojo 700–900 de marca con el color de acción, que desde v2 es el Rojo 3G).
6. Preferencias del diseño nuevo en claves `g3-…` de `localStorage` (riel: `g3-riel-ocultos:<id>`, `g3-riel-orden:<id>`,
   `g3-riel-suborden:<id>:compras`). Las `sidebar-*` son solo del menú de siempre.
7. Barras de acción fijas abajo: `g3:bottom-[var(--g3-espacio-inferior)]` para quedar encima de la barra inferior en celular,
   y el contenido deja ese espacio abajo.
8. `diseno-3g.js` está fuera de ESLint (`eslint.config.js`) porque es el paquete copiado tal cual.

## Diseño 3G v1.1.0 (12-oct-2026): qué cambió para este sistema

- **Direcciones (ya no aplica desde v2.1.0):** el paquete dejó de traer las direcciones internas (`url: null, sensible: true`)
  y el selector decía «Ábrela desde Inicio 3G». Desde v2.1.0 cada app trae su dominio oficial `https://….3gvelarias.com`
  y ya no hay `sensible`. La regla que sigue: en esta carpeta solo dominios `*.3gvelarias.com`; nunca IP, `nip.io`,
  `railway.app` ni secretos.
- **Fragmento de `<head>`:** ahora `<style>` + `<script>` (copiado igual en las páginas de este sistema): oculta `.g3-si`
  aunque `diseno-3g.css` no cargue y respeta `<html data-g3-excluir>` / `window.G3_RUTAS_SIN_DISENO`.
- **Movimiento reducido** solo afecta a los componentes `g3-*`; **barra inferior**: `--g3-espacio-inferior` y
  `g3-sobre-barra-inferior` para que las barras fijas del sistema queden encima; sesión en la barra con `g3-sesion`.
- **Planta es SPA con JS público:** no configura direcciones privadas (ni en el bundle ni en `public/`). Con v2.1.0 no hace
  falta: las direcciones oficiales ya vienen en el paquete.
- El fragmento de `index.html` ya es el de v1.1.0 (con `<meta charset>` antes), con `window.G3_RUTAS_SIN_DISENO` (TV, terminal,
  anuncios, calendario público) justo antes, y `RutaDiseno3G` llama `G3.aplicar()` al cambiar de ruta (ola 2).

## Pantallas de TV y terminal (ola 3)

El diseño de TV de la ola 3 (`?diseno=3g` en la liga, `html[data-g3-tv]`) se borró el 7-nov-2026. Hoy: las 4 TV de
producción y el calendario público van con la TV clásica (`src/tv-clasico`); la terminal y Anuncios, con el rediseño 2
(`?tema=claro|oscuro` en la liga sigue sirviendo).

