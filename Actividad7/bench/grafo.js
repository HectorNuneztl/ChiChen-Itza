// Neo4j vs MySQL con datos sintéticos de reservas: recomendación a 2 saltos y a 3 saltos.
// Usa tablas bench_* aparte y nodos :BenchP/:BenchR para no tocar los datos reales.
import mysql from 'mysql2/promise';
import neo4j from 'neo4j-driver';
import { configuracionBD } from '../src/repositorio.js';
import { guardar, ms, resumen } from './util.js';

const tamanos = (process.env.TAMANOS || '500,2000,8000').split(',').map(Number);
const POR_PERSONA = 5;
const CONSULTAS = 40;

// pseudoaleatorio con semilla
function aleatorio(semilla) {
  let x = semilla;
  return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
}

// consultas equivalentes en los dos motores
const sql2 = `SELECT o2.recorrido, COUNT(DISTINCT o1.participante) AS afinidad
  FROM bench_reservas mia
  JOIN bench_reservas o1 ON o1.recorrido = mia.recorrido AND o1.participante <> mia.participante
  JOIN bench_reservas o2 ON o2.participante = o1.participante
  WHERE mia.participante = ? AND o2.recorrido NOT IN (SELECT recorrido FROM bench_reservas WHERE participante = ?)
  GROUP BY o2.recorrido ORDER BY afinidad DESC LIMIT 5`;
const cypher2 = `MATCH (yo:BenchP {id: $u})-[:RESERVO]->(:BenchR)<-[:RESERVO]-(otro:BenchP)-[:RESERVO]->(rec:BenchR)
  WHERE NOT (yo)-[:RESERVO]->(rec)
  RETURN rec.id AS id, count(DISTINCT otro) AS afinidad ORDER BY afinidad DESC LIMIT 5`;
// 3 saltos: personas a dos "grados" de distancia (amigos de amigos)
const sql3 = `SELECT COUNT(DISTINCT c.participante) AS n
  FROM bench_reservas a
  JOIN bench_reservas a2 ON a2.recorrido = a.recorrido
  JOIN bench_reservas b ON b.participante = a2.participante
  JOIN bench_reservas c ON c.recorrido = b.recorrido
  WHERE a.participante = ?`;
const cypher3 = `MATCH (yo:BenchP {id: $u})-[:RESERVO]->(:BenchR)<-[:RESERVO]-(:BenchP)-[:RESERVO]->(:BenchR)<-[:RESERVO]-(c:BenchP)
  RETURN count(DISTINCT c) AS n`;

const bd = await mysql.createConnection({ ...configuracionBD(), multipleStatements: true });
const driver = neo4j.driver(process.env.NEO4J_URI || 'bolt://127.0.0.1:7687',
  neo4j.auth.basic(process.env.NEO4J_USER || 'neo4j', process.env.NEO4J_PASSWORD || ''));
const resultados = [];

for (const personas of tamanos) {
  const recorridos = Math.max(20, Math.round(personas / 10));
  const azar = aleatorio(personas);
  // cada persona reserva 5 recorridos distintos (algunos más populares que otros)
  const filas = [];
  for (let p = 0; p < personas; p++) {
    const elegidos = new Set();
    while (elegidos.size < POR_PERSONA) elegidos.add(Math.floor(azar() ** 2 * recorridos));
    for (const r of elegidos) filas.push(['p' + p, 'r' + r]);
  }

  // carga en MySQL
  let t = process.hrtime.bigint();
  await bd.query(`DROP TABLE IF EXISTS bench_reservas; CREATE TABLE bench_reservas (participante VARCHAR(16), recorrido VARCHAR(16),
    PRIMARY KEY (participante, recorrido), INDEX (recorrido, participante))`);
  for (let i = 0; i < filas.length; i += 5000) await bd.query('INSERT INTO bench_reservas VALUES ?', [filas.slice(i, i + 5000)]);
  const cargaMysql = ms(t);

  // carga en Neo4j
  const s = driver.session();
  t = process.hrtime.bigint();
  await s.run('MATCH (n) WHERE n:BenchP OR n:BenchR DETACH DELETE n');
  await s.run('CREATE INDEX benchp IF NOT EXISTS FOR (p:BenchP) ON (p.id)');
  await s.run('CREATE INDEX benchr IF NOT EXISTS FOR (r:BenchR) ON (r.id)');
  await s.run('UNWIND range(0, $n - 1) AS i CREATE (:BenchR {id: "r" + i})', { n: neo4j.int(recorridos) });
  await s.run('UNWIND range(0, $n - 1) AS i CREATE (:BenchP {id: "p" + i})', { n: neo4j.int(personas) });
  for (let i = 0; i < filas.length; i += 5000) {
    await s.run(`UNWIND $f AS f MATCH (p:BenchP {id: f[0]}), (r:BenchR {id: f[1]}) CREATE (p)-[:RESERVO]->(r)`, { f: filas.slice(i, i + 5000) });
  }
  const cargaNeo4j = ms(t);

  // mismas personas para los dos motores
  const usuarios = Array.from({ length: CONSULTAS }, () => 'p' + Math.floor(azar() * personas));
  const medir = async f => {
    for (const u of usuarios.slice(0, 5)) await f(u);
    const tiempos = [];
    for (const u of usuarios) { const t0 = process.hrtime.bigint(); await f(u); tiempos.push(ms(t0)); }
    return resumen(tiempos);
  };
  const fila = {
    personas, recorridos, reservas: filas.length,
    cargaMysqlMs: Math.round(cargaMysql), cargaNeo4jMs: Math.round(cargaNeo4j),
    mysql2: await medir(u => bd.query(sql2, [u, u])),
    neo4j2: await medir(u => s.run(cypher2, { u })),
    mysql3: await medir(u => bd.query(sql3, [u])),
    neo4j3: await medir(u => s.run(cypher3, { u }))
  };
  await s.close();
  resultados.push(fila);
  console.log(personas, 'personas | 2 saltos mysql', fila.mysql2.mediana, 'neo4j', fila.neo4j2.mediana, '| 3 saltos mysql', fila.mysql3.mediana, 'neo4j', fila.neo4j3.mediana);
}

// limpieza
await bd.query('DROP TABLE IF EXISTS bench_reservas');
const s = driver.session();
await s.run('MATCH (n) WHERE n:BenchP OR n:BenchR DETACH DELETE n');
await s.close();
await driver.close();
await bd.end();
await guardar('grafo', { porPersona: POR_PERSONA, consultas: CONSULTAS, resultados });
