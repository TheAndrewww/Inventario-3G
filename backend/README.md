# 📦 Inventario 3G - Backend

Backend del Sistema de Gestión de Inventario para 3G Arquitectura Textil

## 🚀 Tecnologías

- **Node.js** - Runtime de JavaScript
- **Express** - Framework web
- **PostgreSQL** - Base de datos
- **Sequelize** - ORM
- **JWT** - Autenticación
- **QRCode** - Generación de códigos QR
- **PDFKit** - Generación de PDFs

## 📋 Requisitos Previos

- Node.js 18+
- PostgreSQL 14+
- npm o yarn

## 🔧 Configuración Inicial

### 1. Instalar dependencias

```bash
npm install
```

### 2. Configurar variables de entorno

Copia el archivo `.env.example` a `.env` y configura tus credenciales:

```bash
cp .env.example .env
```

Edita el archivo `.env` con tus configuraciones:

```env
DB_HOST=localhost
DB_PORT=5432
DB_NAME=inventario3g
DB_USER=postgres
DB_PASSWORD=tu_password
JWT_SECRET=tu_secret_key
```

<!-- 2-ene-2027 · Cambiar la lectura histórica y las revisiones de carpetas de forma independiente. -->
### Hojas de 2026 y carpetas de producción

Las dos variables del backend vienen vacías. Solo `1` activa cada cambio. Reinicia el backend al cambiar
cualquiera de ellas y revisa `/salud` con sesión de administración. El detalle muestra las dos banderas y la
fuente de las hojas en la pieza `hojas`.

- Para leer la copia de las hojas, confirma que Operación tenga el Índice y el Calendario de 2026 al día y
  que el acceso de `planta` tenga `hojas.leer`. Operación también necesita `HOJAS_LIBROS_PLANTA` con los
  identificadores de esos dos libros separados por coma (y los de otros que usen con IMPORTRANGE). Vacía, contesta 403
  a todo. Publica y configura primero Operación. Reutiliza `OPERACION_URL` y `LLAVE_HACIA_OPERACION` y pon
  `HOJAS_PROPIAS=1`. El Taller solo lee. Conserva los mismos libros y rangos y consulta los comentarios en
  la misma puerta. No requiere credenciales de Google para las hojas. La agenda de 2027 conserva su propia bandera.
- Si la configuración está incompleta, el servicio arranca, salud avisa y la lectura falla. La pieza `hojas` recuerda
  la última lectura que falló de cada libro, con su código y su hora, hasta que ese libro se vuelve a leer bien. No hace
  peticiones nuevas: después de encender, espera una vuelta (cinco minutos) antes de revisarla. Una caída temporal
  admite dos reintentos de lectura. No hay regreso automático a Google. Si faltan los comentarios aún sale el
  calendario. El barrido sigue leyendo las doce pestañas de 2026 y la marca de entrega en la columna E.
  Con cualquiera de las fuentes, si un mes con obras activas llega vacío, el registro indica el mes, sus obras quedan
  como estaban y los demás meses siguen. Revisa el origen.
- Antes de poner `TALLER_DRIVE_NO_ENTRA=1`, confirma que los planos y tickets históricos estén registrados
  en las obras. La revisión inicial, la de diez minutos y las manuales quedan apagadas. La ventana muestra
  lo registrado y lo de B2 según el corte. Los cambios hechos directamente en PRODUCCIÓN dejan de entrar.
  Los archivos que solo estaban en la carpeta quedan fuera de la lista. Sus ligas siguen sujetas a los permisos
  y a la disponibilidad de Drive o de `COPIA_DRIVE`.
- Con `TALLER_DRIVE_NO_ENTRA=1`, si alguien borra o mete un renglón en el Índice, los planos registrados siguen a su
  obra por el nombre dentro de la misma pestaña. Un nombre corregido en su renglón los conserva. Si no se sabe de quién
  son, la obra queda sin planos y el registro dice cuáles salieron: súbelos otra vez desde la obra. Cuando cambia el
  tipo, EXTENSIVO o PREMIUM, las marcas de Manufactura y Herrería se calculan con los planos registrados.
- Subir producción, tickets y reportes conserva los destinos que deciden `TALLER_2027_SIN_DRIVE` y las
  banderas de B2. Si corresponde guardar en Drive, el sistema todavía necesita acceso para esa subida.
  Los planos y tickets se anotan al subirlos. Los reportes siguen en Calidad. La consulta de Ventas es independiente.

**Para volver atrás**, comprueba primero los permisos de lectura de Google y que el Índice y el Calendario
originales estén al día con los cambios de la copia. Vacía `HOJAS_PROPIAS` para regresar a Sheets y a la
exportación de comentarios de Drive. Vacía `TALLER_DRIVE_NO_ENTRA` para que las carpetas vuelvan a actualizar
las ligas y las listas. Puedes revertir una sola bandera. Reinicia el backend y verifica el detalle de `/salud`.
Los cambios de bandera no copian datos entre servicios.

<!-- 10-dic-2026 · Configuración y consultas históricas para el corte del Taller. -->
### Taller 2027 sin Drive

<!-- 11-dic-2026 · Se explican las banderas que activa el corte y el encendido independiente de la agenda. -->
`TALLER_2027_SIN_DRIVE` es opcional en el backend. Ausente o en `0` conserva los flujos anteriores. En `1` activa
`TALLER_OBRAS_DESDE_OPERACION`, `TALLER_LIBRO_OBRAS`, `TALLER_PRODUCCION_B2` y `TALLER_TICKETS_B2`, aunque sus valores
estén vacíos o en `0`. El estado efectivo se ve en `/salud` con detalle. La agenda se activa aparte con
`TALLER_AGENDA_OPERACION=1`. El 1 y 2 de enero de 2027 pertenecen a diciembre operativo. El 3 de enero arranca enero
operativo, en hora de México.

Antes de encenderla, prepara en Operación las puertas de agenda, pedidos y Libro, y comprueba que el acceso del Taller
tenga los alcances `agenda.leer`, `pedidos.leer` y `obras.leer`. Configura `OPERACION_URL` y `LLAVE_HACIA_OPERACION` por el
canal habitual. Alinea `TALLER_AGENDA_DESDE`, `AGENDA_DESDE` de Operación y `TALLER_OBRAS_DESDE` al 3 de enero de 2027.
Configura el almacén privado con `TALLER_B2_KEY_ID`, `TALLER_B2_KEY`, `TALLER_B2_BUCKET` y `TALLER_B2_ENDPOINT`.
`TALLER_B2_PREFIJO` sigue siendo opcional. B2 requiere listar, leer, subir, copiar y borrar objetos para manejar versiones.
Las rutas de subida de planos siguen dependiendo de `TALLER_SUBIR_PRODUCCION`, el panel de `PANEL_CALIDAD` y los planos
de terminal necesitan `TERMINAL_CODIGOS`. La configuración es del backend y reutiliza el esquema actual.

### Descargar producciones

<!-- 23-dic-2026 · Qué hace la bandera del ZIP y qué deja fuera. -->
`TALLER_DESCARGAR_PRODUCCION=1` agrega **Descargar producciones** en «Más acciones» del tablero, solo para administración: un ZIP
con los PDF vigentes de manufactura y herrería de las obras elegidas, también de las cerradas, con `INDICE.csv` y, si algo no se
pudo leer, `FALTARON.txt`. Solo lee de Drive o B2. No incluye tickets, reportes, ANTERIORES ni lo que la ventana de la obra ya oculta
(pedido, importes y formatos de cierre). Viene apagada: sus rutas responden 404 y la ventana de la obra sigue siendo solo para ver.

<!-- 11-dic-2026 · Dejar explícitas las banderas desde el encendido conserva también los avales de 2027 al revertir. -->
Antes de encender el corte, deja explícitas `TALLER_OBRAS_DESDE_OPERACION=1`, `TALLER_LIBRO_OBRAS=1`,
`TALLER_PRODUCCION_B2=1` y `TALLER_TICKETS_B2=1`, con las variables `TALLER_B2_*` del mismo almacén.
Activa también `PANEL_CALIDAD=1` y `TALLER_CALIDAD_2027=1` para seguir guardando en B2 los PDF de aval de 2027 al revertir.

<!-- 11-dic-2026 · El ensayo de agenda precede al corte y los tickets ambiguos tienen dos caminos. -->
Pon `TALLER_AGENDA_OPERACION=ensayo` y espera al menos una pasada de 5 minutos. Confirma que el registro muestre una
lectura correcta y cambia la agenda a `1`. Activa `TALLER_2027_SIN_DRIVE=1` en el backend al iniciar el corte de archivos
del 1 de enero y reinicia el servicio. Deja las hojas y
carpetas de 2026 con permisos de lectura. Los planos, tickets y reportes de aval que se generen desde el encendido,
incluidos los de obras históricas, quedan en B2 bajo la llave de su obra. Conserva el orden de los renglones del Índice
histórico porque las obras antiguas pueden identificarse por pestaña y renglón. Un reemplazo de un plano histórico
se marca en B2 y el original queda disponible en Anteriores mientras se pueda leer Drive. Si el nombre de la obra es
ambiguo, la cola del servidor guarda el ticket como `sin_carpeta` para reintentar. Con `TICKET_DRIVE_DESDE_SERVIDOR=0`,
la subida del navegador devuelve `409` y el ticket queda sin archivar. Corrige la identidad de la obra antes de volver
a subirlo.

El botón «Traer obras» y `/api/avisos-whatsapp/produccion/agenda?fresco=1` informan en `lecturas` el resultado del Índice,
pedidos, Libro y agenda. La ruta del bot también requiere `desde` y `hasta`. Si falla la lectura de Google, revisa el
registro para saber qué parte histórica faltó.

<!-- 11-dic-2026 · La reversión conserva los flujos de 2027, incluidos los PDF de aval, y explica qué pasa con 2026. -->
**Cómo revertir el corte**

1. Antes de apagar el corte, confirma que estén explícitas `TALLER_OBRAS_DESDE_OPERACION=1`, `TALLER_LIBRO_OBRAS=1`,
   `TALLER_PRODUCCION_B2=1`, `TALLER_TICKETS_B2=1`, `PANEL_CALIDAD=1` y `TALLER_CALIDAD_2027=1`. Conserva las
   variables `TALLER_B2_*` del mismo almacén y `TALLER_AGENDA_OPERACION=1`. Luego pon `TALLER_2027_SIN_DRIVE=0` y
   reinicia el backend. Así siguen llegando los pedidos y los cambios del Libro, las obras de 2027 sin carpeta de Drive
   siguen guardando sus planos, tickets y PDF de aval en B2 y la agenda sigue dando las citas sin disparar avisos de que
   dejaron de instalarse.
2. Si también necesitas apagar la agenda, cambia primero `TALLER_AGENDA_OPERACION=ensayo`. Espera una pasada exitosa de
   5 minutos y comprueba en el registro que cambió la fuente. Puede salir un resumen al grupo de PRODUCCIÓN. Después
   puedes vaciar la variable. Vaciarla directamente puede generar avisos por obra.
3. Al apagar el corte, los planos, tickets y avales de obras de 2026 que se guardaron en B2 dejan de aparecer en sus
   listados. Los archivos siguen en B2. Los flujos de 2026 vuelven a intentar guardar en Drive y pueden fallar si sus
   permisos siguen en solo lectura.

<!-- 11-dic-2026 · Verificaciones pendientes antes del encendido. -->
**Pendientes antes de encender**

- Haz una prueba en preproducción con las puertas de Operación y un bucket privado de B2. Comprueba agenda, equipos,
  pedidos y Libro, y prueba subir y reemplazar planos, archivar tickets y avales y abrirlos desde el tablero y la
  terminal. Incluye una obra de diciembre sin carpeta ligada y una falla de lectura de Google. Las pruebas de este
  cambio usan servicios simulados.
- Si Drive falla, la ventana de producción sigue mostrando B2 y solo el registro informa que faltaron los archivos
  históricos. Revisa el registro antes de dar por completo el listado de una obra mixta.

**Consultas del ÍNDICE histórico (taller-08 y taller-09)**. Usa `?anio=2026` para indicar el libro en
`GET /api/produccion/meses-disponibles` y `GET /api/produccion/preview-sheets/:mes`. Consultan pestañas y renglones
del ÍNDICE, respectivamente. `GET /api/admin/ensayo-id3g` usa los meses del barrido configurado y compara la lectura
con y sin la columna de ID 3G. Las tres consultas siguen ligadas al ÍNDICE histórico.

### 3. Crear base de datos

Conéctate a PostgreSQL y crea la base de datos:

```sql
CREATE DATABASE inventario3g;
```

### 4. Iniciar servidor

**Desarrollo:**
```bash
npm run dev
```

**Producción:**
```bash
npm start
```

El servidor estará disponible en `http://localhost:5000`

## 📁 Estructura del Proyecto

```
backend/
├── src/
│   ├── config/         # Configuración (DB, etc.)
│   ├── models/         # Modelos de Sequelize
│   ├── controllers/    # Controladores de rutas
│   ├── routes/         # Definición de rutas
│   ├── middleware/     # Middlewares personalizados
│   └── utils/          # Utilidades (QR, PDF, etc.)
├── uploads/            # Archivos subidos
├── server.js           # Punto de entrada
├── .env                # Variables de entorno
└── package.json        # Dependencias
```

## 🔐 Variables de Entorno

| Variable | Descripción | Valor por defecto |
|----------|-------------|-------------------|
| `PORT` | Puerto del servidor | 5000 |
| `NODE_ENV` | Entorno de ejecución | development |
| `DB_HOST` | Host de PostgreSQL | localhost |
| `DB_PORT` | Puerto de PostgreSQL | 5432 |
| `DB_NAME` | Nombre de la base de datos | inventario3g |
| `DB_USER` | Usuario de PostgreSQL | postgres |
| `DB_PASSWORD` | Contraseña de PostgreSQL | - |
| `JWT_SECRET` | Secret para JWT | - |
| `JWT_EXPIRE` | Tiempo de expiración JWT | 7d |
| `FRONTEND_URL` | URL del frontend | http://localhost:5173 |

## 📡 API Endpoints

### Autenticación
- `POST /api/auth/register` - Registrar usuario
- `POST /api/auth/login` - Iniciar sesión
- `GET /api/auth/verify` - Verificar token

### Artículos
- `GET /api/articulos` - Listar artículos
- `GET /api/articulos/:id` - Ver artículo
- `GET /api/articulos/qr/:qr` - Buscar por QR
- `POST /api/articulos` - Crear artículo
- `PUT /api/articulos/:id` - Actualizar artículo
- `DELETE /api/articulos/:id` - Eliminar artículo

### Movimientos
- `GET /api/movimientos` - Listar movimientos
- `GET /api/movimientos/:id` - Ver movimiento
- `POST /api/movimientos` - Crear retiro
- `PUT /api/movimientos/:id` - Actualizar estado

## 🧪 Testing

```bash
npm test
```

## 📝 Licencia

Privado - 3G Arquitectura Textil

### Correcciones del Taller y archivos de Ventas

<!-- 11-dic-2026 · Documentar las banderas optativas y dónde revisar lo que dejan los procesos. -->

- `TALLER_RESPETAR_EDICIONES_MANUALES=1` guarda las correcciones humanas y deja propuestas del Índice, del Libro, de los cierres por la puerta, del barrido, de los costos de factura y de las marcas de campaña. Viene apagada. Compras puede usar **Guardar cantidad** en la solicitud pendiente y ver ahí la reposición propuesta.
- `TALLER_VENTAS_HOMONIMOS_REVISION=1` pide una coincidencia exacta por ID 3G cuando la obra ya tiene ID. Si Ventas no lo confirma, la ventana pide que la oficina valide con teléfono e ID 3G. Viene apagada y conserva las condiciones de `TALLER_ARCHIVOS_VENTAS`.

El detalle de `/salud` muestra ambas banderas. Con la primera encendida, administración puede consultar `GET /api/configuracion/correcciones-taller` con `tipo=etapa|cantidad|costo|campana|factura` y seguir con `despues` usando el valor de `siguiente` que devuelve la consulta. Ahí quedan las propuestas, los orígenes de los cierres y el comprobante completo que recibió el Taller en la puerta de costos, con el UUID, la fecha, el proveedor y sus partidas. La puerta recibe esos datos sin un PDF ni un XML adjunto.

<!-- 11-dic-2026 · Indicar cómo resolver lo que los procesos dejan pendiente. -->
Con la primera bandera encendida, administración ve **Propuestas pendientes** en el tablero de producción. Para resolver un cierre, revisa la obra y marca la etapa en el tablero. Para resolver una marca de campaña, guarda la calificación y nota que correspondan en la celda indicada.

<!-- 11-dic-2026 · Distinguir los cierres guardados de los que quedaron para revisión. -->
Si todos los cierres pendientes o la marca de campaña quedan en propuesta, la puerta devuelve HTTP 409 con `ok: false` y `codigo: PROPUESTA`. Si se cerró al menos una etapa y otras quedaron en propuesta, devuelve HTTP 200 con `ok: true`, `cerradas`, `propuestas` y `codigo: PROPUESTA_PARCIAL`. El grupo de Producción recibe aviso de las etapas que sí se cerraron.

El Índice no trae la hora de edición de la E. El Taller usa las marcas observadas en sus lecturas y recuerda en memoria las que siguen iguales. Si falta la referencia, la primera marca leída sirve para comparar las siguientes. En el Libro también compara `actualizado`. Para costos, las facturas con solo fecha del mismo día de la corrección y aquellas sin una fecha válida quedan para revisión.
