# Vista única del Taller: Inicio por perfil

Diciembre de 2026 · rama `feat/planta-vista-unica`. Viene de la revisión con dirección del 28-nov-2026 (grabación, minutos
24:42–27:19). Isa pidió **una sola vista** para compras, calendario, el Taller (producción) e inventario, para que nadie
tenga que brincar de un programa a otro. También pidió conservar lo que cada perfil ya usa y sacar del inventario las
herramientas y pantallas que no son de inventario. **El alcance exacto de inventario quedó pendiente** en la junta.

Este cambio es el **primer paso seguro**: una pantalla de **Inicio por perfil** que reúne los accesos y los números clave
de ese perfil. **No quita ni cambia ninguna pantalla, ruta, permiso ni pantalla de entrada**: solo agrega Inicio y lleva
a las pantallas de siempre.

**Todo viene apagado. Con las banderas apagadas, el Taller queda igual que hoy.** Las pruebas
(`backend/tests/vista-unica.test.js` y `frontend/test/vistaUnica.test.mjs`) lo comprueban. También se revisó a ojo con un
servidor de mentira, en escritorio y en celular.

---

## 1. Mapa: pantallas y qué usa cada perfil (hoy)

Los permisos del menú salen de `ALL_MENU_ITEMS` (`frontend/src/components/layout/Sidebar.jsx`). El riel los agrupa por
área (`frontend/src/diseno-3g/menuPlanta.js` › `GRUPOS_RIEL`). Hay **7 roles**: `administrador`, `diseñador`, `almacen`,
`compras`, `encargado`, `ventas` y `operador`. Un rol es un perfil; el Taller no distingue a dos personas con el mismo rol.

| Área / pantalla (ruta) | admin | diseñador | almacén | compras | encargado | ventas | operador |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **Compras** · Solicitudes de compra (`/solicitudes-compra`) | ✔ | ✔ | | ✔ | | | |
| Compras · Órdenes de compra (`/ordenes-compra`) | ✔ | ✔ | | ✔ | | | |
| Compras · Recepción de mercancía (`/recepcion-mercancia`) | ✔ | | ✔ | | | | |
| Compras · Stock bajo (`/stock-bajo`) | ✔ | | | | | | |
| Compras · Proveedores (`/proveedores`) | ✔ | | | ✔ | | | |
| **Calendario** (`/calendario`) | ✔ | ✔ | ✔ | | ✔ | ✔ | |
| **Producción** · Tablero (`/produccion`) | ✔ | ✔ | ✔ | | | | |
| Producción · Avance por área (`/avance-produccion`) | ✔ | | ✔ | | | | |
| Producción · Avisos a Producción (`/produccion/avisos`) | ✔ | ✔ | ✔ | | | | |
| **Almacén** · Inventario (`/inventario`) | ✔ | ✔ | ✔ | | | ✔ | |
| Almacén · Tickets: Orden de salida (`/pedido`) | ✔ | ✔ | | | | | |
| Almacén · Tickets: Tickets pendientes (`/pedidos-pendientes`) | ✔ | | ✔ | | | | |
| Almacén · Tickets: Historial (`/historial`) | ✔ | ✔ | | | | | |
| Almacén · Pedidos de encargados (`/pedidos-encargados`) | ✔ | | ✔ | | | | |
| Almacén · Entradas y salidas (`/entradas-salidas`) | ✔ | | ✔ | | | | |
| Almacén · Conteo cíclico (`/conteo-ciclico`) | ✔ | | ✔ | | | | |
| Almacén · Cambios por autorizar (`/solicitudes-cambio`) | ✔ | | ✔ | ✔ | | | |
| Almacén · Rollos de membrana (`/rollos-membrana`) | ✔ | | | | | | |
| Almacén · Descuento de almacén (`/descontar-almacen`) | ✔ | | | | | | |
| Almacén · Fotos de artículos con IA (`/procesamiento-masivo`) | ✔ | | | | | | |
| **Herramientas y cuadrillas** · Equipos (`/camionetas`) | ✔ | | | | | | |
| Herramientas · Herramientas de renta (`/renta-herramientas`) | ✔ | | | | | | |
| Herramientas · Mi equipo (`/mi-equipo`) | ✔ | ✔ | | | ✔ | ✔ | ✔ |
| **Administración** · Usuarios (`/usuarios`) | ✔ | | | | | | |
| Administración · Reportes (`/reportes`) | ✔ | | | | | | |
| Administración · Campaña de control (`/control-campana`) | ✔ | ✔ | ✔ | ✔ | ✔ | | |
| Administración · Tabletas de calidad (`/calidad/tabletas`, solo con `PANEL_CALIDAD`) | ✔ | | | | | | |

La pantalla de entrada de hoy (`rutaInicialPorRol`) es Inventario si el rol lo ve, Solicitudes de compra para
`compras` y, para los demás, la primera pantalla de su menú (encargado → Calendario; operador → Mi equipo).

Lo que la junta deja ver de cada perfil:

- **La persona de compras y calendario** (min 25:04–25:24) necesita en un solo lugar sus compras, los calendarios y lo
  que le toca del Taller. **Con el rol `compras` hoy no ve Calendario, Producción ni Recepción** (ver tabla). No sabemos
  con qué rol entra: es la primera pregunta.
- **El jefe de almacén y planta** (min 25:24–26:14) usa su propia pantalla (Inventario, tickets, pedidos de encargados).
  Se acordó dejársela igual. La renta de herramientas todavía no se despliega.
- **Inventario** (min 26:40–27:10): al principio todo vivía ahí. Hay cosas que no deberían estar en inventario
  (por ejemplo, las pantallas). Falta decidir dónde va cada cosa.

## 2. Lo hecho

### Inicio (`/inicio`)

Una pantalla por perfil (`frontend/src/rediseno2/inicio/VistaInicio.jsx`, lógica pura en `vistaUnica.js`):

- **Lo que te espera**: una tira con los números que piden atención y son mayores que cero, primero lo urgente y hasta
  6. Cada número lleva a su pantalla.
- **Avisos del Taller** (solo administración): lo que hoy solo daba `/api/seguimiento/pendientes` y ninguna pantalla
  mostraba. Incluye tickets de salida que no llegan a Drive, la lista de celdas del calendario que no es de hoy y avisos
  que no salieron.
- **Por área** (Producción, Compras, Almacén, Calendario, Herramientas, Administración): cada pantalla que el rol **ya
  ve en su riel**, con su nombre, para qué sirve y su número al lado. El orden de las áreas depende del perfil
  (`ORDEN_AREAS`); por ejemplo, compras ve Compras primero. Almacén (que también hace calidad: Charly) ve **Producción
  primero** desde el 3-dic, y luego Almacén.
- Los accesos salen del **mismo riel** (`rielR2`): mismos permisos y mismas pantallas ocultas con «Personalizar menú».
  **Inicio nunca enseña más que el menú.** Un número de una pantalla que el rol no ve, o que la persona ocultó, no sale.
- Si los números no cargan, los accesos funcionan igual y aparece «Reintentar». Si falla una sola fuente, ese número sale
  con «—».
- Con la vista encendida, «Inicio» va primero en el riel y el logo lleva a Inicio. La barra inferior del celular no cambia.

### Números clave (servidor: `GET /api/vista-unica/resumen`)

Salen de **las mismas funciones que usan las pantallas**. El servidor llama por dentro a los controladores de siempre con
la sesión de quien pide (`deControlador` en `backend/src/services/vistaUnica.service.js`). Así cuentan lo mismo que la
pantalla y respetan sus reglas por rol. No escriben nada ni mandan avisos.

| Número | Lleva a | Lo ven | Sale de |
|---|---|---|---|
| Solicitudes de compra por atender | Solicitudes de compra | admin, diseñador, compras | `GET /api/ordenes-compra/estadisticas` |
| Órdenes de compra en borrador | Órdenes de compra | admin, diseñador, compras | ídem |
| Órdenes enviadas o parciales por recibir | Recepción | admin, almacén | conteo de órdenes `enviada` y `parcial` |
| Artículos en su mínimo o debajo | Stock bajo | admin | `GET /api/reportes/stock-bajo` |
| Tickets de material por surtir | Tickets pendientes | admin, almacén | `GET /api/pedidos/pendientes` |
| Pedidos de encargados sin atender | Pedidos de encargados | admin, almacén | `GET /api/pedidos-encargados/contador` |
| Cambios por autorizar (almacén: los suyos en espera) | Cambios por autorizar | admin, almacén, compras | `GET /api/solicitudes-cambio/contador` (solo `pendientes`) |
| Tus cambios rechazados en los últimos 7 días (solo almacén; aviso, no urgencia) | Cambios por autorizar | almacén | conteo de sus solicitudes `rechazada` con `fecha_resolucion` dentro de la ventana (`PLANTA_VISTA_UNICA_RECHAZOS_DIAS`) |
| Obras urgentes y obras en producción | Tablero de producción | admin, diseñador, almacén | `GET /api/produccion/estadisticas` |
| Pedidos vencidos, tickets sin llegar a Drive, celdas del calendario sin entender | Pedidos de encargados / Avisos / Calendario | admin | `GET /api/seguimiento/pendientes` |

Encargado, ventas y operador no tienen números por ahora: su Inicio solo trae accesos.

**Por qué los rechazados llevan ventana de días.** Un cambio rechazado nunca cambia de estado: no se puede aprobar
después, no se borra y no tiene marca de «visto». Contar todos los rechazos de la historia (lo que hace `rechazadas` del
contador de siempre) dejaría el número fijo para siempre, en rojo y al frente de Inicio, sin nada que la persona pueda
hacer. Por eso Inicio cuenta solo los rechazados en los últimos días (7 por omisión) y como aviso, no como urgencia. Se
corrige pidiendo el cambio otra vez; el rechazado se queda como está.

No se incluyeron las **instalaciones de hoy del calendario** porque el calendario se lee de Google Sheets. Esa hoja ya se
quedó sin cuota de lecturas el 29-sep. Si Isa lo quiere, se puede agregar leyendo lo que el calendario ya tiene guardado.

Una prueba revisa que cada número lo vean **solo los roles que ven su pantalla en el menú** (lee `Sidebar.jsx`), para
que no se desfasen.

### Archivos

- Servidor: `backend/src/services/vistaUnica.service.js` (banderas, catálogo, fuentes) y
  `backend/src/routes/vistaUnica.routes.js` (`/api/vista-unica/yo` y `/resumen`, montadas en `server.js` junto a calidad).
  Las dos banderas se agregaron a `banderasPlanta()` (`/salud`).
- Pantalla: `frontend/src/rediseno2/inicio/` (`VistaInicio.jsx`, `vistaUnica.js`, `useVistaUnica.js`, `inicio.css`) y
  `frontend/src/services/vistaUnica.service.js`. Se tocaron cuatro archivos de siempre, sin cambio con la vista apagada:
  `App.jsx` (ruta `/inicio` y entrada), `LoginPage.jsx` (entrada después del login), `EntrarRegresoPage.jsx` (entrada
  después de Cuentas 3G) y `Armazon.jsx` (Inicio en el riel y en el logo).
- Pruebas: `backend/tests/vista-unica.test.js` (22) y `frontend/test/vistaUnica.test.mjs` (21).

## 3. Cómo se enciende

Variables del servidor del Taller (Railway). Se leen en cada petición; no hace falta volver a construir la pantalla.

| Variable | Encendida | Apagada (por omisión) |
|---|---|---|
| `PLANTA_VISTA_UNICA` | `1` (o `si`, `on`, `todos`) para todos los roles; o una lista de roles, p. ej. `compras` o `compras,almacen` (acepta `disenador` sin ñ). Para esos roles existen `/inicio`, «Inicio» en el riel y el logo a Inicio. Además, **administración (Isa) y almacén (Charly) entran por el Tablero de producción** (`/produccion`) y ya no por Inventario. | `/api/vista-unica/*` responde 404 **sin pedir sesión**; `/inicio` manda a la pantalla de siempre; el riel, el logo y la entrada quedan como hoy; no se guarda nada en el navegador. |
| `PLANTA_VISTA_UNICA_ARRANQUE` (pide la anterior) | `1`: al entrar al Taller (`/`, después del login y al regresar de Cuentas 3G) se abre Inicio en vez de la pantalla de siempre. | Inicio solo es una entrada más del menú. |
| `PLANTA_VISTA_UNICA_RECHAZOS_DIAS` (ajuste, no bandera; solo cuenta con la vista encendida para almacén) | Número de días que cuenta «Tus cambios rechazados» de almacén, p. ej. `14`. `0` quita ese número. | Sin poner (o inválida): 7 días. |

Orden sugerido:

1. Publicar. Con las variables sin poner no cambia nada.
2. Poner `PLANTA_VISTA_UNICA` **solo para el primer perfil** que Isa elija (ver preguntas), p. ej. `compras`. Revisar en
   `/salud` que salga encendida. Probar con ese usuario: Inicio en el riel, números iguales a los de cada pantalla.
3. Cuando ese perfil lo use bien, sumar roles a la lista (o `1` para todos).
4. Si Isa quiere que Inicio sea la primera pantalla: `PLANTA_VISTA_UNICA_ARRANQUE=1`. El navegador lo aprende en la
   primera carga después de encenderla; **desde la siguiente entrada** abre Inicio.

### Charly e Isa entran por Producción (3-dic-2026)

Pedido de Isa: que ni ella ni Charly entren al Taller por Inventario. Con `PLANTA_VISTA_UNICA` encendida para su rol:

- **Entrada**: `administrador` y `almacen` abren el **Tablero de producción** (`/produccion`) al entrar (`/`, después del
  login y al regresar de Cuentas 3G). Lo dice el servidor en `/api/vista-unica/yo` (`entrada`) y el navegador lo aprende
  igual que el arranque: **desde la siguiente entrada**. Si además está `PLANTA_VISTA_UNICA_ARRANQUE=1`, manda Inicio.
- **Inicio de almacén**: Producción va primero (`ORDEN_AREAS.almacen`), luego Almacén, Compras y lo demás.
- No cambia ningún permiso, menú ni ruta: solo la primera pantalla y el orden en Inicio. Los demás roles entran como hoy.
- Para Charly solo: `PLANTA_VISTA_UNICA=almacen`. Para los dos: `PLANTA_VISTA_UNICA=almacen,administrador`. Ojo: el Taller
  no distingue personas, así que **todos** los de ese rol cambian de entrada (otro administrador también entra por
  Producción; si alguien más tiene el rol almacén, también).

Para apagar, borrar la variable o ponerla en `0`. Todo regresa a como hoy, y el aviso guardado en cada navegador se borra
solo la siguiente vez que el Taller pregunta.

## 4. Errores que ya existían (no se tocaron)

- **Pantallas sin candado por URL**: en `App.jsx` solo `/inventario`, `/pedidos-encargados` y las pantallas nuevas
  revisan el rol. Las demás abren si alguien teclea la dirección aunque no estén en su menú. El servidor protege algunos
  datos (stock bajo, usuarios), pero la pantalla abre. Inicio no agrega ninguna entrada de ese tipo: solo lleva a lo que
  el menú ya muestra.
- **Recepción de mercancía revisa solo las 50 órdenes más recientes** y de ahí filtra las enviadas y parciales. Una
  enviada más vieja no sale en esa pantalla. Inicio cuenta **todas**, así que en ese caso marcaría más órdenes que las que
  se ven en Recepción.
- **Roles**: el modelo `Usuario.js` declara 5 roles (sin `ventas` ni `operador`), pero el alta de usuarios y el menú usan
  7. Desde el código no se puede saber cuáles tiene la base de producción.
- **`backend/node_modules` está guardado en git** como un enlace a una carpeta de otra computadora (commit `aa2880a`). En
  una copia nueva hay que quitar ese enlace antes de `npm ci`.
- **El contador de cambios (`GET /api/solicitudes-cambio/contador`) cuenta todos los rechazados de la historia.** Su
  comentario dice «rechazadas no vistas», pero el modelo `SolicitudCambio` no tiene marca de visto y la consulta no tiene
  fecha. Ninguna pantalla lo usa hoy (`solicitudesCambioService.contador` no se llama en ningún lado), así que nadie lo
  ve. Inicio ya no lee ese campo (ver «Por qué los rechazados llevan ventana de días»).

## 5. Preguntas para Isa

1. **La persona de compras y calendario** (min 25:04): ¿con qué usuario y rol entra hoy al Taller? Con `compras` no ve
   Calendario, Producción ni Recepción, e Inicio solo junta lo que su rol ve. ¿Qué preferimos?
   (a) darle el rol `diseñador`, que ve compras, calendario, producción y orden de salida;
   (b) ampliar el rol `compras` con Calendario y Producción, lo que afecta a todos los de compras; o
   (c) crear un perfil nuevo de oficina.
2. **«Ver parte de esto»** (min 25:04): ¿qué datos de Ventas u Operación necesita ver ella dentro del Taller? Juntar datos
   de otros sistemas es el paso de «APIs entre sistemas» (min 26:28) y **no se hizo aquí**.
3. **Inventario** (min 26:40–27:10): ¿qué sale del inventario y a dónde va? En la junta salieron las pantallas y otro
   artículo que no se entiende en la grabación. ¿Los artículos marcados como herramienta se pasan a «Herramientas y
   cuadrillas»? ¿Herramientas de renta se queda fuera hasta que se despliegue?
4. **El jefe de almacén y planta**: se acordó que conserve su pantalla. ¿Lo dejamos sin Inicio (fuera de la lista de
   `PLANTA_VISTA_UNICA`) o con Inicio en el menú, pero sin que sea su entrada?
5. **Orden de encendido**: ¿qué perfil va primero y quién después? ¿Inicio debe ser la pantalla de entrada
   (`PLANTA_VISTA_UNICA_ARRANQUE`) o solo una entrada del menú?
6. **Números por perfil**: ¿falta o sobra alguno de la tabla de arriba? Por ejemplo, las instalaciones de hoy y mañana
   para quien ve el calendario, o las órdenes por aprobar para compras.
7. **Avisos del Taller** (tickets que no llegan a Drive, calendario sin leer, avisos que no salieron): hoy solo los ve
   administración. ¿Alguien más debe verlos?
8. **Cambios rechazados de almacén**: Inicio cuenta los de los últimos 7 días (`PLANTA_VISTA_UNICA_RECHAZOS_DIAS`). ¿Les
   sirve ese plazo, otro, o prefieren quitar el número (`0`)? Si quieren que se borre cuando la persona lo vea, hay que
   agregar una marca de «visto» a las solicitudes de cambio; eso es un cambio a la base y no se hizo aquí.
