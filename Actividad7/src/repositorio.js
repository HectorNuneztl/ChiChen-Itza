// Acceso parametrizado a MySQL y control transaccional para las mutaciones de negocio.
import mysql from 'mysql2/promise';

// datos de conexión desde .env
export function configuracionBD() {
  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3307),
    user: process.env.DB_USER || 'chichen',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'chichen_itza',
    ...(process.env.DB_SOCKET ? { socketPath: process.env.DB_SOCKET } : {}),
    dateStrings: true, timezone: 'Z', charset: 'utf8mb4'
  };
}

// envoltura chiquita sobre mysql2 con consultas parametrizadas
export class Repositorio {
  #conexion;
  constructor(conexion) { this.#conexion = conexion; }
  // ejecuta y regresa las filas
  async sql(consulta, parametros = []) {
    const [resultado] = await this.#conexion.execute(consulta, parametros);
    return resultado;
  }
  // solo la primera fila o null
  async uno(consulta, parametros = []) {
    return (await this.sql(consulta, parametros))[0] ?? null;
  }
  // contador global de revisiones
  async revision() {
    return Number((await this.uno('SELECT revision FROM reloj WHERE id=1')).revision);
  }
}

// pool + helpers de lectura y escritura
export function conectarBD() {
  // hasta 8 conexiones a la vez
  const pool = mysql.createPool({ ...configuracionBD(), connectionLimit: 8 });
  return {
    repo: new Repositorio(pool),
    cerrar: () => pool.end(),
    /** Lee una instantánea coherente de varias tablas. */
    leer: async operacion => {
      const conexion = await pool.getConnection();
      try {
        await conexion.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
        const resultado = await operacion(new Repositorio(conexion));
        await conexion.commit();
        return resultado;
      } catch (error) {
        await conexion.rollback();
        throw error;
      } finally { conexion.release(); }
    },
    /** Serializa actualizaciones dependientes de cupos, relaciones y reloj lógico. */
    escribir: async operacion => {
      const conexion = await pool.getConnection();
      const repo = new Repositorio(conexion);
      try {
        await conexion.beginTransaction();
        const { revision } = await repo.uno('SELECT revision FROM reloj WHERE id=1 FOR UPDATE');
        const siguiente = Number(revision) + 1;
        const datos = await operacion(repo, siguiente);
        await repo.sql('UPDATE reloj SET revision=? WHERE id=1', [siguiente]);
        await conexion.commit();
        return { datos, revision: siguiente };
      } catch (error) {
        await conexion.rollback();
        throw error;
      } finally { conexion.release(); }
    }
  };
}
