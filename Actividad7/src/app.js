// API HTTP, recursos estáticos y composición de las tres capas.
import express from 'express';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { conectarBD } from './repositorio.js';
import { EstadoCuenta, ErrorDominio, exigir, opcion } from './modelos.js';
import { guardarCatalogo, guardarParticipante, listarCatalogos, borrarCatalogo, participante, paisRegion } from './catalogos.js';
import { autenticar, crearAcceso, guardarCookie, hashSecreto, identidad, limpiarCookie, tokenDe } from './identidad.js';
import { aplicarAccion, calificarRecorrido, catalogoPublico, estadisticas, reservar, salirRecorrido, verRecorrido } from './recorridos.js';
import { configurarPresencia } from './presencia.js';

function origenValido(req) {
  if (!req.headers.origin) return true;
  try { return new URL(req.headers.origin).host === req.headers.host; }
  catch { return false; }
}

function auth(actor, tipo) {
  exigir(actor, 'Inicia sesión para continuar.', 401);
  exigir(tipo === 'ADMIN' ? actor.tipo === 'ADMIN' : actor.tipo !== 'ADMIN', 'Operación no autorizada.', 403);
  return actor;
}

/** Construye el servidor sin abrir un puerto, para reutilizarlo desde las pruebas. */
export function crearAplicacion() {
  const bd = conectarBD();
  const app = express();
  const http = createServer(app);
  const io = new Server(http, { allowRequest: (req, cb) => cb(null, origenValido(req)) });
  const presencia = configurarPresencia(io, bd);
  const require = createRequire(import.meta.url);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    });
    next();
  });
  app.get('/vendor/jquery.js', (req, res) => res.sendFile(require.resolve('jquery/dist/jquery.min.js')));

  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    exigir(origenValido(req), 'Origen de solicitud no autorizado.', 403);
    if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
      exigir(req.is('application/json'), 'Se requiere application/json.', 415);
    }
    req.token = tokenDe(req.headers.cookie);
    next();
  });
  api.use(express.json({ limit: '24kb' }));
  api.use(async (req, res, next) => {
    if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
      exigir(req.body && typeof req.body === 'object' && !Array.isArray(req.body), 'Se requiere un objeto JSON.', 400);
    }
    req.actor = await identidad(bd.repo, req.token);
    next();
  });

  const responder = (res, datos, codigo = 200) => res.status(codigo).json({ datos });
  const intentos = new Map();
  const limpieza = setInterval(() => {
    for (const [ip, limite] of intentos) if (Date.now() >= limite.fin) intentos.delete(ip);
  }, 60000);
  limpieza.unref();
  function limitar(req, res, next) {
    const limite = intentos.get(req.ip) ?? { total: 0, fin: Date.now() + 60000 };
    if (Date.now() >= limite.fin) { limite.fin = Date.now() + 60000; limite.total = 0; }
    exigir(limite.total < 40, 'Demasiados intentos. Espera un minuto.', 429);
    limite.total++;
    intentos.set(req.ip, limite);
    next();
  }

  api.get('/sesion', (req, res) => responder(res, req.actor));
  api.post('/sesion', limitar, async (req, res) => {
    const { id, secreto } = await autenticar(bd.repo, req.body);
    const { datos } = await bd.escribir(async repo => {
      const cuenta = await repo.uno('SELECT id,nombre,tipo,estadoCuenta,secreto FROM usuarios WHERE id=?', [id]);
      exigir(cuenta?.estadoCuenta === EstadoCuenta[0] && cuenta.secreto === secreto, 'La cuenta cambió. Vuelve a iniciar sesión.', 401);
      if (req.token) await repo.sql('DELETE FROM accesos WHERE id=?', [req.token]);
      return { usuario: { id, nombre: cuenta.nombre, tipo: cuenta.tipo }, token: await crearAcceso(repo, id) };
    });
    if (req.token) presencia.excluir(c => c.token === req.token);
    guardarCookie(res, datos.token);
    responder(res, datos.usuario);
  });
  api.delete('/sesion', async (req, res) => {
    if (req.token) {
      await bd.escribir(repo => repo.sql('DELETE FROM accesos WHERE id=?', [req.token]));
      presencia.excluir(c => c.token === req.token);
    }
    limpiarCookie(res);
    responder(res, null);
  });
  api.post('/registro', limitar, async (req, res) => {
    exigir(!req.actor, 'Cierra sesión para registrar otra cuenta.', 409);
    const datos = req.body;
    exigir(datos.terminos === true, 'Acepta el reglamento.');
    opcion(datos.rol, ['visitante', 'estudiante'], 'Rol de registro público');
    exigir(typeof datos.pais === 'string' && Object.hasOwn(paisRegion, datos.pais), 'País inválido.');
    const secreto = await hashSecreto(datos.password);
    const { datos: resultado, revision } = await bd.escribir(async repo => {
      const id = randomUUID();
      const cuenta = await guardarParticipante(repo, id, {
        ...datos, estadoCuenta: 'ACTIVA', region: paisRegion[datos.pais], zona: null,
        modelo3D: datos.rol === 'estudiante' ? 'Estudiante' : 'Explorador/a'
      }, secreto);
      if (datos.recorrido) await reservar(repo, datos.recorrido, cuenta);
      return { id, token: await crearAcceso(repo, id), recorrido: datos.recorrido || null };
    });
    guardarCookie(res, resultado.token);
    if (resultado.recorrido) presencia.emitir(resultado.recorrido, revision);
    responder(res, { id: resultado.id, recorrido: resultado.recorrido }, 201);
  });

  api.get('/catalogo', async (req, res) => responder(res, await bd.leer(repo => catalogoPublico(repo, req.actor))));
  api.get('/estadisticas', async (req, res) => responder(res, await bd.leer(repo =>
    estadisticas(repo, Number(req.query.dias ?? 30), presencia, req.actor?.id))));
  api.get('/recorridos/:id', async (req, res) => {
    auth(req.actor, 'PARTICIPANTE');
    responder(res, await bd.leer(repo => verRecorrido(repo, req.params.id, req.actor.id, presencia)));
  });

  function mutarRecorrido(operacion, despues, codigo = 200) {
    return async (req, res) => {
      auth(req.actor, 'PARTICIPANTE');
      const id = req.params.id;
      const { datos, revision } = await bd.escribir(async (repo, reloj) => {
        const actor = auth(await identidad(repo, req.token), 'PARTICIPANTE');
        return operacion(repo, id, actor, req, reloj);
      });
      despues?.(datos, req);
      presencia.emitir(id, revision);
      responder(res, { id, revision }, codigo);
    };
  }

  api.post('/recorridos/:id/reservas', mutarRecorrido(async (repo, id, actor) =>
    reservar(repo, id, await participante(repo, actor.id)), null, 201));
  api.delete('/recorridos/:id/reservas', mutarRecorrido((repo, id, actor) => salirRecorrido(repo, id, actor.id),
    (datos, req) => presencia.excluir(c => c.usuario === req.actor.id && c.recorrido === datos.id)));
  api.post('/recorridos/:id/calificaciones', mutarRecorrido((repo, id, actor, req) =>
    calificarRecorrido(repo, id, actor.id, req.body), null, 201));
  api.post('/recorridos/:id/acciones', mutarRecorrido((repo, id, actor, req, reloj) =>
    aplicarAccion(repo, id, actor.id, presencia.sesion(actor.id, id, req.token), req.body, reloj),
  datos => {
    // La transacción ya confirmó. Una desconexión simultánea solo termina el registro en memoria.
    const sesion = datos.accion.sesion;
    if (sesion.reconectar()) sesion.registrar(datos.accion);
  }, 201));

  api.get('/admin/catalogos', async (req, res) => {
    auth(req.actor, 'ADMIN');
    const datos = await bd.leer(listarCatalogos);
    datos.servidores = datos.servidores.map(s => ({ ...s, conectados: presencia.carga(s.id) }));
    datos.avatares = await Promise.all(datos.avatares.map(async avatar => {
      const salas = await bd.repo.sql('SELECT recorrido FROM inscripciones WHERE participante=? AND activo', [avatar.usuario]);
      const estados = salas.map(r => presencia.estado(avatar.usuario, r.recorrido));
      return { ...avatar, ...(estados.find(e => e.conexion === 'EN_LINEA') ?? estados.find(e => e.conexion === 'RECONECTANDO')
        ?? { conexion: 'DESCONECTADO', nodo: null }) };
    }));
    responder(res, datos);
  });

  function catalogo(operacion) {
    return async (req, res) => {
      auth(req.actor, 'ADMIN');
      const { entidad, id } = req.params;
      const password = req.body.password;
      const necesita = entidad === 'participantes' && operacion === 'alta';
      const secreto = necesita || (entidad === 'participantes' && operacion === 'editar' && password)
        ? await hashSecreto(password) : null;
      const { datos, revision } = await bd.escribir(async (repo, reloj) => {
        const actor = auth(await identidad(repo, req.token), 'ADMIN');
        return operacion === 'baja'
          ? borrarCatalogo(repo, actor, entidad, id, req.body.motivo, reloj)
          : guardarCatalogo(repo, actor, entidad, id, req.body, secreto);
      });
      if (entidad === 'participantes' && (operacion === 'baja' || secreto || req.body.estadoCuenta === 'SUSPENDIDA')) {
        presencia.excluir(c => c.usuario === datos.id);
      }
      if (entidad === 'servidores' && id && (operacion === 'baja' || req.body.estado !== 'ACTIVO')) {
        presencia.excluir(c => c.sesion.servidor.nodo === id);
      }
      presencia.actualizarCatalogos(revision);
      responder(res, { ...datos, revision }, operacion === 'alta' ? 201 : 200);
    };
  }
  api.post('/admin/:entidad', catalogo('alta'));
  api.patch('/admin/:entidad/:id', catalogo('editar'));
  api.delete('/admin/:entidad/:id', catalogo('baja'));
  api.use((req, res) => res.status(404).json({ error: { mensaje: 'Ruta API no encontrada.' } }));

  app.use(express.static(fileURLToPath(new URL('../public/', import.meta.url))));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const restricciones = {
      ER_DUP_ENTRY: 'Ya existe un registro con esos datos.',
      ER_ROW_IS_REFERENCED_2: 'El registro todavía se utiliza en otra entidad.',
      ER_NO_REFERENCED_ROW_2: 'La referencia indicada ya no existe.',
      ER_CHECK_CONSTRAINT_VIOLATED: 'El cambio viola una restricción de integridad.'
    };
    if (error instanceof ErrorDominio) return res.status(error.estado).json({ error: { mensaje: error.message } });
    if (restricciones[error.code]) return res.status(409).json({ error: { mensaje: restricciones[error.code] } });
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      return res.status(error.status).json({ error: { mensaje: 'JSON inválido o demasiado grande.' } });
    }
    console.error(error.code || error.message);
    res.status(500).json({ error: { mensaje: 'No se pudo completar la operación.' } });
  });

  return {
    http, io, bd,
    async cerrar() {
      clearInterval(limpieza);
      presencia.cerrar();
      await io.close();
      await bd.cerrar();
    }
  };
}
