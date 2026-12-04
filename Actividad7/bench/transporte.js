// Compara transportes para mandar un mensaje y recibir respuesta (ida y vuelta):
// TCP crudo (net), WebSocket con `ws`, Socket.IO (websocket y polling) y HTTP con fetch.
import net from 'node:net';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocketServer, WebSocket } from 'ws';
import { Server } from 'socket.io';
import { io as clienteIO } from 'socket.io-client';
import { guardar, ms, resumen } from './util.js';

const N = 2000;
// mensaje parecido al aviso real de recorrido:cambio
const mensaje = JSON.stringify({ id: 'gran-plaza', revision: 1234, lamport: 87, nodo: 'srv-mx-qro-01' });

// mide N idas y vueltas con la función `enviar` que regresa una promesa
async function medir(enviar) {
  for (let i = 0; i < 100; i++) await enviar();
  const tiempos = [];
  for (let i = 0; i < N; i++) {
    const t = process.hrtime.bigint();
    await enviar();
    tiempos.push(ms(t));
  }
  return resumen(tiempos);
}

// bytes que pasaron por el socket TCP del servidor por cada mensaje
const bytesPorMensaje = (socket, antes) => +((socket.bytesRead + socket.bytesWritten - antes) / N).toFixed(1);

// 1. TCP crudo: hay que inventar el "protocolo" (aquí: una línea por mensaje)
async function tcp() {
  let lado;
  const servidor = net.createServer(s => {
    lado = s;
    let buffer = '';
    s.on('data', d => {
      buffer += d;
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) { const linea = buffer.slice(0, i); buffer = buffer.slice(i + 1); s.write(linea + '\n'); }
    });
  }).listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  const t = process.hrtime.bigint();
  const c = net.connect(servidor.address().port, '127.0.0.1');
  await once(c, 'connect');
  const conexion = ms(t);
  c.setNoDelay(true);
  let resolver;
  c.on('data', () => resolver());
  // espera a que el servidor también registre la conexión
  while (!lado) await new Promise(r => setTimeout(r, 5));
  const antes = lado.bytesRead + lado.bytesWritten;
  const rtt = await medir(() => new Promise(r => { resolver = r; c.write(mensaje + '\n'); }));
  const bytes = bytesPorMensaje(lado, antes);
  c.destroy(); servidor.close();
  return { transporte: 'TCP crudo (net)', conexionMs: +conexion.toFixed(2), rtt, bytes };
}

// 2. WebSocket "a mano" con la librería ws (RFC 6455)
async function websocket() {
  const http = createServer().listen(0, '127.0.0.1');
  await once(http, 'listening');
  const wss = new WebSocketServer({ server: http });
  let lado;
  wss.on('connection', (s, req) => { lado = req.socket; s.on('message', d => s.send(d.toString())); });
  const t = process.hrtime.bigint();
  const c = new WebSocket('ws://127.0.0.1:' + http.address().port);
  await once(c, 'open');
  const conexion = ms(t);
  let resolver;
  c.on('message', () => resolver());
  while (!lado) await new Promise(r => setTimeout(r, 5));
  const antes = lado.bytesRead + lado.bytesWritten;
  const rtt = await medir(() => new Promise(r => { resolver = r; c.send(mensaje); }));
  const bytes = bytesPorMensaje(lado, antes);
  c.close(); wss.close(); http.close();
  return { transporte: 'WebSocket (ws)', conexionMs: +conexion.toFixed(2), rtt, bytes };
}

// 3. Socket.IO con el transporte que se le diga
async function socketio(transportes, nombre) {
  const http = createServer().listen(0, '127.0.0.1');
  await once(http, 'listening');
  const io = new Server(http);
  // con ack, igual que recorrido:entrar en el proyecto
  io.on('connection', s => s.on('eco', (dato, ack) => ack(dato)));
  const t = process.hrtime.bigint();
  const c = clienteIO('http://127.0.0.1:' + http.address().port, { transports: transportes, upgrade: false });
  await once(c, 'connect');
  const conexion = ms(t);
  // contamos bytes sumando todos los sockets TCP que abrió (polling abre varios)
  const sockets = new Set();
  http.on('connection', s => sockets.add(s));
  const rtt = await medir(() => c.emitWithAck('eco', mensaje));
  const total = [...sockets].reduce((a, s) => a + s.bytesRead + s.bytesWritten, 0);
  c.close(); io.close();
  return { transporte: nombre, conexionMs: +conexion.toFixed(2), rtt, bytes: transportes[0] === 'polling' ? +(total / N).toFixed(1) : null };
}

// 4. HTTP normal: un POST por mensaje (como haría AJAX)
async function http() {
  const servidor = createServer((req, res) => {
    let cuerpo = '';
    req.on('data', d => { cuerpo += d; });
    req.on('end', () => { res.setHeader('Content-Type', 'application/json'); res.end(cuerpo); });
  }).listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  const url = 'http://127.0.0.1:' + servidor.address().port;
  const sockets = new Set();
  servidor.on('connection', s => sockets.add(s));
  const rtt = await medir(async () => (await fetch(url, { method: 'POST', body: mensaje, headers: { 'Content-Type': 'application/json' } })).text());
  const total = [...sockets].reduce((a, s) => a + s.bytesRead + s.bytesWritten, 0);
  servidor.close();
  return { transporte: 'HTTP POST (fetch)', conexionMs: null, rtt, bytes: +(total / (N + 100)).toFixed(1) };
}

// Socket.IO con websocket: bytes medidos aparte con el socket de engine.io
async function bytesSocketIO() {
  const httpS = createServer().listen(0, '127.0.0.1');
  await once(httpS, 'listening');
  const io = new Server(httpS);
  let lado;
  io.on('connection', s => { lado = s.conn.transport.socket?._socket ?? s.request.socket; s.on('eco', (d, ack) => ack(d)); });
  const c = clienteIO('http://127.0.0.1:' + httpS.address().port, { transports: ['websocket'] });
  await once(c, 'connect');
  await new Promise(r => setTimeout(r, 50));
  const antes = lado.bytesRead + lado.bytesWritten;
  for (let i = 0; i < N; i++) await c.emitWithAck('eco', mensaje);
  const bytes = +((lado.bytesRead + lado.bytesWritten - antes) / N).toFixed(1);
  c.close(); io.close();
  return bytes;
}

const resultados = [await tcp(), await websocket()];
const sioWs = await socketio(['websocket'], 'Socket.IO (websocket)');
sioWs.bytes = await bytesSocketIO();
resultados.push(sioWs, await socketio(['polling'], 'Socket.IO (long polling)'), await http());
console.table(resultados.map(r => ({ transporte: r.transporte, conexion: r.conexionMs, mediana: r.rtt.mediana, p95: r.rtt.p95, bytes: r.bytes })));
await guardar('transporte', { mensajes: N, tamMensaje: Buffer.byteLength(mensaje), resultados });
process.exit(0);
