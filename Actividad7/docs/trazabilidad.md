# Matriz de trazabilidad y aceptación

| Requisito | Elemento UML | Interfaz | Implementación | Evidencia | Estado |
|---|---|---|---|---|---|
| Conservar la Actividad 6 y su diseño | UML definitivo de la Figura 1 | Nueve páginas originales y CSS | Carpeta independiente; estilos y capturas originales conservados | `git diff --exit-code -- Actividad6`; auditoría | Verificado |
| Arquitectura de al menos dos tercios | Servidor, Sesion, Accion | Navegación y visor | Presentación, servicio de negocio y persistencia separados | Diagrama de arquitectura y pruebas reales | Verificado |
| Gestión de usuarios, roles y estado | Usuario, Participante, Administrador, GuiaTurista, Rol y Permiso | Unirse, inicio de sesión, Participantes | Registro transaccional, cookies opacas, alta y cambio administrativos, suspensión y autorización | Pruebas de dominio, alta pública, permisos y navegador | Verificado |
| Gestión de avatares y cardinalidad | Avatar 1:1 Participante | Avatares, registro y visor | Alta con el participante, edición protegida, reemplazo en baja, dueño único y roles | Integración de avatares y pruebas unitarias de dueño y rol | Verificado |
| Zonas y asociaciones privadas | ZonaArqueologica, ZonaGeografica, GuiaTurista | Zonas, Regiones, visor | Regiones con nodos (`agregarServidor`/`quitarServidor`), región del participante y del guía (`cambiarZonaGeografica`), especialidades del guía (`cambiarEspecialidades`), acceso y capacidad; catálogos ABMC | Pruebas de dominio, integridad referencial y Chromium | Verificado |
| Gestión de recorridos y cambios | Recorrido, Calificacion | Catálogo, visor y estadísticas | Reserva, itinerario ordenado, avance, chat, moderación, cierre y calificación | Integración multicliente y Chromium | Verificado |
| Conexiones, reconexión y recuperación | Servidor, Sesion, Accion, EstadoConexion | Presencia, visor y carga por nodo | Socket.IO por sala, cookie validada, selección de nodo lógico e instantánea autorizada | Prueba de desconexión, recuperación, terceros aislados y reinicio HTTP | Verificado |
| Visibilidad, nulabilidad e integridad | Clases y asociaciones del UML | Formularios y API | Campos privados, herencia, validación y restricciones SQL | Suite unitaria e integración con MySQL | Verificado |
| AJAX con jQuery | Operaciones de catálogo y recorrido | Catálogo, administración, visor y métricas | `$.ajax()` para consultas y escrituras; Socket.IO notifica revisiones | XHR observado y misma página tras altas, cambios y avance | Verificado |
| MySQL y permanencia | Entidades persistentes y asociaciones | Datos y estados recuperados | InnoDB, llaves y restricciones, repositorios parametrizados | Integración y `evidence/reinicio-mysql.txt` | Verificado |
| Extensión del informe, diagramas, anexos y reproducción | UML definitivo | Reporte, fuentes y README | Capítulo de implementación con diagramas y pruebas | PDF, fuentes LaTeX y ZIP | Verificado |
| Topología física multinodo descrita en la Actividad 6 | Autoasociación de Servidor | Nodos y estado del visor | Un servicio con nodos lógicos regionales | Sesiones reales en México y Europa; relojes de Lamport por nodo y réplica por (reloj, nodo) entre nodos lógicos; diferencias justificadas en la sección 8.2 del reporte | Alcance documentado |
| Panoramas, escenas 3D y audio del prototipo | Avatar y ZonaArqueologica | Mapa, ampliación y narración | SVG esquemático interactivo y síntesis de voz local; las fuentes de la Actividad 6 solo aportaron el mapa y capturas | Visor Chromium y descripción del alcance | Alcance documentado |

Los resultados por suite y el procedimiento de arranque se encuentran en `docs/evidence/` y `README.md`.
