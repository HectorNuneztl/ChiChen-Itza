// Pruebas del modelo UML, incluidas las asociaciones privadas y las transiciones.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Accion, Administrador, Avatar, Calificacion, GuiaTurista, Participante, Permiso, Recorrido, Rol,
  Servidor, Usuario, ZonaArqueologica, ZonaGeografica
} from '../src/modelos.js';

const chat = new Permiso('chat', 'Enviar mensajes');
const permisos = [chat, new Permiso('mover', 'Mover'), new Permiso('calificar', 'Calificar')];
const rolVisitante = new Rol('visitante', 0, permisos);
const rolGuia = new Rol('guia', 1, [...permisos, new Permiso('guiar', 'Guiar'), new Permiso('moderar', 'Moderar')]);
const zona = (id, nivelAcceso = 'PUBLICA', capacidad = 6) =>
  new ZonaArqueologica({ id, nombre: id, nivelAcceso, capacidad, x: 30, y: 40 });
const servidor = () => new Servidor({ id: 'mx1', host: 'localhost:3000', capacidad: 1, estado: 'ACTIVO' });
const region = (nodos = [servidor()]) => new ZonaGeografica('mx', 'America/Mexico_City', nodos);
const perfil = id => ({ id, nombre: 'Persona', correo: id + '@demo.invalid', pais: 'México',
  idioma: 'Español', estadoCuenta: 'ACTIVA' });
const avatar = (id, rol = rolVisitante) => new Avatar({ id, alias: id, modelo3D: 'Explorador', rol });
const persona = id => new Participante(perfil(id), avatar('av-' + id), region());
const guia = zonas => new GuiaTurista({ ...perfil('guia'), certificacion: 'DEMO-1', maxGrupo: 3, idiomas: ['Español'] },
  avatar('av-guia', rolGuia), region(), zonas);
const datosRecorrido = { id: 'r1', nombre: 'Visita', tipo: 'GRUPAL', fechaHora: '2026-11-25 10:00:00',
  duracionMin: 60, cupo: 2, estado: 'PROGRAMADO' };

test('Usuario es abstracta e implementa perfiles privados con correo normalizado', () => {
  assert.throws(() => new Usuario(perfil('abc')), /abstracta/);
  const administrador = new Administrador({ ...perfil('abc'), correo: 'ABC@DEMO.INVALID' });
  assert.ok(administrador instanceof Usuario);
  assert.equal(administrador.correo, 'abc@demo.invalid');
  assert.equal(administrador.gestionarCatalogo(() => 'ok'), 'ok');
  assert.equal(Object.hasOwn(administrador, 'correo'), false);
  assert.throws(() => { administrador.id = 'otro'; }, TypeError);
});

test('valida claves, nulos, correo y atributos del avatar', () => {
  assert.throws(() => new Administrador({ ...perfil('abc'), correo: 'abc' }), /Correo/);
  assert.throws(() => avatar('a b'), /Identificador/);
  assert.throws(() => avatar('a', null), /Rol/);
  assert.throws(() => avatar('a'.repeat(21)), /Alias/);
  assert.throws(() => zona('z', 'excavación'), /Acceso/);
});

test('cada participante controla un avatar con propietario único', () => {
  const a = avatar('uno');
  const p = new Participante(perfil('uno'), a, region());
  assert.strictEqual(p.avatar, a);
  assert.throws(() => new Participante(perfil('dos'), a, region()), /propietario/);
  assert.throws(() => new Participante(perfil('tres'), avatar('dos', rolGuia), region()), /rol/);
});

test('GuiaTurista hereda la región y protege su colección de especialidades', () => {
  const z = zona('z');
  const g = guia([z]);
  assert.ok(g instanceof Participante);
  assert.equal(g.zonaGeografica.region, 'mx');
  assert.deepEqual(g.especialidades, [z]);
  g.especialidades.pop();
  assert.equal(g.especialidades.length, 1);
  assert.throws(() => g.cambiarEspecialidades([z, z]), /duplicado/);
  assert.throws(() => g.cambiarEspecialidades([]), /Cardinalidad/);
  assert.throws(() => guia([]), /Cardinalidad/);
});

test('permisos, acceso y ocupación se verifican al mover un avatar', () => {
  const a = avatar('av-a');
  const b = avatar('av-b');
  const publica = zona('publica', 'PUBLICA', 1);
  assert.equal(a.rol.tienePermiso(chat), true);
  assert.equal(a.rol.tienePermiso('moderar'), false);
  assert.equal(publica.admitir(a), true);
  assert.equal(publica.ocupacion(), 1);
  assert.throws(() => b.moverA(publica), /capacidad/);
  assert.throws(() => a.moverA(zona('cenote', 'RESTRINGIDA')), /permiso/);
  assert.throws(() => avatar('av-g', rolGuia).moverA(zona('cerrada', 'CERRADA')), /cerrada/);
  a.moverA(zona('otra'));
  assert.equal(publica.ocupacion(), 0);
  assert.deepEqual(a.posicion, { x: 30, y: 40 });
});

test('la asociación privada con ZonaGeografica solo cambia mediante su método', () => {
  const europa = new ZonaGeografica('eu', 'Europe/Madrid',
    [new Servidor({ id: 'eu1', host: 'eu1.local', capacidad: 5, estado: 'ACTIVO' })]);
  const g = guia([zona('castillo')]);
  assert.equal(g.zonaGeografica.region, 'mx');
  g.cambiarZonaGeografica(europa);
  assert.equal(g.zonaGeografica, europa);
  assert.throws(() => g.cambiarZonaGeografica('eu'), /ZonaGeografica/);
  assert.throws(() => { g.zonaGeografica = europa; }, TypeError);
  assert.equal(Object.hasOwn(g, 'zonaGeografica'), false);
});

test('la región agrega y quita nodos sin quedarse vacía', () => {
  const mx = region();
  const otro = new Servidor({ id: 'mx2', host: 'mx2.local', capacidad: 5, estado: 'ACTIVO' });
  mx.agregarServidor(otro);
  assert.deepEqual(mx.servidores.map(s => s.nodo), ['mx1', 'mx2']);
  assert.throws(() => mx.agregarServidor(otro), /ya pertenece/);
  mx.servidores.pop();
  assert.equal(mx.servidores.length, 2);
  mx.quitarServidor('mx1');
  assert.throws(() => mx.quitarServidor('mx2'), /conservar un nodo/);
  assert.throws(() => mx.quitarServidor('xx'), /no pertenece/);
  assert.throws(() => mx.agregarServidor({ nodo: 'falso' }), /Servidor/);
});

test('el recorrido exige itinerario ordenado, guía y cupo compatible', () => {
  const z = zona('z');
  const g = guia([z]);
  assert.throws(() => new Recorrido(datosRecorrido, []), /Cardinalidad/);
  assert.throws(() => new Recorrido(datosRecorrido, [z, z], g), /duplicado/);
  assert.throws(() => new Recorrido(datosRecorrido, [z]), /requiere guía/);
  assert.throws(() => new Recorrido({ ...datosRecorrido, cupo: 4 }, [z], g), /cupo/);
  assert.throws(() => new Recorrido({ ...datosRecorrido, fechaHora: '2026-02-30 10:00:00' }, [z], g), /Fecha/);
  assert.throws(() => new Recorrido({ ...datosRecorrido, tipo: 'INDIVIDUAL' }, [z]), /Cupo/);
});

test('la inscripción es única y respeta el cupo y el estado', () => {
  const z = zona('z');
  const r = new Recorrido(datosRecorrido, [z], guia([z]));
  const a = persona('uno');
  assert.throws(() => r.iniciar(), /reservas/);
  assert.equal(a.unirseRecorrido(r), true);
  assert.equal(a.unirseRecorrido(r), false);
  const b = persona('dos');
  assert.equal(b.unirseRecorrido(r), true);
  assert.throws(() => persona('otro').unirseRecorrido(r), /disponibles/);
  b.abandonarRecorrido(r);
  r.iniciar();
  assert.equal(r.estado, 'EN_CURSO');
  assert.throws(() => persona('otro').unirseRecorrido(r), /disponibles/);
});

test('las transiciones avanzan en orden y preservan el historial', () => {
  const a = zona('a');
  const b = zona('b');
  const c = zona('c', 'RESTRINGIDA');
  const g = guia([c]);
  const r = new Recorrido(datosRecorrido, [a, b, c], g, [persona('asistente')]);
  g.iniciarRecorrido(r);
  assert.throws(() => g.moverGrupo(c), /siguiente/);
  g.moverGrupo(b);
  g.habilitarZona(c);
  g.moverGrupo(c);
  assert.equal(r.zonaActual().clave, 'c');
  assert.throws(() => g.habilitarZona(b), /especialidad/);
  r.finalizar();
  assert.throws(() => r.iniciar(), /programado/);
  assert.throws(() => r.miembros[0].abandonarRecorrido(r), /historial/);
});

test('calificaciones y chat cumplen escala, identidad y longitud', () => {
  const p = persona('uno');
  const g = guia([zona('z')]);
  assert.ok(p.calificar(g, 5) instanceof Calificacion);
  assert.throws(() => g.calificar(g, 4), /sí mismo/);
  assert.throws(() => p.calificar(g, 0), /Calificación/);
  assert.equal(p.enviarMensaje(' Hola '), 'Hola');
  assert.throws(() => p.enviarMensaje(' '), /Mensaje/);
});

test('los nodos componen sesiones, comprueban capacidad y deduplican acciones', () => {
  const s = servidor();
  const geografia = region([s]);
  const p = persona('uno');
  const sesion = p.iniciarSesion(s);
  assert.equal(geografia.servidorMasCercano(), null);
  assert.throws(() => persona('dos').iniciarSesion(s), /disponible/);
  sesion.heartbeat(27);
  assert.equal(sesion.latenciaMs, 27);
  const accion = new Accion('CHAT', 1, sesion, p.avatar);
  assert.equal(accion.aplicar(tipo => tipo), 'CHAT');
  assert.equal(s.replicarEstado(accion), true);
  assert.equal(s.replicarEstado(accion), false);
  sesion.registrar(accion);
  assert.throws(() => new Accion('CHAT', 2, sesion, avatar('otro')), /no pertenece/);
  p.cerrarSesion(s, sesion);
  assert.equal(sesion.reconectar(), false);
  assert.equal(geografia.servidorMasCercano(), s);
  assert.throws(() => region([]), /Cardinalidad/);
});

test('la réplica distingue acciones con el mismo reloj emitidas por nodos distintos', () => {
  const mx = new Servidor({ id: 'mx-1', host: 'mx1.local', capacidad: 5, estado: 'ACTIVO' });
  const eu = new Servidor({ id: 'eu-1', host: 'eu1.local', capacidad: 5, estado: 'ACTIVO' });
  const a = persona('uno');
  const b = persona('dos');
  const enMx = new Accion('CHAT', 7, a.iniciarSesion(mx), a.avatar);
  const enEu = new Accion('CHAT', 7, b.iniciarSesion(eu), b.avatar);
  assert.equal(mx.replicarEstado(enMx), true);
  assert.equal(mx.replicarEstado(enEu), true);
  assert.equal(mx.replicarEstado(enEu), false);
  assert.equal(eu.replicarEstado(enEu), true);
  eu.sincronizar(mx);
  assert.equal(eu.replicarEstado(enMx), false);
});
