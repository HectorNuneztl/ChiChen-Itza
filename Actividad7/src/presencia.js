// Correspondencia entre las conexiones de Socket.IO, los nodos lógicos y la presencia del visor.
import { clave, exigir, Servidor } from './modelos.js';
import { participante } from './catalogos.js';
import { identidad, tokenDe } from './identidad.js';
import { validarSala } from './recorridos.js';

export const sala = id => 'recorrido:' + id;

/**
 * Conecta usuarios autorizados a salas y devuelve consultas de presencia para HTTP.
 * @param {import('socket.io').Server} io Transporte de la aplicación.
 * @param {ReturnType<import('./repositorio.js').conectarBD>} bd Acceso persistente.
 */
export function configurarPresencia(io, bd) {
  const conexiones = new Map();
  const ausencias = new Map();
  const nodos = new Map();
  const disposicion = new Map();
  const clavePresencia = (usuario, recorrido) => usuario + ':' + recorrido;
  let cerrando = false;

  function emitir(id, revision = null) {
    if (!cerrando) io.to(sala(id)).emit('recorrido:cambio', { id, revision });
  }

  function estado(usuario, recorrido) {
    const viva = [...conexiones.values()].find(c => c.usuario === usuario && c.recorrido === recorrido);
    if (viva) return { conexion: 'EN_LINEA', nodo: viva.sesion.servidor.nodo, latencia: viva.sesion.latenciaMs };
    const espera = ausencias.get(clavePresencia(usuario, recorrido));
    return { conexion: espera ? 'RECONECTANDO' : 'DESCONECTADO', nodo: espera?.nodo ?? null, latencia: null };
  }

  async function elegirNodo(repo, cuenta) {
    const registros = await repo.sql('SELECT * FROM servidores ORDER BY id');
    const region = cuenta.zonaGeografica.region;
    const regionales = registros.filter(n => n.region === region);
    const respaldos = regionales.map(n => n.respaldo);
    const candidatos = registros.map(registro => {
      const anterior = nodos.get(registro.id);
      const configuracion = JSON.stringify(registro);
      if (!anterior || disposicion.get(registro.id) !== configuracion) {
        nodos.set(registro.id, new Servidor(registro));
        disposicion.set(registro.id, configuracion);
      }
      return { registro, nodo: nodos.get(registro.id) };
    });
    const prioridad = n => n.region === region ? 0 : respaldos.includes(n.id) ? 1 : 2;
    return candidatos.filter(({ nodo }) => nodo.disponible && carga(nodo.nodo) < nodo.capacidad)
      .sort((a, b) => prioridad(a.registro) - prioridad(b.registro)
        || carga(a.nodo.nodo) / a.nodo.capacidad - carga(b.nodo.nodo) / b.nodo.capacidad)[0]?.nodo;
  }

  function carga(id) {
    return [...conexiones.values()].filter(c => c.sesion.servidor.nodo === id).length;
  }

  function retirar(socket, reintentar) {
    const c = conexiones.get(socket.id);
    if (!c) return;
    conexiones.delete(socket.id);
    socket.leave(sala(c.recorrido));
    c.sesion.usuario.cerrarSesion(c.sesion.servidor, c.sesion);
    const llave = clavePresencia(c.usuario, c.recorrido);
    if (reintentar && !cerrando && estado(c.usuario, c.recorrido).conexion !== 'EN_LINEA') {
      const timer = setTimeout(() => {
        ausencias.delete(llave);
        emitir(c.recorrido);
      }, 8000);
      timer.unref();
      ausencias.set(llave, { nodo: c.sesion.servidor.nodo, timer });
    }
    emitir(c.recorrido);
  }

  io.use(async (socket, next) => {
    try {
      const token = tokenDe(socket.request.headers.cookie);
      const actor = await identidad(bd.repo, token);
      exigir(actor && actor.tipo !== 'ADMIN', 'Inicia sesión como participante.', 401);
      socket.data.actor = actor;
      socket.data.token = token;
      next();
    } catch (error) { next(new Error(error.estado ? error.message : 'No se pudo verificar la sesión.')); }
  });

  io.on('connection', socket => {
    socket.on('recorrido:entrar', async (id, confirmar) => {
      if (typeof confirmar !== 'function') return;
      try {
        const recorrido = clave(id);
        const usuario = socket.data.actor.id;
        exigir(!socket.data.entrando, 'Ya se está abriendo una sala.', 409);
        socket.data.entrando = true;
        try {
          const cuenta = await bd.leer(async repo => {
            exigir(await identidad(repo, socket.data.token), 'Sesión caducada.', 401);
            await validarSala(repo, recorrido, usuario);
            return participante(repo, usuario);
          });
          if (conexiones.get(socket.id)?.recorrido === recorrido) {
            confirmar({ ok: true });
            return;
          }
          retirar(socket, false);
          const nodo = await elegirNodo(bd.repo, cuenta);
          exigir(nodo && carga(nodo.nodo) < nodo.capacidad, 'No hay nodos disponibles.', 503);
          if (!socket.connected || cerrando) return;
          const sesion = cuenta.iniciarSesion(nodo);
          conexiones.set(socket.id, { socket, usuario, recorrido, sesion, token: socket.data.token });
          const llave = clavePresencia(usuario, recorrido);
          clearTimeout(ausencias.get(llave)?.timer);
          ausencias.delete(llave);
          await socket.join(sala(recorrido));
          confirmar({ ok: true });
          emitir(recorrido);
        } finally { socket.data.entrando = false; }
      } catch (error) { confirmar({ ok: false, mensaje: error.estado ? error.message : 'No se pudo abrir la sala.' }); }
    });

    socket.on('sesion:latencia', (muestra, confirmar) => {
      if (typeof confirmar !== 'function') return;
      const sesion = conexiones.get(socket.id)?.sesion;
      if (sesion && Number.isInteger(muestra) && muestra >= 0 && muestra <= 60000) sesion.heartbeat(muestra);
      confirmar({ ok: Boolean(sesion) });
    });

    socket.on('disconnect', () => retirar(socket, true));
  });

  const verificar = setInterval(async () => {
    for (const conexion of conexiones.values()) {
      try {
        if (!await identidad(bd.repo, conexion.token)) {
          retirar(conexion.socket, false);
          conexion.socket.disconnect();
        }
      } catch (error) { console.error('Presencia:', error.code || error.message); }
    }
  }, 15000);
  verificar.unref();

  return {
    emitir,
    actualizarCatalogos(revision) {
      for (const id of new Set([...conexiones.values()].map(c => c.recorrido))) emitir(id, revision);
    },
    estado, carga,
    latencia() {
      const sesiones = [...conexiones.values()];
      return sesiones.length ? Math.round(sesiones.reduce((s, c) => s + c.sesion.latenciaMs, 0) / sesiones.length) : null;
    },
    sesion(usuario, recorrido, token) {
      return [...conexiones.values()].find(c => c.usuario === usuario && c.recorrido === recorrido && c.token === token)?.sesion;
    },
    excluir(condicion) {
      for (const c of conexiones.values()) {
        if (condicion(c)) {
          retirar(c.socket, false);
          c.socket.disconnect();
        }
      }
    },
    cerrar() {
      cerrando = true;
      clearInterval(verificar);
      for (const a of ausencias.values()) clearTimeout(a.timer);
    }
  };
}
