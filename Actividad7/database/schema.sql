-- Esquema relacional para MySQL 8.4. Todos los cambios de negocio comparten el reloj.
CREATE TABLE IF NOT EXISTS reloj (
  id INT PRIMARY KEY CHECK (id = 1),
  revision BIGINT UNSIGNED NOT NULL DEFAULT 0
);
INSERT IGNORE INTO reloj (id) VALUES (1);

CREATE TABLE IF NOT EXISTS regiones (
  id VARCHAR(48) PRIMARY KEY,
  nombre VARCHAR(100) NOT NULL UNIQUE,
  huso VARCHAR(80) NOT NULL
);
CREATE TABLE IF NOT EXISTS servidores (
  id VARCHAR(48) PRIMARY KEY,
  host VARCHAR(200) NOT NULL UNIQUE,
  region VARCHAR(48) NOT NULL,
  capacidad INT NOT NULL CHECK (capacidad > 0),
  estado ENUM('ACTIVO','MANTENIMIENTO','INACTIVO') NOT NULL,
  respaldo VARCHAR(48) NULL,
  FOREIGN KEY (region) REFERENCES regiones(id),
  FOREIGN KEY (respaldo) REFERENCES servidores(id),
  CHECK (respaldo IS NULL OR respaldo <> id)
);
CREATE TABLE IF NOT EXISTS zonas (
  id VARCHAR(48) PRIMARY KEY,
  nombre VARCHAR(100) NOT NULL UNIQUE,
  descripcion VARCHAR(500) NOT NULL DEFAULT '',
  nivelAcceso ENUM('PUBLICA','RESTRINGIDA','CERRADA') NOT NULL,
  capacidad INT NOT NULL CHECK (capacidad > 0),
  x INT NOT NULL CHECK (x BETWEEN 0 AND 520),
  y INT NOT NULL CHECK (y BETWEEN 0 AND 320),
  escena VARCHAR(400) NULL
);
CREATE TABLE IF NOT EXISTS roles (
  id VARCHAR(48) PRIMARY KEY,
  nombre VARCHAR(100) NOT NULL UNIQUE,
  nivelAccesoMax INT NOT NULL CHECK (nivelAccesoMax BETWEEN 0 AND 1)
);
CREATE TABLE IF NOT EXISTS permisos (
  id VARCHAR(48) PRIMARY KEY,
  descripcion VARCHAR(160) NOT NULL
);
CREATE TABLE IF NOT EXISTS rol_permiso (
  rol VARCHAR(48) NOT NULL,
  permiso VARCHAR(48) NOT NULL,
  PRIMARY KEY (rol, permiso),
  FOREIGN KEY (rol) REFERENCES roles(id),
  FOREIGN KEY (permiso) REFERENCES permisos(id)
);
CREATE TABLE IF NOT EXISTS usuarios (
  id VARCHAR(48) PRIMARY KEY,
  tipo ENUM('PARTICIPANTE','GUIA','ADMIN') NOT NULL,
  nombre VARCHAR(100) NOT NULL,
  correo VARCHAR(254) NOT NULL UNIQUE,
  secreto VARCHAR(200) NOT NULL,
  pais VARCHAR(80) NOT NULL,
  estadoCuenta ENUM('ACTIVA','SUSPENDIDA') NOT NULL
);
CREATE TABLE IF NOT EXISTS participantes (
  usuario VARCHAR(48) PRIMARY KEY,
  region VARCHAR(48) NOT NULL,
  idioma VARCHAR(80) NOT NULL,
  subtitulos BOOL NOT NULL DEFAULT TRUE,
  FOREIGN KEY (usuario) REFERENCES usuarios(id) ON DELETE CASCADE,
  FOREIGN KEY (region) REFERENCES regiones(id)
);
CREATE TABLE IF NOT EXISTS guias (
  usuario VARCHAR(48) PRIMARY KEY,
  certificacion VARCHAR(100) NOT NULL UNIQUE,
  idiomas JSON NOT NULL,
  maxGrupo INT NOT NULL CHECK (maxGrupo BETWEEN 1 AND 40),
  FOREIGN KEY (usuario) REFERENCES participantes(usuario) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS guia_zona (
  guia VARCHAR(48) NOT NULL,
  zona VARCHAR(48) NOT NULL,
  PRIMARY KEY (guia, zona),
  FOREIGN KEY (guia) REFERENCES guias(usuario) ON DELETE CASCADE,
  FOREIGN KEY (zona) REFERENCES zonas(id)
);
CREATE TABLE IF NOT EXISTS avatares (
  id VARCHAR(48) PRIMARY KEY,
  usuario VARCHAR(48) NOT NULL UNIQUE,
  alias VARCHAR(20) NOT NULL,
  modelo3D VARCHAR(80) NOT NULL,
  color VARCHAR(30) NOT NULL,
  rol VARCHAR(48) NOT NULL,
  zona VARCHAR(48) NULL,
  FOREIGN KEY (usuario) REFERENCES participantes(usuario) ON DELETE CASCADE,
  FOREIGN KEY (rol) REFERENCES roles(id),
  FOREIGN KEY (zona) REFERENCES zonas(id)
);
CREATE TABLE IF NOT EXISTS recorridos (
  id VARCHAR(48) PRIMARY KEY,
  nombre VARCHAR(100) NOT NULL,
  tipo ENUM('INDIVIDUAL','GRUPAL') NOT NULL,
  guia VARCHAR(48) NULL,
  idioma VARCHAR(80) NOT NULL,
  fechaHora DATETIME NOT NULL,
  duracionMin INT NOT NULL CHECK (duracionMin BETWEEN 15 AND 180),
  cupo INT NOT NULL CHECK (cupo BETWEEN 1 AND 40),
  estado ENUM('PROGRAMADO','EN_CURSO','FINALIZADO') NOT NULL,
  indice INT NOT NULL DEFAULT 0 CHECK (indice >= 0),
  inicio DATETIME NULL,
  fin DATETIME NULL,
  FOREIGN KEY (guia) REFERENCES guias(usuario),
  INDEX (estado, fechaHora),
  CHECK ((tipo = 'INDIVIDUAL' AND guia IS NULL AND cupo = 1) OR (tipo = 'GRUPAL' AND guia IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS itinerario (
  recorrido VARCHAR(48) NOT NULL,
  zona VARCHAR(48) NOT NULL,
  orden INT NOT NULL CHECK (orden >= 0),
  habilitada BOOL NOT NULL DEFAULT FALSE,
  PRIMARY KEY (recorrido, zona),
  UNIQUE (recorrido, orden),
  FOREIGN KEY (recorrido) REFERENCES recorridos(id) ON DELETE CASCADE,
  FOREIGN KEY (zona) REFERENCES zonas(id)
);
CREATE TABLE IF NOT EXISTS inscripciones (
  recorrido VARCHAR(48) NOT NULL,
  participante VARCHAR(48) NOT NULL,
  zona VARCHAR(48) NULL,
  silenciado BOOL NOT NULL DEFAULT FALSE,
  activo BOOL NOT NULL DEFAULT TRUE,
  PRIMARY KEY (recorrido, participante),
  FOREIGN KEY (recorrido) REFERENCES recorridos(id) ON DELETE CASCADE,
  FOREIGN KEY (participante) REFERENCES participantes(usuario),
  FOREIGN KEY (recorrido, zona) REFERENCES itinerario(recorrido, zona)
);
CREATE TABLE IF NOT EXISTS calificaciones (
  recorrido VARCHAR(48) NOT NULL,
  emisor VARCHAR(48) NOT NULL,
  guia VARCHAR(48) NOT NULL,
  valor INT NOT NULL CHECK (valor BETWEEN 1 AND 5),
  comentario VARCHAR(300) NOT NULL DEFAULT '',
  fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (recorrido, emisor),
  FOREIGN KEY (recorrido, emisor) REFERENCES inscripciones(recorrido, participante),
  FOREIGN KEY (guia) REFERENCES guias(usuario),
  CHECK (emisor <> guia)
);
CREATE TABLE IF NOT EXISTS accesos (
  id CHAR(64) PRIMARY KEY,
  usuario VARCHAR(48) NOT NULL,
  vence DATETIME NOT NULL,
  FOREIGN KEY (usuario) REFERENCES usuarios(id) ON DELETE CASCADE,
  INDEX (vence)
);
CREATE TABLE IF NOT EXISTS acciones (
  revision BIGINT UNSIGNED PRIMARY KEY,
  recorrido VARCHAR(48) NOT NULL,
  participante VARCHAR(48) NOT NULL,
  sesion CHAR(36) NOT NULL,
  alias VARCHAR(20) NOT NULL,
  tipo ENUM('INICIAR','MOVER','CHAT','GESTO','HABILITAR','MODERAR','FINALIZAR') NOT NULL,
  zona VARCHAR(48) NULL,
  mensaje VARCHAR(300) NULL,
  -- marca de Lamport del nodo que atendió la acción y el id de ese nodo
  lamport BIGINT UNSIGNED NOT NULL DEFAULT 0,
  nodo VARCHAR(48) NULL,
  fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (recorrido, participante) REFERENCES inscripciones(recorrido, participante) ON DELETE CASCADE,
  FOREIGN KEY (zona) REFERENCES zonas(id),
  INDEX (recorrido, revision),
  INDEX (nodo, lamport)
);
CREATE TABLE IF NOT EXISTS bajas (
  revision BIGINT UNSIGNED PRIMARY KEY,
  administrador VARCHAR(48) NOT NULL,
  entidad VARCHAR(40) NOT NULL,
  clave VARCHAR(48) NOT NULL,
  motivo VARCHAR(160) NOT NULL,
  fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (administrador) REFERENCES usuarios(id)
);
CREATE OR REPLACE VIEW inscritos_vivos AS SELECT * FROM inscripciones WHERE activo;
