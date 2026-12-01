# Chichén Itzá · Recorridos virtuales

Actividad 7 de Sistemas Distribuidos (LIS-4052, UDLAP). La aplicación reutiliza las páginas HTML, los componentes CSS y el mapa SVG de la Actividad 6. Implementa registro, autenticación, catálogos, reservas, recorrido en grupo o individual, presencia, chat, moderación y calificación.

## Arquitectura

El navegador presenta los formularios y el visor. jQuery consulta y modifica recursos HTTP; Socket.IO avisa a cada sala de los cambios confirmados. Express aplica las reglas del modelo de objetos y administra sesiones de conexión. MySQL conserva los catálogos, reservas, itinerarios, cambios, chat y calificaciones. El servicio asigna a cada conexión un nodo regional lógico dentro de un único proceso de aplicación. [Arquitectura y contratos](docs/contratos.md)

## Inicio

Requiere Node.js 22 o posterior, npm y MySQL 8.4. Los pasos son compatibles con macOS y Linux. Las pruebas de interfaz requieren Chromium instalado mediante Playwright.

1. Ejecuta `npm ci` y copia `.env.example` a `.env`.
2. En `.env`, completa `DB_PASSWORD`, `MYSQL_ROOT_PASSWORD` y `DEMO_PASSWORD` con valores de uso local. La contraseña de demostración debe tener al menos diez caracteres.
3. Con Docker Compose, ejecuta `docker compose up -d --wait`. Con una instalación nativa, crea una base UTF-8 y un usuario con permisos sobre esa base. Ajusta `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` y `DB_PASSWORD` a dicha instalación.
4. Ejecuta `npm run db:init` para crear el esquema y cargar el catálogo, las cuentas y los recorridos de ejemplo.
5. Ejecuta `npm run build` para compilar el front con Webpack (genera `dist/`).
6. Ejecuta `npm start` y abre `http://127.0.0.1:3000`. Si no existe `dist/`, o con `npm run start:public`, se sirven las páginas originales de `public/`.

`HOST` y `PORT` definen la dirección HTTP. `DB_SOCKET` permite usar un socket Unix en vez de TCP. `COOKIE_SECURE=1` activa cookies exclusivas de HTTPS para un despliegue con TLS. `MYSQL_ROOT_PASSWORD` se usa al inicializar el contenedor. `DEMO_PASSWORD` solo se aplica al crear las cuentas de demostración y debe coincidir con el valor usado en las pruebas. El inicializador conserva las cuentas ya existentes.

| Cuenta de demostración | Correo | Función |
|---|---|---|
| Administración | `admin@demo.invalid` | Gestiona participantes, avatares, zonas, regiones, recorridos y nodos |
| Guía | `guia@demo.invalid` | Dirige La Gran Plaza y El Castillo y el recorrido del Observatorio |
| Visitante | `visitante@demo.invalid` | Reserva y visita zonas públicas |
| Investigador | `investigador@demo.invalid` | Visita zonas públicas y restringidas habilitadas |

## Segunda entrega: Lamport, Webpack, Neo4j y mediciones

- **Reloj de Lamport** (`src/lamport.js`): cada nodo lógico y cada visor tienen su reloj; las acciones guardan `(lamport, nodo)`. Si tu base es anterior, `npm run db:init` agrega las columnas.
- **Webpack** (`webpack.config.js`, `front/`): junta y minifica JS y CSS, optimiza los SVG de `public/img/` y pone hash en los nombres para cachearlos un año. `COMPRESION=0` apaga gzip para comparar.
- **Neo4j (opcional)**: `docker compose --profile grafo up -d --wait` y llena `NEO4J_URI`, `NEO4J_USER` y `NEO4J_PASSWORD` en `.env`. El catálogo marca recorridos recomendados (`GET /api/recomendaciones`); sin Neo4j la recomendación se calcula con MySQL.
- **Mediciones** (`bench/`): `node bench/lamport.js`, `node --env-file=.env bench/async.js`, `node bench/transporte.js`, `node --env-file=.env bench/front.js` (requiere `npm run build`) y `node --env-file=.env bench/grafo.js` (requiere Neo4j). Los resultados quedan en `bench/resultados/` y se explican en la sección 10 del reporte.

## Demostración de dos clientes

Abre dos perfiles de navegador independientes. En uno inicia sesión como visitante y reserva «La Gran Plaza y El Castillo». En el otro entra como guía y abre el mismo recorrido. Inicia desde el visor del guía y avanza a El Castillo. Ambos visores deben mostrar el cambio sin navegación completa. Envía un mensaje desde el visitante y comprueba que aparezca en el chat del guía. Recarga uno de los visores y verifica que recupera la posición y el chat. Al finalizar desde el visor del guía, el visitante puede calificar la visita.

Para gestionar el catálogo abre Administración con la cuenta correspondiente. La pantalla Participantes crea el avatar junto con la cuenta y permite asignar roles. La pantalla Avatares edita sus propiedades y permite darlo de baja mediante reemplazo. En Regiones el alta incluye un primer nodo. Al crear un recorrido, introduce la fecha y hora en UTC y elige las paradas en orden. El itinerario individual tiene cupo de uno.

## Pruebas

```sh
npm test
npm run test:integracion
npx playwright install chromium
npm run build
npm run test:navegador
```

Usa una base de demostración para las pruebas de integración y navegador. Crean cuentas y recorridos con identificadores únicos y conservan parte del historial para comprobar la recuperación. `EVIDENCIAS_DIR=docs/evidence` habilita capturas del navegador. Las pruebas de integración reinician el servicio HTTP, y la comprobación manual del reinicio de MySQL queda documentada en las evidencias.

| Situación | Acción |
|---|---|
| MySQL no responde | Comprueba el estado de MySQL y que `DB_HOST`/ `DB_PORT` apunten a la instancia activa |
| Tablas ausentes | Verifica `DB_NAME` y ejecuta `npm run db:init` |
| Autenticación de prueba rechazada | Usa la contraseña con la que se inicializó la base de demostración |
| El puerto HTTP está ocupado | Cambia `PORT` en `.env` y usa el nuevo puerto en la URL |
| Los botones del visor están desactivados | Comprueba que la sesión esté activa y que el visor haya entrado a la sala |
| Error de Chromium no instalado | Ejecuta `npx playwright install chromium` |

## Directorios

- `public/` contiene las interfaces, estilos, imágenes y JavaScript del navegador; `front/` los puntos de entrada de Webpack y `dist/` la versión compilada (no se sube al repo).
- `src/` contiene el dominio, repositorios, lógica de negocio, API y Socket.IO.
- `database/` y `scripts/` contienen el esquema, los catálogos iniciales y el inicializador.
- `tests/` contiene las pruebas unitarias, de integración y navegador; `bench/` los scripts de medición y sus resultados.
- `docs/` contiene la auditoría, contratos, trazabilidad, fuentes del reporte, diagramas y evidencias.
