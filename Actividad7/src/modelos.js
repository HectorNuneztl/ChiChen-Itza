// Modelo de dominio de la Actividad 7. Las asociaciones se conservan en campos privados.
import { randomUUID } from 'node:crypto';
import { RelojLamport } from './lamport.js';

// error con código HTTP
export class ErrorDominio extends Error {
  constructor(mensaje, estado = 422) {
    super(mensaje);
    this.estado = estado;
  }
}

// si no se cumple la condición lanza ErrorDominio
export function exigir(condicion, mensaje, estado) {
  if (!condicion) throw new ErrorDominio(mensaje, estado);
}

// texto obligatorio con largo máximo
export function texto(valor, nombre, maximo = 100) {
  exigir(typeof valor === 'string' && valor.trim().length > 0 && valor.trim().length <= maximo,
    `${nombre} debe tener entre 1 y ${maximo} caracteres.`);
  return valor.trim();
}

// entero dentro de un rango
export function entero(valor, nombre, minimo, maximo) {
  exigir(Number.isInteger(valor) && valor >= minimo && valor <= maximo,
    `${nombre} debe ser un entero entre ${minimo} y ${maximo}.`);
  return valor;
}

// valor que debe estar en una lista
export function opcion(valor, opciones, nombre) {
  exigir(opciones.includes(valor), `${nombre} no es válido.`);
  return valor;
}

// id seguro (letras, números, - y _)
export function clave(valor) {
  exigir(typeof valor === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(valor), 'Identificador inválido.');
  return valor;
}

// correo en minúsculas y con formato válido
function correoValido(valor) {
  const correo = texto(valor, 'Correo', 254).toLowerCase();
  exigir(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo), 'Correo inválido.');
  return correo;
}

// revisa que sea instancia de la clase esperada
function referencia(objeto, tipo) {
  exigir(objeto instanceof tipo, `Se requiere una instancia de ${tipo.name}.`);
  return objeto;
}

// colección sin repetidos y con cardinalidad mínima
function coleccion(elementos, tipo, obtenerClave, minimo = 0) {
  exigir(Array.isArray(elementos) && elementos.length >= minimo, 'Cardinalidad inválida.');
  const resultado = new Map();
  for (const elemento of elementos) {
    referencia(elemento, tipo);
    const id = obtenerClave(elemento);
    exigir(!resultado.has(id), 'La asociación contiene un elemento duplicado.');
    resultado.set(id, elemento);
  }
  return resultado;
}

// enumeraciones del UML
export const NivelAcceso = Object.freeze({ PUBLICA: 0, RESTRINGIDA: 1, CERRADA: 2 });
export const EstadoConexion = Object.freeze(['EN_LINEA', 'RECONECTANDO', 'DESCONECTADO']);
export const EstadoRecorrido = Object.freeze(['PROGRAMADO', 'EN_CURSO', 'FINALIZADO']);
export const EstadoCuenta = Object.freeze(['ACTIVA', 'SUSPENDIDA']);
export const EstadoServidor = Object.freeze(['ACTIVO', 'MANTENIMIENTO', 'INACTIVO']);
export const TipoAccion = Object.freeze(['INICIAR', 'MOVER', 'CHAT', 'GESTO', 'HABILITAR', 'MODERAR', 'FINALIZAR']);

// permiso que se le da a un rol
export class Permiso {
  #clave; #descripcion;
  constructor(id, descripcion) {
    this.#clave = clave(id);
    this.#descripcion = texto(descripcion, 'Descripción', 160);
  }
  get clave() { return this.#clave; }
  get descripcion() { return this.#descripcion; }
}

// rol con nivel de acceso máximo y permisos
export class Rol {
  #nombre; #nivelAccesoMax; #permisos;
  constructor(nombre, nivel, permisos) {
    this.#nombre = clave(nombre);
    this.#nivelAccesoMax = entero(nivel, 'Nivel máximo', 0, 1);
    this.#permisos = coleccion(permisos, Permiso, p => p.clave);
  }
  get nombre() { return this.#nombre; }
  get nivelAccesoMax() { return this.#nivelAccesoMax; }
  tienePermiso(permiso) {
    return this.#permisos.has(permiso instanceof Permiso ? permiso.clave : permiso);
  }
}

// zona del sitio con nivel de acceso y capacidad
export class ZonaArqueologica {
  #clave; #nombre; #nivelAcceso; #capacidad; #coordenadas; #avatares = new Set();
  constructor({ id, nombre, nivelAcceso, capacidad, x, y }) {
    this.#clave = clave(id);
    this.#nombre = texto(nombre, 'Nombre');
    this.#nivelAcceso = opcion(nivelAcceso, Object.keys(NivelAcceso), 'Acceso');
    this.#capacidad = entero(capacidad, 'Capacidad', 1, 100000);
    this.#coordenadas = Object.freeze({ x: entero(x, 'X', 0, 520), y: entero(y, 'Y', 0, 320) });
  }
  get clave() { return this.#clave; }
  get nombre() { return this.#nombre; }
  get nivelAcceso() { return this.#nivelAcceso; }
  get capacidad() { return this.#capacidad; }
  get coordenadas() { return this.#coordenadas; }
  admite(avatar) {
    return referencia(avatar, Avatar).puedeAcceder(this)
      && (this.#avatares.has(avatar.id) || this.ocupacion() < this.#capacidad);
  }
  admitir(avatar) { return referencia(avatar, Avatar).moverA(this); }
  registrar(avatar) {
    exigir(avatar.zona === this && this.admite(avatar), 'Asignación de ocupación inválida.');
    this.#avatares.add(avatar.id);
  }
  liberar(avatar) {
    exigir(avatar.zona !== this, 'El avatar aún ocupa la zona.');
    this.#avatares.delete(avatar.id);
  }
  ocupacion() { return this.#avatares.size; }
}

/** Representación de un participante con rol, estado y ubicación controlados. */
export class Avatar {
  #id; #alias; #modelo3D; #rol; #zona = null; #estado; #dueno = null;
  constructor({ id, alias, modelo3D, rol, zona = null, estado = 'DESCONECTADO' }) {
    this.#id = clave(id);
    this.#alias = texto(alias, 'Alias', 20);
    this.#modelo3D = texto(modelo3D, 'Modelo 3D', 80);
    this.#rol = referencia(rol, Rol);
    this.actualizarEstado(estado);
    if (zona !== null) this.moverA(zona);
  }
  get id() { return this.#id; }
  get alias() { return this.#alias; }
  get modelo3D() { return this.#modelo3D; }
  get rol() { return this.#rol; }
  get zona() { return this.#zona; }
  get posicion() { return this.#zona?.coordenadas ?? null; }
  get estado() { return this.#estado; }
  vincular(participante) {
    exigir(referencia(participante, Participante).avatar === this && this.#dueno === null,
      'El avatar debe tener un solo propietario.');
    this.#dueno = participante;
  }
  puedeAcceder(zona) {
    return NivelAcceso[referencia(zona, ZonaArqueologica).nivelAcceso] <= this.#rol.nivelAccesoMax;
  }
  moverA(zona) {
    exigir(referencia(zona, ZonaArqueologica).admite(this), 'Zona cerrada, sin permiso o sin capacidad.', 409);
    const anterior = this.#zona;
    this.#zona = zona;
    zona.registrar(this);
    if (anterior && anterior !== zona) anterior.liberar(this);
    return true;
  }
  actualizarEstado(estado) { this.#estado = opcion(estado, EstadoConexion, 'Conexión'); }
}

// región con uno o más servidores
export class ZonaGeografica {
  #region; #husoHorario; #servidores;
  constructor(region, huso, servidores) {
    this.#region = clave(region);
    try { new Intl.DateTimeFormat('es-MX', { timeZone: huso }).format(); }
    catch { throw new ErrorDominio('Huso horario IANA inválido.'); }
    this.#husoHorario = texto(huso, 'Huso horario', 80);
    this.#servidores = coleccion(servidores, Servidor, s => s.nodo, 1);
  }
  get region() { return this.#region; }
  get husoHorario() { return this.#husoHorario; }
  get servidores() { return [...this.#servidores.values()]; }
  // composición ZonaGeografica -> Servidor (1..*): se manipula solo con estos dos métodos
  agregarServidor(servidor) {
    referencia(servidor, Servidor);
    exigir(!this.#servidores.has(servidor.nodo), 'El nodo ya pertenece a la región.', 409);
    this.#servidores.set(servidor.nodo, servidor);
  }
  quitarServidor(nodo) {
    exigir(this.#servidores.has(nodo), 'El nodo no pertenece a la región.', 404);
    exigir(this.#servidores.size > 1, 'La región debe conservar un nodo.', 409);
    this.#servidores.delete(nodo);
  }
  servidorMasCercano() {
    return [...this.#servidores.values()].filter(s => s.disponible)
      .sort((a, b) => a.carga / a.capacidad - b.carga / b.capacidad)[0] ?? null;
  }
}

/** Cuenta abstracta compartida por participantes y administradores. */
export class Usuario {
  #id; #nombre; #correo; #pais; #estadoCuenta;
  constructor(datos) {
    exigir(new.target !== Usuario, 'Usuario es una clase abstracta.');
    this.#id = clave(datos.id);
    this.actualizarPerfil(datos);
  }
  get id() { return this.#id; }
  get nombre() { return this.#nombre; }
  get correo() { return this.#correo; }
  get pais() { return this.#pais; }
  get estadoCuenta() { return this.#estadoCuenta; }
  actualizarPerfil({ nombre, correo, pais, estadoCuenta }) {
    const perfil = {
      nombre: texto(nombre, 'Nombre'),
      correo: correoValido(correo),
      pais: texto(pais, 'País', 80),
      estadoCuenta: opcion(estadoCuenta, EstadoCuenta, 'Estado de cuenta')
    };
    this.#nombre = perfil.nombre;
    this.#correo = perfil.correo;
    this.#pais = perfil.pais;
    this.#estadoCuenta = perfil.estadoCuenta;
  }
  iniciarSesion(servidor) {
    exigir(this.#estadoCuenta === 'ACTIVA', 'Cuenta suspendida.', 403);
    return referencia(servidor, Servidor).conectar(this);
  }
  cerrarSesion(servidor, sesion) {
    exigir(referencia(sesion, Sesion).usuario === this, 'Sesión ajena.', 403);
    referencia(servidor, Servidor).desconectar(sesion);
  }
}

// participante con avatar y región
export class Participante extends Usuario {
  #reputacion; #idioma; #avatar; #zonaGeografica;
  constructor(datos, avatar, region) {
    super(datos);
    this.#idioma = texto(datos.idioma, 'Idioma', 80);
    exigir(Number.isFinite(datos.reputacion ?? 0) && (datos.reputacion ?? 0) >= 0
      && (datos.reputacion ?? 0) <= 5, 'Reputación inválida.');
    this.#reputacion = datos.reputacion ?? 0;
    this.#zonaGeografica = referencia(region, ZonaGeografica);
    this.#avatar = referencia(avatar, Avatar);
    exigir((avatar.rol.nombre === 'guia') === (new.target === GuiaTurista), 'El rol debe corresponder al tipo de cuenta.');
    avatar.vincular(this);
  }
  get avatar() { return this.#avatar; }
  get zonaGeografica() { return this.#zonaGeografica; }
  // asociación privada Participante (y GuiaTurista) -> ZonaGeografica: solo cambia por este método
  cambiarZonaGeografica(region) { this.#zonaGeografica = referencia(region, ZonaGeografica); }
  get idioma() { return this.#idioma; }
  get reputacion() { return this.#reputacion; }
  unirseRecorrido(recorrido) { return referencia(recorrido, Recorrido).inscribir(this); }
  abandonarRecorrido(recorrido) { return referencia(recorrido, Recorrido).retirar(this); }
  calificar(guia, valor, comentario = '') {
    exigir(this.#avatar.rol.tienePermiso('calificar'), 'El rol no puede calificar.', 403);
    return new Calificacion(this, guia, valor, comentario);
  }
  enviarMensaje(mensaje) {
    exigir(this.#avatar.rol.tienePermiso('chat'), 'El rol no puede usar el chat.', 403);
    return texto(mensaje, 'Mensaje', 300);
  }
}

/** Participante certificado que conserva una región y especialidades arqueológicas. */
export class GuiaTurista extends Participante {
  #certificacion; #idiomas; #maxGrupo; #especialidades; #recorrido = null;
  constructor(datos, avatar, region, zonas) {
    const certificacion = texto(datos.certificacion, 'Certificación');
    exigir(Array.isArray(datos.idiomas) && datos.idiomas.length > 0 && datos.idiomas.length <= 12,
      'Indica al menos un idioma del guía (máximo 12).');
    const idiomas = [...new Set(datos.idiomas.map(i => texto(i, 'Idioma', 80)))];
    const maxGrupo = entero(datos.maxGrupo, 'Tamaño máximo del grupo', 1, 40);
    const especialidades = coleccion(zonas, ZonaArqueologica, z => z.clave, 1);
    super(datos, avatar, region);
    this.#certificacion = certificacion;
    this.#idiomas = idiomas;
    this.#maxGrupo = maxGrupo;
    this.#especialidades = especialidades;
  }
  get certificacion() { return this.#certificacion; }
  get idiomas() { return [...this.#idiomas]; }
  get maxGrupo() { return this.#maxGrupo; }
  get especialidades() { return [...this.#especialidades.values()]; }
  cambiarEspecialidades(zonas) { this.#especialidades = coleccion(zonas, ZonaArqueologica, z => z.clave, 1); }
  conducir(recorrido) {
    exigir(referencia(recorrido, Recorrido).guia === this, 'El guía no dirige este recorrido.', 403);
    this.#recorrido = recorrido;
  }
  iniciarRecorrido(recorrido) { this.conducir(recorrido); this.#recorrido.iniciar(); }
  moverGrupo(zona) {
    exigir(this.#recorrido && this.avatar.rol.tienePermiso('guiar'), 'No puedes dirigir este grupo.', 403);
    this.#recorrido.mover(zona);
  }
  habilitarZona(zona) {
    exigir(this.#recorrido && this.avatar.rol.tienePermiso('guiar') && this.#especialidades.has(zona.clave),
      'Solo puedes habilitar una zona de tu especialidad.', 403);
    this.#recorrido.habilitar(zona);
  }
  moderarChat(participante) {
    exigir(this.#recorrido && this.avatar.rol.tienePermiso('moderar') && participante !== this,
      'No puedes moderar a este participante.', 403);
    exigir(this.#recorrido.estado === 'EN_CURSO' && this.#recorrido.contiene(participante), 'Participante ajeno al grupo.', 409);
  }
}

// administrador del sistema
export class Administrador extends Usuario {
  #nivel;
  constructor(datos) {
    super(datos);
    this.#nivel = entero(datos.nivel ?? 1, 'Nivel administrativo', 1, 5);
  }
  get nivel() { return this.#nivel; }
  gestionarCatalogo(operacion) {
    exigir(this.estadoCuenta === 'ACTIVA', 'Cuenta suspendida.', 403);
    return operacion();
  }
  registrarServidor(servidor) { return this.gestionarCatalogo(() => referencia(servidor, Servidor)); }
}

/** Agregado que gobierna las reservas, el itinerario y las transiciones. */
export class Recorrido {
  #id; #nombre; #tipo; #fechaHora; #duracionMin; #cupo; #estado; #itinerario; #guia; #indice;
  #miembros;
  constructor(datos, zonas, guia = null, miembros = []) {
    this.#id = clave(datos.id);
    this.#nombre = texto(datos.nombre, 'Nombre');
    this.#tipo = opcion(datos.tipo, ['INDIVIDUAL', 'GRUPAL'], 'Tipo');
    exigir(typeof datos.fechaHora === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(datos.fechaHora),
      'Fecha y hora inválidas.');
    const fecha = new Date(datos.fechaHora.replace(' ', 'T') + 'Z');
    exigir(Number.isFinite(fecha.getTime()) && fecha.toISOString().slice(0, 19).replace('T', ' ') === datos.fechaHora,
      'Fecha y hora inválidas.');
    this.#fechaHora = datos.fechaHora;
    this.#duracionMin = entero(datos.duracionMin, 'Duración', 15, 180);
    this.#cupo = entero(datos.cupo, 'Cupo', 1, this.#tipo === 'INDIVIDUAL' ? 1 : 40);
    this.#estado = opcion(datos.estado, EstadoRecorrido, 'Estado');
    this.#itinerario = coleccion(zonas, ZonaArqueologica, z => z.clave, 1);
    this.#miembros = coleccion(miembros, Participante, p => p.id);
    this.#guia = guia;
    if (guia !== null) {
      referencia(guia, GuiaTurista);
      exigir(this.#tipo === 'GRUPAL' && this.#cupo <= guia.maxGrupo, 'Tipo o cupo incompatible con el guía.');
    }
    exigir(this.#tipo !== 'GRUPAL' || guia !== null, 'El recorrido grupal requiere guía.');
    exigir(this.#miembros.size <= this.#cupo, 'El cupo es menor que las inscripciones.', 409);
    this.#indice = entero(datos.indice ?? 0, 'Posición', 0, zonas.length - 1);
  }
  get id() { return this.#id; }
  get guia() { return this.#guia; }
  get estado() { return this.#estado; }
  get tipo() { return this.#tipo; }
  get indice() { return this.#indice; }
  get itinerario() { return [...this.#itinerario.values()]; }
  get miembros() { return [...this.#miembros.values()]; }
  contiene(participante) { return this.#miembros.has(participante.id); }
  inscribir(participante) {
    referencia(participante, Participante);
    exigir(participante.estadoCuenta === 'ACTIVA', 'Cuenta suspendida.', 403);
    if (this.contiene(participante)) return false;
    exigir(this.#estado === 'PROGRAMADO' && this.#miembros.size < this.#cupo, 'Recorrido sin reservas disponibles.', 409);
    exigir(this.itinerario.some(z => participante.avatar.puedeAcceder(z)), 'Tu rol no puede visitar este itinerario.', 403);
    this.#miembros.set(participante.id, participante);
    return true;
  }
  retirar(participante) {
    exigir(this.#estado !== 'FINALIZADO', 'El historial de un recorrido finalizado se conserva.', 409);
    return this.#miembros.delete(referencia(participante, Participante).id);
  }
  iniciar() {
    exigir(this.#estado === 'PROGRAMADO' && this.#miembros.size > 0, 'El recorrido debe estar programado y tener reservas.', 409);
    exigir(this.zonaActual().nivelAcceso !== 'CERRADA', 'La primera zona está cerrada.', 409);
    this.#estado = 'EN_CURSO';
  }
  finalizar() {
    exigir(this.#estado === 'EN_CURSO', 'El recorrido debe estar en curso.', 409);
    this.#estado = 'FINALIZADO';
  }
  zonaActual() { return this.itinerario[this.#indice]; }
  mover(zona) {
    const indice = this.itinerario.findIndex(z => z.clave === referencia(zona, ZonaArqueologica).clave);
    exigir(this.#estado === 'EN_CURSO' && indice === this.#indice + 1 && zona.nivelAcceso !== 'CERRADA',
      'Elige la siguiente zona abierta del itinerario.', 409);
    this.#indice = indice;
  }
  habilitar(zona) {
    exigir(this.#estado === 'EN_CURSO' && this.#itinerario.has(referencia(zona, ZonaArqueologica).clave)
      && zona.nivelAcceso === 'RESTRINGIDA', 'Solo se habilitan zonas restringidas del itinerario en curso.', 409);
  }
}

// calificación de un participante a un guía
export class Calificacion {
  #emisor; #guia; #valor; #comentario; #fecha;
  constructor(emisor, guia, valor, comentario) {
    this.#emisor = referencia(emisor, Participante);
    this.#guia = referencia(guia, GuiaTurista);
    exigir(emisor.id !== guia.id, 'El guía no puede calificarse a sí mismo.');
    this.#valor = entero(valor, 'Calificación', 1, 5);
    this.#comentario = comentario === '' ? '' : texto(comentario, 'Comentario', 300);
    this.#fecha = new Date().toISOString();
  }
  get valor() { return this.#valor; }
  get comentario() { return this.#comentario; }
  get fecha() { return this.#fecha; }
}

// nodo lógico: sesiones, acciones replicadas y su reloj de Lamport
export class Servidor {
  #nodo; #host; #capacidad; #estado; #sesiones = new Map(); #acciones = new Map(); #reloj;
  constructor({ id, host, capacidad, estado, lamport = 0 }) {
    this.#nodo = clave(id);
    this.#host = texto(host, 'Host', 200);
    this.#capacidad = entero(capacidad, 'Capacidad', 1, 100000);
    this.#estado = opcion(estado, EstadoServidor, 'Estado del servidor');
    // cada nodo tiene su propio reloj de Lamport
    this.#reloj = new RelojLamport(Number(lamport));
  }
  get nodo() { return this.#nodo; }
  get lamport() { return this.#reloj.valor; }
  // evento que llega de un cliente: aplica la regla de recepción
  marcar(remoto = 0) { return this.#reloj.recibir(remoto); }
  get host() { return this.#host; }
  get capacidad() { return this.#capacidad; }
  get carga() { return this.#sesiones.size; }
  get disponible() { return this.#estado === 'ACTIVO' && this.carga < this.#capacidad; }
  conectar(usuario) {
    referencia(usuario, Usuario);
    exigir(usuario.estadoCuenta === 'ACTIVA', 'Cuenta suspendida.', 403);
    exigir(this.disponible, 'No hay un nodo disponible.', 503);
    const sesion = new Sesion(usuario, this);
    this.#sesiones.set(sesion.id, sesion);
    return sesion;
  }
  desconectar(sesion) {
    exigir(sesion.servidor === this, 'La sesión pertenece a otro nodo.');
    this.#sesiones.delete(sesion.id);
    sesion.cerrar();
  }
  // la llave es (reloj, nodo) porque dos nodos pueden sacar el mismo número
  replicarEstado(accion) {
    referencia(accion, Accion);
    const llave = accion.relojLamport + ':' + accion.sesion.servidor.nodo;
    if (this.#acciones.has(llave)) return false;
    this.#acciones.set(llave, accion);
    // solo se guardan las últimas 500 para no llenar la memoria
    if (this.#acciones.size > 500) this.#acciones.delete(this.#acciones.keys().next().value);
    // si viene de otro nodo es un mensaje recibido, así que se ajusta el reloj
    if (accion.sesion.servidor !== this) this.#reloj.recibir(accion.relojLamport);
    return true;
  }
  // acciones replicadas en orden total (lamport, nodo)
  historial() {
    return [...this.#acciones.values()]
      .map(a => ({ accion: a, lamport: a.relojLamport, nodo: a.sesion.servidor.nodo }))
      .sort(RelojLamport.comparar).map(x => x.accion);
  }
  sincronizar(otro) {
    referencia(otro, Servidor);
    for (const accion of otro.#acciones.values()) this.replicarEstado(accion);
  }
}

/** Sesión de transporte compuesta por un nodo y asociada a una cuenta verificada. */
export class Sesion {
  #id = randomUUID(); #usuario; #servidor; #inicio = Date.now(); #latenciaMs = 0;
  #ultimoHeartbeat = this.#inicio; #activa = true; #acciones = new Map();
  constructor(usuario, servidor) {
    this.#usuario = referencia(usuario, Usuario);
    this.#servidor = referencia(servidor, Servidor);
  }
  get id() { return this.#id; }
  get usuario() { return this.#usuario; }
  get servidor() { return this.#servidor; }
  get latenciaMs() { return this.#latenciaMs; }
  heartbeat(latencia = 0) {
    exigir(this.#activa, 'La sesión ya cerró.', 409);
    this.#latenciaMs = entero(latencia, 'Latencia', 0, 60000);
    this.#ultimoHeartbeat = Date.now();
  }
  // ¿la sesión sigue vigente? El visor manda heartbeat cada 4 s; si en 60 s no llega ninguno, la sesión ya no acepta
  // acciones. (Los 8 s de gracia para aparecer como "reconectando" los maneja la presencia de Socket.IO.)
  reconectar() { return this.#activa && Date.now() - this.#ultimoHeartbeat <= 60000; }
  cerrar() { this.#activa = false; this.#acciones.clear(); }
  registrar(accion) {
    exigir(this.#activa && referencia(accion, Accion).sesion === this, 'Acción ajena a la sesión.');
    this.#acciones.set(accion.relojLamport, accion);
  }
}

// acción del visor con marca de tiempo y reloj de Lamport
export class Accion {
  #tipo; #timestamp; #relojLamport; #sesion; #avatar;
  constructor(tipo, reloj, sesion, avatar) {
    this.#tipo = opcion(tipo, TipoAccion, 'Acción');
    this.#timestamp = new Date().toISOString();
    this.#relojLamport = entero(reloj, 'Reloj lógico', 1, Number.MAX_SAFE_INTEGER);
    this.#sesion = referencia(sesion, Sesion);
    this.#avatar = referencia(avatar, Avatar);
    exigir(sesion.usuario.avatar === avatar, 'El avatar no pertenece a la sesión.');
  }
  get tipo() { return this.#tipo; }
  get timestamp() { return this.#timestamp; }
  get relojLamport() { return this.#relojLamport; }
  get sesion() { return this.#sesion; }
  aplicar(operacion) { return operacion(this.#tipo, this.#avatar); }
}
