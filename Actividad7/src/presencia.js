// Correspondencia entre las conexiones de Socket.IO, los nodos lógicos y la presencia del visor.
import { clave, exigir, Servidor } from './modelos.js';
import { participante } from './catalogos.js';
import { identidad, tokenDe } from './identidad.js';
import { validarSala } from './recorridos.js';

// nombre de la sala de socket.io de cada recorrido
export const sala = id => 'recorrido:' + id;

// conecta a los usuarios a sus salas y regresa funciones de presencia para usar desde HTTP
export function configurarPresencia(io, bd) {
  // socket.id -> conexión activa
  const conexiones = new Map();
  // usuarios que se cayeron y tienen 8 s para volver
  const ausencias = new Map();
  // nodos lógicos (objetos Servidor) en memoria
  const nodos = new Map();
  const disposicion = new Map();
  const clavePresencia = (usuario, recorrido) => usuario + ':' + recorrido;
  let cerrando = false;

  // avisa a la sala; si viene de una acción manda también su marca de Lamport
  function emitir(id, revision = null, marca = null) {
    if (!cerrando) io.to(sala(id)).emit('recorrido:cambio', { id, revision, ...(marca ?? {}) });
  }

  // simula el mensaje de réplica: cada nodo recibe la acción y ajusta su reloj
  function replicar(accion) {
    for (const nodo of nodos.values()) nodo.replicarEstado(accion);
  }

  // en línea, reconectando o desconectado
  function estado(usuario, recorrido) {
    const viva = [...conexiones.values()].find(c => c.usuario === usuario && c.recorrido === recorrido);
    if (viva) return { conexion: 'EN_LINEA', nodo: viva.sesion.servidor.nodo, latencia: viva.sesion.latenciaMs };
    const espera = ausencias.get(clavePresencia(usuario, recorrido));
    return { conexion: espera ? 'RECONECTANDO' : 'DESCONECTADO', nodo: espera?.nodo ?? null, latencia: null };
  }

  // elige nodo: primero su región, luego respaldo, luego el menos cargado
  async function elegirNodo(repo, cuenta) {
    const registros = await repo.sql('SELECT * FROM servidores ORDER BY id');
    // último valor de Lamport de cada nodo para no reiniciar en cero tras un reinicio
    const marcas = new Map((await repo.sql('SELECT nodo, MAX(lamport) AS l FROM acciones WHERE nodo IS NOT NULL GROUP BY nodo'))
      .map(m => [m.nodo, Number(m.l)]));
    const region = cuenta.zonaGeografica.region;
    const regionales = registros.filter(n => n.region === region);
    const respaldos = regionales.map(n => n.respaldo);
    const candidatos = registros.map(registro => {
      const anterior = nodos.get(registro.id);
      const configuracion = JSON.stringify(registro);
      if (!anterior || disposicion.get(registro.id) !== configuracion) {
        nodos.set(registro.id, new Servidor({ ...registro, lamport: Math.max(marcas.get(registro.id) ?? 0, anterior?.lamport ?? 0) }));
        disposicion.set(registro.id, configuracion);
      }
      return { registro, nodo: nodos.get(registro.id) };
    });
    const prioridad = n => n.region === region ? 0 : respaldos.includes(n.id) ? 1 : 2;
    return candidatos.filter(({ nodo }) => nodo.disponible && carga(nodo.nodo) < nodo.capacidad)
      .sort((a, b) => prioridad(a.registro) - prioridad(b.registro)
        || carga(a.nodo.nodo) / a.nodo.capacidad - carga(b.nodo.nodo) / b.nodo.capacidad)[0]?.nodo;
  }

  // cuántas conexiones tiene un nodo
  function carga(id) {
    return [...conexiones.values()].filter(c => c.sesion.servidor.nodo === id).length;
  }

  // saca un socket de su sala y deja tiempo para reconectar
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

  // middleware: el socket solo entra con una cookie válida de participante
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

  // eventos que manda el cliente
  io.on('connection', socket => {
    // entrar a la sala de un recorrido (con ack)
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

    // el cliente reporta su latencia (heartbeat)
    socket.on('sesion:latencia', (muestra, confirmar) => {
      if (typeof confirmar !== 'function') return;
      const sesion = conexiones.get(socket.id)?.sesion;
      if (sesion && Number.isInteger(muestra) && muestra >= 0 && muestra <= 60000) sesion.heartbeat(muestra);
      confirmar({ ok: Boolean(sesion) });
    });

    // se cayó la conexión
    socket.on('disconnect', () => retirar(socket, true));
  });

  // cada 15 s se revisa que las sesiones sigan vigentes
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
    emitir, replicar,
    // valor actual del reloj de cada nodo (para estadísticas)
    relojes() { return Object.fromEntries([...nodos.values()].map(n => [n.nodo, n.lamport])); },
    actualizarCatalogos(revision) {
      for (const id of new Set([...conexiones.values()].map(c => c.recorrido))) emitir(id, revision);
    },
    estado, carga,
    // latencia promedio de todas las sesiones
    latencia() {
      const sesiones = [...conexiones.values()];
      return sesiones.length ? Math.round(sesiones.reduce((s, c) => s + c.sesion.latenciaMs, 0) / sesiones.length) : null;
    },
    // sesión de socket que corresponde a una petición HTTP
    sesion(usuario, recorrido, token) {
      return [...conexiones.values()].find(c => c.usuario === usuario && c.recorrido === recorrido && c.token === token)?.sesion;
    },
    // desconecta a los sockets que cumplan la condición
    excluir(condicion) {
      for (const c of conexiones.values()) {
        if (condicion(c)) {
          retirar(c.socket, false);
          c.socket.disconnect();
        }
      }
    },
    // apaga timers al cerrar
    cerrar() {
      cerrando = true;
      clearInterval(verificar);
      for (const a of ausencias.values()) clearTimeout(a.timer);
    }
  };
}
