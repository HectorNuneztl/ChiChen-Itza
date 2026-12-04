# Auditoría de la Actividad 6

Se tomó como entrega definitiva el commit `09a8d7e` (Reporte), posterior a `7ca6f3e` (Actualizacion UML). El diagrama rector es `docs/report/figuras/uml.png`, incorporado en el informe original. El mapa de navegación y las ocho capturas restantes documentan la interfaz. La entrega original queda en `Actividad6/`.

Se revisaron el repositorio, el LaTeX y el marcado de las nueve páginas. La entrega contiene un CSS compartido, SVG integrados en HTML y PNG para el informe. Carece de scripts, dependencias, persistencia y servidor. Los formularios, diálogos por anclas, métricas y la vista en vivo muestran muestras estáticas.

El UML fija `Usuario → Participante/Administrador` y `Participante → GuiaTurista`; asociación 1:1 con Avatar; Rol–Permiso N:M; Guía–ZonaArqueologica N:M con al menos una zona por guía; Participante–ZonaGeografica N:1; ZonaGeografica–Servidor 1:N; composición de Sesiones por Servidor y de Acciones por Sesión; Recorrido con itinerario ordenado, guía opcional y miembros; Calificación con un emisor y un guía. Sus atributos son privados y operaciones públicas.

La ZonaGeografica pedida como ejemplo por el enunciado es la región heredada de Participante. La especialización del guía se aplica a ZonaArqueologica, conforme a la versión definitiva. La zona arqueológica es un elemento reutilizable entre itinerarios (distinción entre catálogo y una posición en el itinerario). Un recorrido programado admite cero reservas y requiere al menos una al iniciar. La aplicación coordina varios clientes desde una autoridad de escritura, con asignación a nodos lógicos regionales.

La implementación conserva el modelo de clases, pero se aparta de dos decisiones distribuidas del diseño: los servidores regionales físicos (se usan nodos lógicos en un solo proceso) y el aviso de CPU. El reloj de Lamport por nodo, que la primera entrega sustituyó por una revisión global, se agregó en la segunda entrega. La Tabla «Diferencias entre el diseño y la implementación» del reporte (sección 8.2) detalla cada cambio y su justificación, y la sección 9 documenta la segunda entrega.
