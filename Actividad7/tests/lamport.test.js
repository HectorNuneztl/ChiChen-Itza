// Pruebas del reloj de Lamport y de la réplica entre nodos lógicos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RelojLamport } from '../src/lamport.js';
import { Accion, Avatar, Participante, Permiso, Rol, Servidor, ZonaGeografica } from '../src/modelos.js';

// helpers para armar participantes de prueba
const rol = new Rol('visitante', 0, [new Permiso('chat', 'Chat')]);
const nodo = (id, lamport = 0) => new Servidor({ id, host: id + '.local', capacidad: 10, estado: 'ACTIVO', lamport });
const persona = id => new Participante({ id, nombre: id, correo: id + '@demo.invalid', pais: 'México', idioma: 'Español',
  estadoCuenta: 'ACTIVA' }, new Avatar({ id: 'av-' + id, alias: id, modelo3D: 'x', rol }),
new ZonaGeografica('mx', 'America/Mexico_City', [nodo('aux')]));

test('tick suma uno y recibir aplica max(local, remoto) + 1', () => {
  const r = new RelojLamport();
  assert.equal(r.tick(), 1);
  assert.equal(r.tick(), 2);
  // mensaje con marca mayor: salta a 10 + 1
  assert.equal(r.recibir(10), 11);
  // mensaje con marca menor: solo suma uno
  assert.equal(r.recibir(3), 12);
  assert.throws(() => r.recibir(-1), RangeError);
  assert.throws(() => new RelojLamport(1.5), RangeError);
});

test('si a -> b entonces L(a) < L(b) aunque los relojes empiecen distinto', () => {
  const p1 = new RelojLamport(0);
  const p2 = new RelojLamport(50);
  const p3 = new RelojLamport(5);
  // p1 manda a p3, p3 manda a p2
  const envio1 = p1.tick();
  const recibe3 = p3.recibir(envio1);
  const envio3 = p3.tick();
  const recibe2 = p2.recibir(envio3);
  assert.ok(envio1 < recibe3 && recibe3 < envio3 && envio3 < recibe2);
});

test('el orden total desempata por nodo cuando el reloj es igual', () => {
  const eventos = [{ lamport: 4, nodo: 'eu-1' }, { lamport: 2, nodo: 'mx-1' }, { lamport: 4, nodo: 'ap-1' }];
  assert.deepEqual(eventos.sort(RelojLamport.comparar).map(e => e.nodo), ['mx-1', 'ap-1', 'eu-1']);
});

test('cada nodo ajusta su reloj al recibir una réplica de otro nodo', () => {
  const mx = nodo('mx-1');
  const eu = nodo('eu-1', 20);
  const ana = persona('ana');
  const ben = persona('ben');
  // ana manda un mensaje al nodo mx con su reloj en 3
  const a = new Accion('CHAT', mx.marcar(3), ana.iniciarSesion(mx), ana.avatar);
  assert.equal(a.relojLamport, 4);
  // ben está en eu, que ya iba en 20
  const b = new Accion('CHAT', eu.marcar(0), ben.iniciarSesion(eu), ben.avatar);
  assert.equal(b.relojLamport, 21);
  // réplica cruzada
  mx.replicarEstado(a);
  mx.replicarEstado(b);
  eu.replicarEstado(b);
  eu.replicarEstado(a);
  // mx recibió 21 así que pasa a 22; eu recibió 4 y como va en 21 pasa a 22
  assert.equal(mx.lamport, 22);
  assert.equal(eu.lamport, 22);
  // los dos nodos ven el mismo historial en el mismo orden
  assert.deepEqual(mx.historial(), eu.historial());
  assert.deepEqual(mx.historial().map(x => x.relojLamport), [4, 21]);
});
