# Arquitectura y contratos de comunicación

La presentación mantiene HTML/CSS, emite solicitudes `$.ajax()` con JSON y dibuja el visor SVG a partir de la instantánea. La lógica de negocio instancia objetos de dominio con los datos del repositorio, asigna nodos regionales lógicos y publica cambios por sala. La persistencia usa tablas relacionales InnoDB y `mysql2`. Las escrituras se serializan con `SELECT … FOR UPDATE` sobre `reloj`; cada escritura validada obtiene una revisión monotónica. La transacción confirma posteriormente las actualizaciones de datos, la revisión y el historial. El proceso emite una notificación tras el commit. En el visor una cola corta reúne notificaciones y evita aplicar respuestas más antiguas.

## Convenciones HTTP

Todas las rutas se prefijan con `/api`. El cuerpo de mutaciones es un objeto `application/json`, incluido `{}` cuando no hay campos. `{datos: …}` indica éxito y `{error:{mensaje:"…"}}` indica error. `401` indica sesión requerida o credenciales inválidas, `403` una denegación, `404` una referencia ausente, `409` un conflicto de estado o integridad, `422` datos inválidos, `415` tipo de contenido incorrecto, `429` límite de intentos y `500` un error de servicio.

| Método y ruta | Identidad | Entrada | Éxito |
|---|---|---|---|
| GET /sesion | Opcional | — | 200 con identidad mínima o null |
| POST /sesion | Pública | correo, password | 200 y cookie HttpOnly, SameSite=Strict |
| DELETE /sesion | Opcional | {} | 200; revoca el acceso y desconecta sus sockets |
| POST /registro | Anónima | nombre, correo, password, pais, idioma, alias, color, rol, terminos, subtitulos, recorrido opcional | 201; crea cuenta, avatar, reserva opcional y cookie en una transacción |
| GET /catalogo | Opcional | — | 200; agenda, roles, zonas y marca de reserva propia |
| GET /estadisticas | Opcional | dias=7, 30 o 90 | 200; indicadores, series, historial y reputación propia |
| GET /recorridos/:id | Inscrito o guía asignado | ID por ruta | 200; revisión, estado, itinerario, presencia, chat y perfil propio |
| POST /recorridos/:id/reservas | Participante activo | {} | 201; la repetición conserva una misma reserva |
| DELETE /recorridos/:id/reservas | Inscrito | {} | 200; libera la plaza o conserva el historial al finalizar |
| POST /recorridos/:id/acciones | Participante con sesión activa en la sala | tipo, campos según operación y `lamport` opcional (reloj del cliente) | 201; ID, revisión confirmada, `lamport` y `nodo` que atendió |
| GET /recomendaciones | Participante | — | 200; `fuente` (`neo4j` o `mysql`) y hasta 5 recorridos con su `afinidad` |
| POST /recorridos/:id/calificaciones | Asistente del recorrido guiado finalizado | valor entero 1 a 5, comentario opcional | 201; una calificación por participante y recorrido |
| GET /admin/catalogos | Administrador | — | 200; catálogos y presencia |
| POST /admin/:entidad | Administrador | Datos del formulario | 201 con ID y revisión |
| PATCH /admin/:entidad/:id | Administrador | Campos editables del formulario | 200 con ID y revisión |
| DELETE /admin/:entidad/:id | Administrador | motivo | 200 con ID y revisión |

Los cuerpos administrativos usan los siguientes campos. Una edición usa la clave de la ruta y conserva los campos internos que no forman parte del formulario.

| Entidad | Campos |
|---|---|
| `participantes` | `nombre`, `correo`, `password` (obligatorio al crear), `pais`, `region`, `estadoCuenta`, `rol`, `idioma`. Para un guía se requieren `certificacion`, `idiomas`, `maxGrupo` y `especialidades`. |
| `avatares` | `usuario` (propietario existente), `alias`, `modelo3D`, `color`, `zona` (clave de zona inicial o null). El alta se hace con el participante. |
| `zonas` | `id` (opcional al crear), `nombre`, `descripcion`, `nivelAcceso`, `capacidad`, `x`, `y`, `escena` (URL opcional). |
| `regiones` | `id` al crear, `nombre`, `huso` IANA y, al crear, `servidor` con `id`, `host`, `capacidad` y `estado`. |
| `recorridos` | `nombre`, `tipo`, `guia` (ID o null), `idioma`, `fechaHora` en formato `AAAA-MM-DD HH:MM:SS` UTC, `duracionMin`, `cupo`, `zonas` (claves en orden). |
| `servidores` | `id` al crear, `host`, `region`, `capacidad`, `estado`, `respaldo` (ID o null). |

Los roles y permisos se presentan como un catálogo de lectura. La baja de participantes suspende la cuenta, la de avatares reemplaza el avatar dentro de la relación 1:1 y la de otros catálogos respeta las dependencias. Se registra el motivo de cada baja.

Las acciones `INICIAR` y `FINALIZAR` son del guía asignado o del visitante individual. `MOVER` recibe `zona` y exige que sea la siguiente parada válida. `HABILITAR` recibe `zona` y requiere un guía especializado en ella. `MODERAR` recibe `participante` y el booleano `silenciado`. `CHAT` recibe `mensaje` de hasta 300 caracteres. `GESTO` registra que la persona levantó la mano. Toda acción exige identidad y sesión de sala verificadas en el servidor.

## Socket.IO

| Evento | Origen → destino | Cuerpo | Condición |
|---|---|---|---|
| recorrido:entrar | Cliente → servidor | ID de recorrido y función de confirmación | El servidor valida cookie, cuenta activa y reserva o asignación de guía; responde con ok y mensaje si falla |
| recorrido:cambio | Servidor → sala autorizada | id, revision y, si viene de una acción, lamport y nodo | La revisión entera representa un commit. null indica un cambio de presencia. El cliente aplica max(L, lamport) + 1 |
| sesion:latencia | Cliente → servidor | Muestra previa en milisegundos y función de confirmación | Registra la muestra válida en la sesión de sala |
| disconnect | Socket.IO → servidor y cliente | Motivo del transporte | Se retira la conexión; la última pestaña de esa persona activa un periodo de reconexión de ocho segundos |

El socket identifica a la persona por la cookie y nunca utiliza un rol declarado por el navegador. La notificación contiene el ID y la revisión. El cliente solicita por HTTP la instantánea autorizada; el chat y el perfil se incluyen solo en esa respuesta. Al reconectar, repite la entrada a la sala y recupera el estado persistente. Varias pestañas de la misma cuenta producen una sola presencia visual por recorrido.

## Reloj de Lamport

Cada nodo lógico (`Servidor`) y cada navegador llevan un reloj de Lamport. Al mandar una acción el cliente suma uno y lo manda en `lamport`; el nodo aplica `max(local, lamport) + 1`, guarda `(lamport, nodo)` en la tabla `acciones` y, tras el commit, replica la acción a los demás nodos, que también ajustan su reloj. El chat se ordena por `(lamport, nodo)`. La revisión global sigue siendo la llave primaria.

## Alcance y decisiones

Los nodos lógicos permiten elegir región, respaldo y ocupación a partir de datos reales de conexión. La prueba usa un proceso de Express y Socket.IO con MySQL separado. El despliegue geográfico físico requeriría un adaptador entre procesos, transporte entre nodos y configuración de infraestructura. La revisión común permite ordenar las acciones dentro del despliegue actual. Las sesiones de Socket.IO son efímeras. La cookie de acceso se conserva mediante su huella en MySQL, así que un reinicio del proceso no invalida por sí mismo una cuenta activa. El historial guarda la referencia de conexión con la que se produjo cada acción.

El mapa conserva el visor esquemático. La ampliación opera sobre el SVG y la narración usa el texto de la zona y la voz local del navegador cuando está disponible. La entrega de diseño no incluía panoramas 360°, modelos 3D ni pistas de audio. El campo de escena conserva una referencia de catálogo, y las voces disponibles dependen del dispositivo. La latencia de la interfaz es una medida de ida y vuelta de Socket.IO; la ocupación por nodo se calcula con conexiones reales.

## Fuentes revisadas

- Socket.IO, [aplicación cliente-servidor de chat](https://socket.io/get-started/chat/).
- jQuery, [documentación de `jQuery.ajax()`](https://api.jquery.com/jQuery.ajax/).
- MySQL, [manual de instalación para macOS 8.4](https://dev.mysql.com/doc/refman/8.4/en/macos-installation.html).
- Ejemplos del enunciado en W3Schools, [jQuery](https://www.w3schools.com/jquery/) y [AJAX](https://www.w3schools.com/jquery/jquery_ajax_intro.asp).
