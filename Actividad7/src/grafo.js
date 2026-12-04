// Módulo opcional de Neo4j: copia reservas y zonas a un grafo para sacar recomendaciones.
import neo4j from 'neo4j-driver';

// consulta equivalente en MySQL (se usa cuando Neo4j no está configurado).
// Solo cuenta reservas activas, igual que la copia que se manda a Neo4j.
const recomendacionSQL = `SELECT r.id, r.nombre, COUNT(DISTINCT o2.participante) AS afinidad
  FROM inscripciones mia
  JOIN inscripciones o1 ON o1.recorrido = mia.recorrido AND o1.participante <> mia.participante AND o1.activo
  JOIN inscripciones o2 ON o2.participante = o1.participante AND o2.recorrido <> mia.recorrido AND o2.activo
  JOIN recorridos r ON r.id = o2.recorrido AND r.estado = 'PROGRAMADO'
  WHERE mia.participante = ? AND mia.activo
    AND NOT EXISTS (SELECT 1 FROM inscripciones x WHERE x.recorrido = r.id AND x.participante = ? AND x.activo)
  GROUP BY r.id, r.nombre ORDER BY afinidad DESC, r.nombre LIMIT 5`;

// la misma idea en Cypher: yo -> recorrido <- otro -> recorrido recomendado
const recomendacionCypher = `MATCH (yo:Participante {id: $usuario})-[:RESERVO]->(:Recorrido)<-[:RESERVO]-(otro:Participante)
  -[:RESERVO]->(rec:Recorrido {estado: 'PROGRAMADO'})
  WHERE NOT (yo)-[:RESERVO]->(rec)
  RETURN rec.id AS id, rec.nombre AS nombre, count(DISTINCT otro) AS afinidad
  ORDER BY afinidad DESC, nombre LIMIT 5`;

/** Crea el acceso al grafo; si no hay NEO4J_URI regresa una versión que solo usa MySQL. */
export function conectarGrafo(bd) {
  const uri = process.env.NEO4J_URI;
  // sin Neo4j: todo sale de MySQL
  if (!uri) {
    return {
      activo: false,
      programar() {},
      sincronizar: async () => false,
      recomendar: async usuario => ({ fuente: 'mysql', recorridos: await bd.leer(repo => repo.sql(recomendacionSQL, [usuario, usuario])) }),
      cerrar: async () => {}
    };
  }
  const driver = neo4j.driver(uri, neo4j.auth.basic(process.env.NEO4J_USER || 'neo4j', process.env.NEO4J_PASSWORD || ''));
  let timer = null;
  let disponible = false;

  // copia completa MySQL -> Neo4j (los datos son pocos, así que se puede rehacer todo)
  async function sincronizar() {
    const datos = await bd.leer(async repo => ({
      zonas: await repo.sql('SELECT id, nombre, nivelAcceso FROM zonas'),
      recorridos: await repo.sql('SELECT id, nombre, estado, guia FROM recorridos'),
      itinerario: await repo.sql('SELECT recorrido, zona, orden FROM itinerario'),
      reservas: await repo.sql('SELECT recorrido, participante FROM inscripciones WHERE activo'),
      especialidades: await repo.sql('SELECT guia, zona FROM guia_zona')
    }));
    const sesion = driver.session();
    try {
      // todo en una transacción para que nunca se lea el grafo a medias
      await sesion.executeWrite(async tx => {
        await tx.run('MATCH (n) WHERE n:Zona OR n:Recorrido OR n:Participante DETACH DELETE n');
        await tx.run('UNWIND $filas AS z CREATE (:Zona {id: z.id, nombre: z.nombre, nivel: z.nivelAcceso})', { filas: datos.zonas });
        await tx.run('UNWIND $filas AS r CREATE (:Recorrido {id: r.id, nombre: r.nombre, estado: r.estado})', { filas: datos.recorridos });
        // aristas: el recorrido visita zonas en cierto orden
        await tx.run(`UNWIND $filas AS i MATCH (r:Recorrido {id: i.recorrido}), (z:Zona {id: i.zona})
          CREATE (r)-[:VISITA {orden: i.orden}]->(z)`, { filas: datos.itinerario });
        // aristas: participante reservó recorrido
        await tx.run(`UNWIND $filas AS i MERGE (p:Participante {id: i.participante}) WITH p, i
          MATCH (r:Recorrido {id: i.recorrido}) CREATE (p)-[:RESERVO]->(r)`, { filas: datos.reservas });
        // aristas: guía conoce zona y guía dirige recorrido
        await tx.run(`UNWIND $filas AS e MERGE (g:Participante {id: e.guia}) WITH g, e
          MATCH (z:Zona {id: e.zona}) CREATE (g)-[:CONOCE]->(z)`, { filas: datos.especialidades });
        await tx.run(`UNWIND $filas AS r MATCH (x:Recorrido {id: r.id}) WHERE r.guia IS NOT NULL
          MERGE (g:Participante {id: r.guia}) CREATE (g)-[:DIRIGE]->(x)`, { filas: datos.recorridos });
      });
      disponible = true;
      return true;
    } finally { await sesion.close(); }
  }

  return {
    activo: true,
    // junta varios cambios seguidos en una sola sincronización (debounce de medio segundo)
    programar() {
      clearTimeout(timer);
      timer = setTimeout(() => sincronizar().catch(error => {
        disponible = false;
        console.error('Neo4j:', error.code || error.message);
      }), 500);
      timer.unref();
    },
    sincronizar,
    async recomendar(usuario) {
      // si Neo4j se cayó se responde con MySQL para no romper la página
      if (!disponible) return { fuente: 'mysql', recorridos: await bd.leer(repo => repo.sql(recomendacionSQL, [usuario, usuario])) };
      const sesion = driver.session({ defaultAccessMode: neo4j.session.READ });
      try {
        const { records } = await sesion.run(recomendacionCypher, { usuario });
        return { fuente: 'neo4j', recorridos: records.map(r => ({ id: r.get('id'), nombre: r.get('nombre'), afinidad: r.get('afinidad').toNumber() })) };
      } finally { await sesion.close(); }
    },
    async cerrar() { clearTimeout(timer); await driver.close(); }
  };
}

export { recomendacionSQL, recomendacionCypher };
