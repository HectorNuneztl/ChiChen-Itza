// Síncrono vs asíncrono:
// 1) scrypt bloqueante (scryptSync) vs scrypt con callback mientras llegan pings
// 2) consultas de estadísticas en serie vs Promise.all, con una conexión y con el pool
import { createServer } from 'node:http';
import { once } from 'node:events';
import { scrypt, scryptSync, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import mysql from 'mysql2/promise';
import { configuracionBD, Repositorio } from '../src/repositorio.js';
import { guardar, ms, resumen } from './util.js';

const scryptAsync = promisify(scrypt);

// --- parte 1: event loop ---
async function eventLoop(modo, clientes = 8, duracion = 3000) {
  // servidor con /login (hashea) y /ping (responde al instante)
  const servidor = createServer(async (req, res) => {
    if (req.url === '/login') {
      const sal = randomBytes(16);
      // aquí está la diferencia: una versión bloquea el hilo y la otra no
      if (modo === 'sync') scryptSync('contraseña-de-prueba', sal, 64);
      else await scryptAsync('contraseña-de-prueba', sal, 64);
      res.end('ok');
    } else res.end('pong');
  });
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  const url = 'http://127.0.0.1:' + servidor.address().port;
  const fin = Date.now() + duracion;
  let logins = 0;
  // 8 clientes haciendo login sin parar durante 3 s
  const cargas = Promise.all(Array.from({ length: clientes }, async () => {
    while (Date.now() < fin) { await (await fetch(url + '/login')).text(); logins++; }
  }));
  // y al mismo tiempo un cliente que solo hace ping
  const latencias = [];
  while (Date.now() < fin) {
    const t = process.hrtime.bigint();
    await (await fetch(url + '/ping')).text();
    latencias.push(ms(t));
  }
  await cargas;
  servidor.close();
  return { modo, clientes, duracionMs: duracion, ping: resumen(latencias), loginsPorSegundo: +(logins / (duracion / 1000)).toFixed(1) };
}

// --- parte 2: consultas en serie vs en paralelo ---
const consultas = [
  'SELECT COUNT(*) AS n FROM recorridos WHERE fin >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)',
  'SELECT u.nombre, AVG(c.valor) AS p FROM calificaciones c JOIN usuarios u ON u.id=c.guia GROUP BY u.id, u.nombre',
  "SELECT z.nombre, COUNT(a.zona) AS v FROM zonas z LEFT JOIN acciones a ON a.zona=z.id AND a.tipo IN ('INICIAR','MOVER') GROUP BY z.id, z.nombre",
  'SELECT r.nombre, TIMESTAMPDIFF(MINUTE, r.inicio, r.fin) AS d FROM recorridos r ORDER BY r.fin DESC LIMIT 30',
  'SELECT id, capacidad FROM servidores ORDER BY id',
  // simula una consulta un poco más lenta (2 ms) para que se note la espera de red/disco
  'SELECT SLEEP(0.002) AS s'
];

async function consultasBD(vueltas = 150) {
  const pool = mysql.createPool({ ...configuracionBD(), connectionLimit: 8 });
  const una = await pool.getConnection();
  const repoUna = new Repositorio(una);
  const repoPool = new Repositorio(pool);
  const variantes = {
    // await uno por uno
    'serie (1 conexión)': async () => { for (const q of consultas) await repoUna.sql(q); },
    // Promise.all pero en la misma conexión: mysql2 las forma en cola
    'Promise.all (1 conexión)': () => Promise.all(consultas.map(q => repoUna.sql(q))),
    // Promise.all con el pool: cada consulta agarra su conexión
    'Promise.all (pool de 8)': () => Promise.all(consultas.map(q => repoPool.sql(q)))
  };
  const salida = [];
  for (const [nombre, f] of Object.entries(variantes)) {
    // calentamiento
    for (let i = 0; i < 10; i++) await f();
    const tiempos = [];
    for (let i = 0; i < vueltas; i++) {
      const t = process.hrtime.bigint();
      await f();
      tiempos.push(ms(t));
    }
    salida.push({ variante: nombre, ...resumen(tiempos) });
  }
  una.release();
  await pool.end();
  return salida;
}

const loop = [await eventLoop('sync'), await eventLoop('async')];
console.table(loop.map(r => ({ modo: r.modo, pingMediana: r.ping.mediana, pingP95: r.ping.p95, pings: r.ping.n, loginsSeg: r.loginsPorSegundo })));
const bd = await consultasBD();
console.table(bd);
await guardar('async', { eventLoop: loop, consultas: bd });
