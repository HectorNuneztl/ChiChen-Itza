// Inscripciones, transiciones, acciones y vistas de recorridos con autorización.
import { Accion, NivelAcceso, exigir, clave, opcion, texto } from './modelos.js';
import { fila, itinerario, participante, recorrido } from './catalogos.js';

// recorridos, zonas y roles para las páginas públicas
export async function catalogoPublico(repo, actor) {
  const recorridos = await repo.sql(`SELECT r.id,r.nombre,r.tipo,r.idioma,r.fechaHora,r.duracionMin,r.cupo,r.estado,
    u.nombre AS guia,(SELECT COUNT(*) FROM inscripciones i WHERE i.recorrido=r.id AND i.activo
    AND i.participante<>COALESCE(r.guia,'')) AS inscritos,(r.guia=? OR EXISTS
    (SELECT 1 FROM inscripciones i WHERE i.recorrido=r.id AND i.participante=? AND i.activo)) AS propio
    FROM recorridos r LEFT JOIN usuarios u ON r.guia=u.id ORDER BY r.fechaHora,r.id`, [actor?.id ?? '', actor?.id ?? '']);
  const zonas = await repo.sql('SELECT id,nombre,nivelAcceso,descripcion FROM zonas ORDER BY nombre');
  const roles = await repo.sql('SELECT id,nombre,nivelAccesoMax FROM roles ORDER BY nivelAccesoMax,id');
  return { recorridos, zonas, roles };
}

// reserva usando la regla del modelo
export async function reservar(repo, id, usuario) {
  const modelo = await recorrido(repo, id);
  exigir(modelo.guia?.id !== usuario.id, 'El guía ya tiene acceso al recorrido.', 409);
  if (usuario.unirseRecorrido(modelo)) {
    await repo.sql(`INSERT INTO inscripciones (recorrido,participante) VALUES (?,?)
      ON DUPLICATE KEY UPDATE activo=TRUE,zona=NULL,silenciado=FALSE`, [id, usuario.id]);
  }
  return { id };
}

// revisa que el usuario pueda ver el recorrido
export async function validarSala(repo, id, usuario) {
  const registro = await fila(repo, 'recorridos', id);
  const inscripcion = await repo.uno('SELECT * FROM inscripciones WHERE recorrido=? AND participante=?', [id, usuario]);
  exigir(registro.guia === usuario || inscripcion?.activo || (inscripcion && registro.estado === 'FINALIZADO'),
    'Debes tener una reserva para ver este recorrido.', 403);
  return { registro, inscripcion };
}

// instantánea completa del visor (5 consultas en paralelo)
export async function verRecorrido(repo, id, usuario, presencia) {
  const { registro, inscripcion } = await validarSala(repo, id, usuario);
  const [zonas, personas, mensajes, perfil, voto] = await Promise.all([
    itinerario(repo, id),
    repo.sql(`SELECT u.id,u.pais,a.alias,a.color,a.rol,i.zona,i.silenciado
      FROM inscritos_vivos i JOIN usuarios u ON u.id=i.participante JOIN avatares a ON a.usuario=u.id
      WHERE i.recorrido=? AND u.estadoCuenta='ACTIVA' ORDER BY a.alias`, [id]),
    // últimos 60 mensajes ordenados por (lamport, nodo), el orden total de Lamport
    repo.sql(`SELECT * FROM (SELECT revision,participante,alias,tipo,mensaje,fecha,lamport,nodo FROM acciones
      WHERE recorrido=? AND tipo IN ('CHAT','GESTO') ORDER BY revision DESC LIMIT 60) AS recientes
      ORDER BY lamport,nodo,revision`, [id]),
    repo.uno(`SELECT a.alias,a.rol,r.nivelAccesoMax,p.subtitulos FROM avatares a
      JOIN roles r ON r.id=a.rol JOIN participantes p ON p.usuario=a.usuario WHERE a.usuario=?`, [usuario]),
    repo.uno('SELECT valor FROM calificaciones WHERE recorrido=? AND emisor=?', [id, usuario])
  ]);
  exigir(perfil, 'Esta vista requiere una cuenta participante.', 403);
  const revision = await repo.revision();
  return {
    revision, recorrido: registro, perfil: { ...perfil, usuario, zona: inscripcion?.zona ?? null, voto: voto?.valor ?? null },
    zonas: zonas.map(z => ({ ...z, accesible: NivelAcceso[z.nivelAcceso] <= perfil.nivelAccesoMax })),
    participantes: personas.map(p => ({ ...p, ...presencia.estado(p.id, id) })), mensajes
  };
}

/** Aplica el límite global de visitantes por zona, sin contar reservas de recorridos terminados. */
async function colocar(repo, modelo, zona, personas) {
  const visitantes = personas.filter(p => p.estadoCuenta === 'ACTIVA' && p.avatar.puedeAcceder(zona));
  exigir(visitantes.length > 0, 'Ningún avatar del recorrido tiene acceso a la zona.', 409);
  const { total } = await repo.uno(`SELECT COUNT(*) AS total FROM inscripciones i JOIN recorridos r ON r.id=i.recorrido
    WHERE i.zona=? AND i.activo AND r.estado='EN_CURSO' AND i.recorrido<>?`, [zona.clave, modelo.id]);
  exigir(Number(total) + visitantes.length <= zona.capacidad, 'La zona alcanzó su capacidad.', 409);
  for (const p of visitantes) {
    p.avatar.moverA(zona);
    await repo.sql('UPDATE inscripciones SET zona=? WHERE recorrido=? AND participante=?', [zona.clave, modelo.id, p.id]);
  }
}

// aplica una acción del visor dentro de la transacción
export async function aplicarAccion(repo, id, usuario, sesion, entrada, revision) {
  const { registro, inscripcion } = await validarSala(repo, id, usuario);
  const modelo = await recorrido(repo, id, registro);
  const esGuia = modelo.guia?.id === usuario;
  const actor = esGuia ? modelo.guia : await participante(repo, usuario);
  const tipo = opcion(entrada.tipo, ['INICIAR', 'MOVER', 'CHAT', 'GESTO', 'HABILITAR', 'MODERAR', 'FINALIZAR'], 'Acción');
  exigir(esGuia || inscripcion?.activo, 'La inscripción no está activa.', 403);
  exigir(actor.estadoCuenta === 'ACTIVA' && sesion?.usuario.id === actor.id, 'Conéctate al visor para continuar.', 409);
  // el cliente manda su reloj; el nodo aplica max(local, remoto) + 1
  const remoto = entrada.lamport ?? 0;
  exigir(Number.isSafeInteger(remoto) && remoto >= 0, 'Reloj lógico inválido.');
  const lamport = sesion.servidor.marcar(remoto);
  const accion = new Accion(tipo, lamport, sesion, sesion.usuario.avatar);
  const dirige = esGuia || modelo.tipo === 'INDIVIDUAL';
  let zonaAccion = null;
  let mensaje = null;
  const personas = esGuia ? [...modelo.miembros, actor] : modelo.miembros;
  await accion.aplicar(async () => {
    if (tipo === 'INICIAR') {
      exigir(dirige, 'La persona que dirige debe iniciar el recorrido.', 403);
      if (esGuia) {
        actor.iniciarRecorrido(modelo);
        await repo.sql('INSERT INTO inscripciones (recorrido,participante) VALUES (?,?)', [id, usuario]);
      } else {
        modelo.iniciar();
      }
      exigir(modelo.miembros.some(p => p.estadoCuenta === 'ACTIVA'), 'El recorrido requiere una reserva activa.', 409);
      zonaAccion = modelo.zonaActual().clave;
      await colocar(repo, modelo, modelo.zonaActual(), personas);
      await repo.sql(`UPDATE recorridos SET estado='EN_CURSO',inicio=UTC_TIMESTAMP() WHERE id=?`, [id]);
    } else if (tipo === 'FINALIZAR') {
      exigir(dirige, 'La persona que dirige debe finalizar el recorrido.', 403);
      modelo.finalizar();
      await repo.sql(`UPDATE recorridos SET estado='FINALIZADO',fin=UTC_TIMESTAMP() WHERE id=?`, [id]);
    } else if (tipo === 'MOVER' || tipo === 'HABILITAR') {
      exigir((tipo === 'MOVER' && dirige) || esGuia, 'La operación requiere permisos de guía.', 403);
      const espacio = modelo.itinerario.find(z => z.clave === entrada.zona);
      exigir(espacio, 'Zona ajena al itinerario.', 422);
      zonaAccion = espacio.clave;
      if (esGuia) actor.conducir(modelo);
      if (tipo === 'HABILITAR') {
        actor.habilitarZona(espacio);
        await repo.sql('UPDATE itinerario SET habilitada=TRUE WHERE recorrido=? AND zona=?', [id, espacio.clave]);
      } else {
        const parada = await repo.uno('SELECT habilitada FROM itinerario WHERE recorrido=? AND zona=?', [id, espacio.clave]);
        exigir(actor.avatar.rol.tienePermiso('mover'), 'El rol no permite moverse.', 403);
        exigir(!esGuia || espacio.nivelAcceso !== 'RESTRINGIDA' || parada.habilitada,
          'Habilita esta parada restringida antes de mover al grupo.', 409);
        if (esGuia) actor.moverGrupo(espacio);
        else modelo.mover(espacio);
        await colocar(repo, modelo, espacio, personas);
        await repo.sql('UPDATE recorridos SET indice=? WHERE id=?', [modelo.indice, id]);
      }
    } else {
      exigir(modelo.estado === 'EN_CURSO', 'El recorrido todavía no está en curso.', 409);
      if (tipo === 'MODERAR') {
        exigir(esGuia, 'Solo el guía modera el chat.', 403);
        const objetivo = modelo.miembros.find(p => p.id === entrada.participante);
        exigir(objetivo, 'Participante ajeno al grupo.', 409);
        actor.conducir(modelo);
        actor.moderarChat(objetivo);
        exigir(typeof entrada.silenciado === 'boolean', 'Indica el estado de moderación.');
        await repo.sql('UPDATE inscripciones SET silenciado=? WHERE recorrido=? AND participante=?',
          [entrada.silenciado, id, objetivo.id]);
      } else {
        exigir(!inscripcion?.silenciado, 'El guía ha silenciado tu participación.', 403);
        mensaje = tipo === 'CHAT' ? actor.enviarMensaje(entrada.mensaje) : 'Levantó la mano.';
      }
    }
    // se guarda la revisión (orden de commit) y también la marca (lamport, nodo)
    await repo.sql(`INSERT INTO acciones (revision,recorrido,participante,sesion,alias,tipo,zona,mensaje,lamport,nodo)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, [revision, id, usuario, sesion.id, actor.avatar.alias, tipo, zonaAccion, mensaje,
      lamport, sesion.servidor.nodo]);
  });
  return { id, accion, lamport, nodo: sesion.servidor.nodo };
}

// salir del recorrido
export async function salirRecorrido(repo, id, usuario) {
  const { registro, inscripcion } = await validarSala(repo, id, usuario);
  exigir(registro.guia !== usuario, 'El guía puede finalizar el recorrido en vez de abandonarlo.', 409);
  exigir(inscripcion, 'Inscripción no encontrada.', 404);
  if (registro.estado !== 'FINALIZADO') {
    const modelo = await recorrido(repo, id, registro);
    (await participante(repo, usuario)).abandonarRecorrido(modelo);
    if (registro.estado === 'PROGRAMADO') {
      await repo.sql('DELETE FROM inscripciones WHERE recorrido=? AND participante=?', [id, usuario]);
    } else if (registro.tipo === 'INDIVIDUAL') {
      await repo.sql(`UPDATE recorridos SET estado='FINALIZADO',fin=UTC_TIMESTAMP() WHERE id=?`, [id]);
      await repo.sql('UPDATE inscripciones SET activo=FALSE,zona=NULL WHERE recorrido=? AND participante=?', [id, usuario]);
    } else {
      await repo.sql('UPDATE inscripciones SET activo=FALSE,zona=NULL WHERE recorrido=? AND participante=?', [id, usuario]);
    }
  }
  return { id };
}

// calificación de 1 a 5 al terminar
export async function calificarRecorrido(repo, id, usuario, datos) {
  const { registro, inscripcion } = await validarSala(repo, id, usuario);
  exigir(registro.estado === 'FINALIZADO' && registro.guia && inscripcion?.activo,
    'Solo los inscritos pueden calificar al finalizar un recorrido guiado.', 409);
  const emisor = await participante(repo, usuario);
  const guia = await participante(repo, registro.guia);
  const voto = emisor.calificar(guia, datos.valor, datos.comentario ?? '');
  await repo.sql('INSERT INTO calificaciones (recorrido,emisor,guia,valor,comentario) VALUES (?,?,?,?,?)',
    [id, usuario, guia.id, voto.valor, voto.comentario]);
  return { id };
}

// estadísticas: 6 consultas en paralelo
export async function estadisticas(repo, dias, presencia, usuario) {
  const periodo = opcion(dias, [7, 30, 90], 'Periodo');
  const [resumen, guias, zonas, historial, nodos, personales] = await Promise.all([
    repo.uno(`SELECT (SELECT COUNT(*) FROM recorridos WHERE fin>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY)) AS realizados,
      (SELECT COUNT(DISTINCT i.participante) FROM inscripciones i JOIN recorridos r ON r.id=i.recorrido
      WHERE r.fin>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY) AND i.activo) AS participantes,
      (SELECT AVG(valor) FROM calificaciones WHERE fecha>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY)) AS promedio`,
    [periodo, periodo, periodo]),
    repo.sql(`SELECT u.nombre,AVG(c.valor) AS promedio,COUNT(*) AS total FROM calificaciones c JOIN usuarios u ON u.id=c.guia
      WHERE c.fecha>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY) GROUP BY u.id,u.nombre ORDER BY promedio DESC,u.nombre`, [periodo]),
    repo.sql(`SELECT z.nombre,COUNT(a.zona) AS visitas FROM zonas z LEFT JOIN acciones a ON a.zona=z.id
      AND a.tipo IN ('INICIAR','MOVER') AND a.fecha>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY)
      GROUP BY z.id,z.nombre ORDER BY visitas DESC,z.nombre`, [periodo]),
    repo.sql(`SELECT r.nombre,u.nombre AS guia,TIMESTAMPDIFF(MINUTE,r.inicio,r.fin) AS duracion,
      (SELECT COUNT(*) FROM inscripciones i WHERE i.recorrido=r.id AND i.activo AND i.participante<>COALESCE(r.guia,'')) AS inscritos,
      (SELECT AVG(c.valor) FROM calificaciones c WHERE c.recorrido=r.id) AS promedio
      FROM recorridos r LEFT JOIN usuarios u ON u.id=r.guia
      WHERE r.fin>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY) ORDER BY r.fin DESC LIMIT 30`, [periodo]),
    repo.sql('SELECT id,capacidad FROM servidores ORDER BY id'),
    repo.uno('SELECT AVG(valor) AS promedio,COUNT(*) AS total FROM calificaciones WHERE guia=? AND fecha>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL ? DAY)',
      [usuario ?? '', periodo])
  ]);
  return {
    resumen: { ...resumen, latencia: presencia.latencia() }, guias, zonas, historial, personales,
    servidores: nodos.map(n => ({ ...n, conectados: presencia.carga(n.id), lamport: presencia.relojes()[n.id] ?? 0 }))
  };
}
