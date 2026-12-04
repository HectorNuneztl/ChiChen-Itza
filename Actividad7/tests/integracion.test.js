// Validación con MySQL y clientes Socket.IO independientes; usa datos identificados por ejecución.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { io } from 'socket.io-client';
import { cliente, codigo, demos, guardarVisita, levantar, registrar } from './fixture.js';

let app;
let admin;
let guia;
let visitante;
let investigador;
const marca = codigo();
const ruta = '/recorridos/int-' + marca;
const trayecto = '/recorridos/int-otro-' + marca;
const registrarCorreo = 'registro-' + marca + '@demo.invalid';
const password = process.env.DEMO_PASSWORD;
const zonaAdmin = 'ZN-T-' + marca;
const sockets = new Set();

before(async () => {
  assert.ok(password, 'Configura DEMO_PASSWORD con la contraseña usada en db:init.');
  app = await levantar();
  [admin, guia, visitante, investigador] = Array.from({ length: 4 }, () => cliente(app.url));
  for (const [c, correo] of [[admin, demos.admin], [guia, demos.guia], [visitante, demos.visitante], [investigador, demos.investigador]]) {
    assert.equal((await c.pedir('/sesion', 'POST', { correo, password })).estado, 200);
  }
});
after(async () => {
  for (const s of sockets) s.disconnect();
  await app?.cerrar();
});

async function socket(c) {
  const s = io(app.url, { transports: ['websocket'], extraHeaders: { Cookie: c.cookie }, reconnection: false });
  sockets.add(s);
  await Promise.race([
    once(s, 'connect', { signal: AbortSignal.timeout(4500) }),
    once(s, 'connect_error', { signal: AbortSignal.timeout(4500) }).then(([error]) => { throw error; })
  ]);
  return s;
}
const sala = (s, id = ruta.split('/').pop()) => s.timeout(3000).emitWithAck('recorrido:entrar', id);
const operacion = (c, tipo, extra = {}) => c.pedir(ruta + '/acciones', 'POST', { tipo, ...extra });
const ver = c => c.pedir(ruta);
const evento = s => once(s, 'recorrido:cambio', { signal: AbortSignal.timeout(5000) }).then(([dato]) => dato);

test('autenticación HTTP, permisos, sesión y origen de las mutaciones', async () => {
  const anonimo = cliente(app.url);
  assert.equal((await anonimo.pedir('/admin/catalogos')).estado, 401);
  assert.equal((await visitante.pedir('/admin/catalogos')).estado, 403);
  assert.equal((await admin.pedir('/admin/catalogos')).estado, 200);
  assert.equal((await anonimo.pedir('/sesion', 'POST', { correo: demos.guia, password: 'contraseña incorrecta' })).estado, 401);
  assert.equal((await visitante.pedir('/sesion', 'DELETE', {}, { Origin: 'https://otro.invalid' })).estado, 403);
  assert.equal((await visitante.pedir('/sesion')).datos.tipo, 'PARTICIPANTE');
});

test('alta pública atómica, rol seguro, correo único y secreto cifrado por derivación', async () => {
  const publico = cliente(app.url);
  assert.equal((await registrar(publico, registrarCorreo, password, { rol: 'investigador' })).estado, 422);
  assert.equal((await registrar(publico, registrarCorreo, password, { recorrido: 'no-existe' })).estado, 404);
  const alta = await registrar(publico, registrarCorreo, password);
  assert.equal(alta.estado, 201);
  const repetido = await registrar(cliente(app.url), registrarCorreo, password);
  assert.equal(repetido.estado, 409);
  const fila = await app.bd.repo.uno('SELECT secreto FROM usuarios WHERE id=?', [alta.datos.id]);
  assert.match(fila.secreto, /^[a-f0-9]{32}:[a-f0-9]{128}$/);
  assert.notEqual(fila.secreto, password);
  assert.equal((await publico.pedir('/sesion')).datos.id, alta.datos.id);
});

test('ABMC de zona y restricciones referenciales de MySQL', async () => {
  const z = { id: zonaAdmin, nombre: zonaAdmin, nivelAcceso: 'PUBLICA', capacidad: 12, x: 70, y: 85 };
  assert.equal((await admin.pedir('/admin/zonas', 'POST', { ...z, capacidad: 0 })).estado, 422);
  assert.equal((await admin.pedir('/admin/zonas', 'POST', z)).estado, 201);
  assert.equal((await admin.pedir('/admin/zonas/' + zonaAdmin, 'PATCH', { ...z, capacidad: 17 })).estado, 200);
  assert.equal((await app.bd.repo.uno('SELECT capacidad FROM zonas WHERE id=?', [zonaAdmin])).capacidad, 17);
  assert.equal((await admin.pedir('/admin/zonas/ZN-CAS', 'DELETE', { motivo: 'Verificar integridad' })).estado, 409);
  assert.equal((await admin.pedir('/admin/zonas/' + zonaAdmin, 'DELETE', { motivo: 'Fin de la prueba' })).estado, 200);
  assert.equal(await app.bd.repo.uno('SELECT id FROM zonas WHERE id=?', [zonaAdmin]), null);
});

test('alta, cambio, baja de región y nodos, y límite del último nodo', async () => {
  const id = 'region-' + marca;
  const nodo = 'nodo-' + marca;
  const region = { id, nombre: 'Región ' + marca, huso: 'Europe/Madrid', servidor: {
    id: nodo, host: nodo + '.invalid:3000', capacidad: 10, estado: 'ACTIVO'
  } };
  assert.equal((await admin.pedir('/admin/regiones', 'POST', { ...region, huso: 'Ninguno' })).estado, 422);
  assert.equal((await admin.pedir('/admin/regiones', 'POST', region)).estado, 201);
  assert.equal((await admin.pedir('/admin/servidores/' + nodo, 'DELETE', { motivo: 'Comprobar cardinalidad' })).estado, 409);
  // mover nodos entre regiones usa ZonaGeografica.quitarServidor/agregarServidor
  const segundo = { id: nodo + '-b', host: nodo + '-b.invalid:3000', region: id, capacidad: 10, estado: 'ACTIVO' };
  assert.equal((await admin.pedir('/admin/servidores', 'POST', segundo)).estado, 201);
  assert.equal((await admin.pedir('/admin/servidores/' + nodo, 'PATCH', { ...region.servidor, region: 'mx' })).estado, 200);
  assert.equal((await admin.pedir('/admin/servidores/' + segundo.id, 'PATCH', { ...segundo, region: 'mx' })).estado, 409);
  assert.equal((await admin.pedir('/admin/servidores/' + nodo, 'DELETE', { motivo: 'Fin de prueba' })).estado, 200);
  assert.equal((await admin.pedir('/admin/regiones/' + id, 'PATCH', { ...region, huso: 'America/Mexico_City' })).estado, 200);
  assert.equal((await admin.pedir('/admin/regiones/' + id, 'DELETE', { motivo: 'Fin de prueba' })).estado, 200);
  assert.equal(await app.bd.repo.uno('SELECT id FROM servidores WHERE id=?', [nodo]), null);
});

test('avatares: actualización autorizada, dueño inmutable y reposición 1:1', async () => {
  const { datos } = await admin.pedir('/admin/catalogos');
  const a = datos.avatares.find(a => a.alias === 'PruebaLocal' &&
    datos.participantes.some(p => p.id === a.usuario && p.correo === registrarCorreo));
  const editar = '/admin/avatares/' + a.id;
  assert.equal((await admin.pedir(editar, 'PATCH', { ...a, usuario: 'demo-visitante' })).estado, 409);
  assert.equal((await admin.pedir(editar, 'PATCH', { ...a, alias: 'Alias verificado' })).estado, 200);
  assert.equal((await app.bd.repo.uno('SELECT alias FROM avatares WHERE id=?', [a.id])).alias, 'Alias verificado');
  assert.equal((await admin.pedir(editar, 'DELETE', { motivo: 'Renovar avatar' })).estado, 200);
  const reemplazo = await app.bd.repo.uno('SELECT id FROM avatares WHERE usuario=?', [a.usuario]);
  assert.notEqual(reemplazo.id, a.id);
  const publico = cliente(app.url);
  assert.equal((await publico.pedir('/sesion', 'POST', { correo: registrarCorreo, password })).estado, 200);
  const base = { nombre: 'Guía de prueba', correo: 'guia-' + marca + '@demo.invalid', password,
    pais: 'México', region: 'mx', estadoCuenta: 'ACTIVA', idioma: 'Español',
    rol: 'guia', certificacion: 'DEMO-' + marca, maxGrupo: 6, idiomas: ['Español'], especialidades: ['ZN-CAS'] };
  assert.equal((await admin.pedir('/admin/participantes', 'POST', { ...base, especialidades: [] })).estado, 422);
  const alta = await admin.pedir('/admin/participantes', 'POST', base);
  assert.equal(alta.estado, 201);
  const cambio = await admin.pedir('/admin/participantes/' + alta.datos.id, 'PATCH', {
    ...base, password: '', especialidades: ['ZN-PEL', 'ZN-CAS']
  });
  assert.equal(cambio.estado, 200);
  assert.equal((await app.bd.repo.sql('SELECT zona FROM guia_zona WHERE guia=?', [alta.datos.id])).length, 2);
  // cambio de región del guía mediante Participante.cambiarZonaGeografica()
  assert.equal((await admin.pedir('/admin/participantes/' + alta.datos.id, 'PATCH', {
    ...base, password: '', region: 'eu', especialidades: ['ZN-PEL', 'ZN-CAS']
  })).estado, 200);
  assert.equal((await app.bd.repo.uno('SELECT region FROM participantes WHERE usuario=?', [alta.datos.id])).region, 'eu');
  assert.equal((await admin.pedir('/admin/participantes/' + a.usuario, 'DELETE', { motivo: 'Fin de prueba' })).estado, 200);
  assert.equal((await publico.pedir('/sesion')).datos, null);
});

test('la reserva concurrente se conserva una sola vez y aplica límites de cupo', async () => {
  assert.equal((await guardarVisita(admin, 'int-' + marca)).estado, 201);
  assert.equal((await guardarVisita(admin, 'int-otro-' + marca, { tipo: 'INDIVIDUAL', guia: null, cupo: 1 })).estado, 201);
  const reservas = await Promise.all(Array.from({ length: 2 }, () => visitante.pedir(ruta + '/reservas', 'POST', {})));
  assert.ok(reservas.every(r => r.estado === 201));
  const { cantidad } = await app.bd.repo.uno('SELECT COUNT(*) AS cantidad FROM inscripciones WHERE recorrido=?',
    [ruta.split('/').pop()]);
  assert.equal(cantidad, 1);
  assert.equal((await investigador.pedir(ruta + '/reservas', 'POST', {})).estado, 201);
  const cupo = await Promise.all([visitante, investigador].map(c => c.pedir(trayecto + '/reservas', 'POST', {})));
  assert.deepEqual(cupo.map(c => c.estado).sort(), [201, 409]);
});

test('dos clientes por sala, acción válida y aislamiento de un tercero', async () => {
  const sinReserva = cliente(app.url);
  const alta = await registrar(sinReserva, 'ajeno-' + marca + '@demo.invalid', password);
  assert.equal(alta.estado, 201);
  const sAjeno = await socket(sinReserva);
  assert.equal((await sala(sAjeno)).ok, false);
  assert.equal((await ver(sinReserva)).estado, 403);
  const sGuia = await socket(guia);
  const sVisita = await socket(visitante);
  const ajeno = await socket(investigador);
  const quienTieneIndividual = (await investigador.pedir(trayecto)).estado === 200 ? investigador : visitante;
  const otraSala = quienTieneIndividual === investigador ? ajeno : await socket(visitante);
  assert.equal((await sala(otraSala, trayecto.split('/').pop())).ok, true);
  assert.equal((await sala(sGuia)).ok, true);
  assert.equal((await sala(sVisita)).ok, true);
  let filtrado = false;
  otraSala.on('recorrido:cambio', dato => { if (dato.id === ruta.split('/').pop()) filtrado = true; });
  const antes = await ver(visitante);
  assert.equal((await operacion(visitante, 'INICIAR')).estado, 403);
  assert.equal((await ver(visitante)).datos.revision, antes.datos.revision);
  const [a, b, inicio] = await Promise.all([evento(sGuia), evento(sVisita), operacion(guia, 'INICIAR')]);
  assert.equal(inicio.estado, 201);
  assert.equal(a.revision, inicio.datos.revision);
  assert.equal(b.revision, inicio.datos.revision);
  const foto = (await ver(visitante)).datos;
  assert.equal(foto.perfil.usuario, 'demo-visitante');
  assert.equal(foto.recorrido.estado, 'EN_CURSO');
  assert.equal(foto.participantes.find(p => p.id === 'demo-guia').conexion, 'EN_LINEA');
  assert.equal(foto.participantes.find(p => p.id === 'demo-visitante').nodo, 'srv-eu-mad-02');
  assert.equal(filtrado, false);
  const perdida = evento(sGuia);
  sVisita.disconnect();
  await perdida;
  assert.equal((await ver(guia)).datos.participantes.find(p => p.id === 'demo-visitante').conexion, 'RECONECTANDO');
  assert.equal((await operacion(guia, 'MOVER', { zona: 'ZN-CAS' })).estado, 201);
  const nuevo = await socket(visitante);
  assert.equal((await sala(nuevo)).ok, true);
  assert.equal((await ver(visitante)).datos.perfil.zona, 'ZN-CAS');
  const { datos: cat } = await admin.pedir('/admin/catalogos');
  const nodoRegional = cat.servidores.find(n => n.id === 'srv-eu-mad-02');
  const nodoRuta = '/admin/servidores/' + nodoRegional.id;
  try {
    assert.equal((await admin.pedir(nodoRuta, 'PATCH', { ...nodoRegional, estado: 'MANTENIMIENTO' })).estado, 200);
    const respaldo = await socket(visitante);
    assert.equal((await sala(respaldo)).ok, true);
    assert.equal((await ver(visitante)).datos.participantes.find(p => p.id === 'demo-visitante').nodo, 'srv-mx-qro-01');
  } finally {
    assert.equal((await admin.pedir(nodoRuta, 'PATCH', nodoRegional)).estado, 200);
  }
  assert.equal((await operacion(guia, 'MOVER', { zona: 'ZN-CEN' })).estado, 409);
  assert.equal((await operacion(guia, 'HABILITAR', { zona: 'ZN-CEN' })).estado, 201);
  assert.equal((await operacion(guia, 'MOVER', { zona: 'ZN-CEN' })).estado, 201);
  assert.equal((await ver(visitante)).datos.perfil.zona, 'ZN-CAS');
  assert.equal((await ver(guia)).datos.perfil.zona, 'ZN-CEN');
  assert.equal((await operacion(guia, 'MODERAR', { participante: 'demo-visitante', silenciado: true })).estado, 201);
  assert.equal((await operacion(visitante, 'CHAT', { mensaje: 'Mensaje bloqueado' })).estado, 403);
  assert.equal((await operacion(guia, 'MODERAR', { participante: 'demo-visitante', silenciado: false })).estado, 201);
  // el cliente manda un reloj alto: el nodo debe responder con max(local, 1000) + 1 o más
  const conReloj = await operacion(visitante, 'CHAT', { mensaje: 'Mensaje persistente', lamport: 1000 });
  assert.equal(conReloj.estado, 201);
  assert.ok(conReloj.datos.lamport > 1000);
  assert.equal(conReloj.datos.nodo, 'srv-mx-qro-01');
  // la siguiente acción del guía ya va después aunque esté en otro nodo (por la réplica)
  const fin = await operacion(guia, 'FINALIZAR');
  assert.equal(fin.estado, 201);
  assert.ok(fin.datos.lamport > conReloj.datos.lamport);
  assert.equal((await operacion(guia, 'CHAT', { mensaje: 'x', lamport: -3 })).estado, 422);
  // en la tabla todas las acciones del recorrido quedan con marca (lamport, nodo)
  const marcas = await app.bd.repo.sql('SELECT lamport,nodo FROM acciones WHERE recorrido=? ORDER BY revision', [ruta.split('/').pop()]);
  assert.ok(marcas.every(m => Number(m.lamport) > 0 && m.nodo));
  assert.equal((await visitante.pedir(ruta + '/calificaciones', 'POST', { valor: 5 })).estado, 201);
  assert.equal((await visitante.pedir(ruta + '/calificaciones', 'POST', { valor: 5 })).estado, 409);
  console.log('Salas aisladas, dos identidades, revisión común, nodo de respaldo, moderación y recuperación comprobadas.');
});

test('otra instancia de Node obtiene recorrido, mensajes y calificación de MySQL', async () => {
  for (const s of sockets) s.disconnect();
  await app.cerrar();
  const cookie = visitante.cookie;
  app = await levantar();
  visitante = cliente(app.url);
  visitante.usar(cookie);
  const persistido = await ver(visitante);
  assert.equal(persistido.estado, 200);
  assert.equal(persistido.datos.recorrido.estado, 'FINALIZADO');
  assert.equal(persistido.datos.recorrido.indice, 2);
  assert.equal(persistido.datos.perfil.voto, 5);
  assert.ok(persistido.datos.mensajes.some(m => m.mensaje === 'Mensaje persistente'));
  console.log('MySQL restauró estado final, índice 2, chat y calificación en una nueva instancia HTTP.');
});

test('recomendaciones: Neo4j y MySQL regresan lo mismo', async () => {
  const sql = await app.grafo.recomendar('demo-visitante');
  if (app.grafo.activo) {
    // se fuerza la copia al grafo y se compara con la consulta SQL
    await app.grafo.sincronizar();
    const grafo = await app.grafo.recomendar('demo-visitante');
    assert.equal(grafo.fuente, 'neo4j');
    const { recomendacionSQL } = await import('../src/grafo.js');
    const filas = await app.bd.repo.sql(recomendacionSQL, ['demo-visitante', 'demo-visitante']);
    assert.deepEqual(grafo.recorridos.map(r => r.id).sort(), filas.map(r => r.id).sort());
  } else {
    assert.equal(sql.fuente, 'mysql');
  }
  const anonimo = cliente(app.url);
  assert.equal((await anonimo.pedir('/recomendaciones')).estado, 401);
  assert.equal((await visitante.pedir('/recomendaciones')).estado, 200);
});
