// Reconstrucción del modelo desde MySQL y operaciones administrativas de catálogos.
import { randomUUID } from 'node:crypto';
import {
  Administrador, Avatar, GuiaTurista, Participante, Permiso, Recorrido, Rol, Servidor,
  ZonaArqueologica, ZonaGeografica, clave, exigir, opcion, texto
} from './modelos.js';

// catálogos que se pueden administrar
export const entidades = Object.freeze(['participantes', 'avatares', 'zonas', 'regiones', 'recorridos', 'servidores']);

// país -> región del servidor
export const paisRegion = Object.freeze({
  México: 'mx', 'Estados Unidos': 'us', España: 'eu', Argentina: 'sa', Japón: 'ap', Otro: 'mx'
});

// una fila por id o error 404
export async function fila(repo, tabla, id) {
  // Los nombres de tabla provienen de llamadas internas o de la lista cerrada de entidades.
  const datos = await repo.uno(`SELECT * FROM ${tabla} WHERE id=?`, [clave(id)]);
  exigir(datos, 'Registro no encontrado.', 404);
  return datos;
}

// arma una ZonaArqueologica
export async function zona(repo, id) { return new ZonaArqueologica(await fila(repo, 'zonas', id)); }

// arma un Rol con sus permisos
export async function rol(repo, id) {
  const datos = await fila(repo, 'roles', id);
  const permisos = await repo.sql(`SELECT p.* FROM permisos p JOIN rol_permiso rp ON rp.permiso=p.id WHERE rp.rol=?`, [id]);
  return new Rol(datos.id, datos.nivelAccesoMax, permisos.map(p => new Permiso(p.id, p.descripcion)));
}

// arma una ZonaGeografica con sus servidores
export async function region(repo, id) {
  const datos = await fila(repo, 'regiones', id);
  const servidores = await repo.sql('SELECT * FROM servidores WHERE region=?', [id]);
  return new ZonaGeografica(id, datos.huso, servidores.map(s => new Servidor(s)));
}

const consultaParticipantes = `SELECT u.id,u.tipo,u.nombre,u.correo,u.pais,u.estadoCuenta,p.region,p.idioma,p.subtitulos,
  a.id AS avatarId,a.alias,a.modelo3D,a.color,a.rol,a.zona,g.certificacion,g.idiomas,g.maxGrupo,
  COALESCE((SELECT AVG(c.valor) FROM calificaciones c WHERE c.guia=u.id),0) AS reputacion
  FROM usuarios u JOIN participantes p ON p.usuario=u.id JOIN avatares a ON a.usuario=u.id
  LEFT JOIN guias g ON g.usuario=u.id`;

// arma un Participante (o GuiaTurista) con su avatar
export async function participante(repo, id) {
  const datos = await repo.uno(consultaParticipantes + ' WHERE u.id=?', [clave(id)]);
  exigir(datos, 'Participante no encontrado.', 404);
  const avatar = new Avatar({ ...datos, id: datos.avatarId, rol: await rol(repo, datos.rol) });
  const ubicacion = await region(repo, datos.region);
  const perfil = { ...datos, reputacion: Number(datos.reputacion) };
  if (datos.tipo !== 'GUIA') return new Participante(perfil, avatar, ubicacion);
  const zonas = await repo.sql('SELECT z.* FROM guia_zona gz JOIN zonas z ON z.id=gz.zona WHERE gz.guia=?', [id]);
  return new GuiaTurista(perfil, avatar, ubicacion, zonas.map(z => new ZonaArqueologica(z)));
}

// zonas del recorrido en orden
export async function itinerario(repo, id) {
  return repo.sql(`SELECT z.*,i.orden,i.habilitada FROM itinerario i JOIN zonas z ON z.id=i.zona
    WHERE i.recorrido=? ORDER BY i.orden`, [id]);
}

// arma el Recorrido con guía, zonas y miembros
export async function recorrido(repo, id, datos = null, zonas = null) {
  const registro = datos ?? await fila(repo, 'recorridos', id);
  const espacios = zonas ?? (await itinerario(repo, id)).map(z => new ZonaArqueologica(z));
  const guia = registro.guia ? await participante(repo, registro.guia) : null;
  const inscritos = await repo.sql('SELECT participante FROM inscripciones WHERE recorrido=? AND activo AND participante<>COALESCE(?,\'\')', [id, registro.guia]);
  const miembros = [];
  for (const { participante: usuario } of inscritos) miembros.push(await participante(repo, usuario));
  return new Recorrido(registro, espacios, guia, miembros);
}

// alta o cambio de participante: valida con el modelo y luego guarda
export async function guardarParticipante(repo, id, datos, secreto, previo = null) {
  const avatarId = previo?.avatarId ?? randomUUID();
  const rolAvatar = await rol(repo, datos.rol);
  const ubicacion = await region(repo, datos.region);
  // al editar, el objeto se arma con su región anterior y la asociación cambia con su método
  const regionInicial = previo && previo.region !== ubicacion.region ? await region(repo, previo.region) : ubicacion;
  const avatar = new Avatar({
    id: avatarId, alias: datos.alias, modelo3D: datos.modelo3D, rol: rolAvatar,
    zona: datos.zona ? await zona(repo, datos.zona) : null
  });
  const color = opcion(datos.color, ['Verde selva', 'Ocre', 'Jade', 'Rojo'], 'Color');
  const perfil = { ...datos, id, reputacion: Number(datos.reputacion ?? 0) };
  const esGuia = datos.rol === 'guia';
  let cuenta;
  if (esGuia) {
    exigir(Array.isArray(datos.especialidades) && datos.especialidades.length <= 40, 'Especialidades inválidas.');
    const especialidades = await Promise.all(datos.especialidades.map(z => zona(repo, z)));
    cuenta = new GuiaTurista(perfil, avatar, regionInicial, especialidades);
  } else {
    cuenta = new Participante(perfil, avatar, regionInicial);
  }
  if (regionInicial !== ubicacion) cuenta.cambiarZonaGeografica(ubicacion);
  const tipo = esGuia ? 'GUIA' : 'PARTICIPANTE';
  if (previo) {
    exigir(previo.tipo === tipo || !(await repo.uno('SELECT id FROM recorridos WHERE guia=? LIMIT 1', [id])),
      'El guía está asignado a un recorrido.', 409);
    if (esGuia) {
      const conflicto = await repo.uno(`SELECT id FROM recorridos WHERE guia=? AND cupo>? LIMIT 1`, [id, cuenta.maxGrupo]);
      exigir(!conflicto, 'El nuevo máximo es menor que el cupo de un recorrido asignado.', 409);
    }
    if (previo.rol !== datos.rol) {
      const enCurso = await repo.uno(`SELECT i.recorrido FROM inscripciones i JOIN recorridos r ON r.id=i.recorrido
        WHERE i.participante=? AND i.activo AND r.estado='EN_CURSO' LIMIT 1`, [id]);
      exigir(!enCurso, 'Termina el recorrido en curso antes de cambiar el rol.', 409);
    }
    await repo.sql('UPDATE usuarios SET tipo=?,nombre=?,correo=?,pais=?,estadoCuenta=?,secreto=COALESCE(?,secreto) WHERE id=?',
      [tipo, cuenta.nombre, cuenta.correo, cuenta.pais, cuenta.estadoCuenta, secreto, id]);
    await repo.sql('UPDATE participantes SET region=?,idioma=?,subtitulos=? WHERE usuario=?',
      [cuenta.zonaGeografica.region, cuenta.idioma, Boolean(datos.subtitulos), id]);
    await repo.sql('UPDATE avatares SET alias=?,modelo3D=?,color=?,rol=?,zona=? WHERE usuario=?',
      [avatar.alias, avatar.modelo3D, color, rolAvatar.nombre, avatar.zona?.clave ?? null, id]);
    if (!esGuia && previo.tipo === 'GUIA') await repo.sql('DELETE FROM guias WHERE usuario=?', [id]);
    if (secreto || cuenta.estadoCuenta === 'SUSPENDIDA') await repo.sql('DELETE FROM accesos WHERE usuario=?', [id]);
  } else {
    await repo.sql('INSERT INTO usuarios VALUES (?,?,?,?,?,?,?)',
      [id, tipo, cuenta.nombre, cuenta.correo, secreto, cuenta.pais, cuenta.estadoCuenta]);
    await repo.sql('INSERT INTO participantes VALUES (?,?,?,?)', [id, ubicacion.region, cuenta.idioma, Boolean(datos.subtitulos)]);
    await repo.sql('INSERT INTO avatares VALUES (?,?,?,?,?,?,?)',
      [avatarId, id, avatar.alias, avatar.modelo3D, color, rolAvatar.nombre, avatar.zona?.clave ?? null]);
  }
  if (esGuia) {
    const valoresGuia = [cuenta.certificacion, JSON.stringify(cuenta.idiomas), cuenta.maxGrupo];
    if (previo?.tipo === 'GUIA') {
      await repo.sql('UPDATE guias SET certificacion=?,idiomas=?,maxGrupo=? WHERE usuario=?', [...valoresGuia, id]);
      await repo.sql('DELETE FROM guia_zona WHERE guia=?', [id]);
    } else {
      await repo.sql('INSERT INTO guias VALUES (?,?,?,?)', [id, ...valoresGuia]);
    }
    for (const z of cuenta.especialidades) await repo.sql('INSERT INTO guia_zona VALUES (?,?)', [id, z.clave]);
  }
  return cuenta;
}

// lista de participantes con su avatar
async function verParticipantes(repo) {
  const personas = await repo.sql(consultaParticipantes + ' ORDER BY u.nombre');
  const especialidades = await repo.sql('SELECT guia,zona FROM guia_zona');
  return personas.map(p => ({ ...p, especialidades: especialidades.filter(e => e.guia === p.id).map(e => e.zona) }));
}

// todos los catálogos para la administración
export async function listarCatalogos(repo) {
  const participantes = await verParticipantes(repo);
  const [zonas, regiones, servidores, recorridos, itinerarios, roles, permisos, rolPermisos] = await Promise.all([
    repo.sql(`SELECT z.*, (SELECT COUNT(*) FROM inscripciones i JOIN recorridos r ON i.recorrido=r.id
      WHERE i.zona=z.id AND i.activo AND r.estado='EN_CURSO') AS ocupacion FROM zonas z ORDER BY z.nombre`),
    repo.sql('SELECT * FROM regiones ORDER BY nombre'),
    repo.sql('SELECT * FROM servidores ORDER BY id'),
    repo.sql(`SELECT r.*, (SELECT COUNT(*) FROM inscripciones i WHERE i.recorrido=r.id AND i.activo
      AND i.participante<>COALESCE(r.guia,'')) AS inscritos FROM recorridos r ORDER BY r.fechaHora`),
    repo.sql('SELECT * FROM itinerario ORDER BY orden'),
    repo.sql('SELECT * FROM roles ORDER BY nivelAccesoMax,id'),
    repo.sql('SELECT * FROM permisos ORDER BY id'),
    repo.sql('SELECT * FROM rol_permiso')
  ]);
  return {
    participantes, zonas, regiones, servidores, roles, permisos, rolPermisos,
    avatares: participantes.map(p => ({ id: p.avatarId, usuario: p.id, nombre: p.nombre, region: p.region,
      alias: p.alias, modelo3D: p.modelo3D, color: p.color, rol: p.rol, zona: p.zona, estadoCuenta: p.estadoCuenta })),
    recorridos: recorridos.map(r => ({ ...r, zonas: itinerarios.filter(i => i.recorrido === r.id).map(i => i.zona) }))
  };
}

// texto opcional
function opcional(valor, nombre, maximo) {
  return valor === null || valor === '' || valor === undefined ? '' : texto(valor, nombre, maximo);
}

// alta o cambio de recorrido con su itinerario
export async function guardarRecorrido(repo, id, datos, previo = null) {
  exigir(!previo || previo.estado === 'PROGRAMADO', 'Solo se editan recorridos programados.', 409);
  exigir(Array.isArray(datos.zonas) && datos.zonas.length <= 40, 'Itinerario inválido.');
  const zonas = await Promise.all(datos.zonas.map(z => zona(repo, z)));
  const guia = datos.guia ? clave(datos.guia) : null;
  if (guia && previo?.guia !== guia) {
    const inscrito = await repo.uno('SELECT activo FROM inscripciones WHERE recorrido=? AND participante=?', [id, guia]);
    exigir(!inscrito?.activo, 'El guía asignado ya tiene una reserva como participante.', 409);
  }
  const modelo = await recorrido(repo, id, { ...datos, id, guia, estado: 'PROGRAMADO', indice: 0 }, zonas);
  for (const miembro of modelo.miembros) {
    exigir(zonas.some(z => miembro.avatar.puedeAcceder(z)), 'El nuevo itinerario excluiría a un inscrito.', 409);
  }
  const valores = [texto(datos.nombre, 'Nombre'), modelo.tipo, guia, texto(datos.idioma, 'Idioma', 80),
    datos.fechaHora, datos.duracionMin, datos.cupo];
  if (previo) {
    await repo.sql('UPDATE recorridos SET nombre=?,tipo=?,guia=?,idioma=?,fechaHora=?,duracionMin=?,cupo=? WHERE id=?', [...valores, id]);
    await repo.sql('DELETE FROM itinerario WHERE recorrido=?', [id]);
  } else {
    await repo.sql(`INSERT INTO recorridos (id,nombre,tipo,guia,idioma,fechaHora,duracionMin,cupo,estado)
      VALUES (?,?,?,?,?,?,?,?,'PROGRAMADO')`, [id, ...valores]);
  }
  for (const [orden, z] of modelo.itinerario.entries()) {
    await repo.sql('INSERT INTO itinerario (recorrido,zona,orden) VALUES (?,?,?)', [id, z.clave, orden]);
  }
}

// alta/edición de cualquier catálogo
export async function guardarCatalogo(repo, actor, entidad, editado, datos, secreto = null) {
  opcion(entidad, entidades, 'Catálogo');
  const administrador = new Administrador(await fila(repo, 'usuarios', actor.id));
  return administrador.gestionarCatalogo(async () => {
    const id = editado ? clave(editado) : clave(datos.id || randomUUID());
    if (entidad === 'participantes') {
      const previo = editado ? (await verParticipantes(repo)).find(p => p.id === id) : null;
      exigir(!editado || previo, 'Participante no encontrado.', 404);
      const campos = {
        alias: typeof datos.nombre === 'string' ? datos.nombre.trim().slice(0, 20) : null, modelo3D: 'Explorador/a', color: 'Verde selva', subtitulos: true,
        ...previo, ...datos
      };
      await guardarParticipante(repo, id, campos, secreto, previo);
    } else if (entidad === 'avatares') {
      exigir(editado, 'Para crear un avatar, registra al participante en la pantalla Participantes.', 409);
      const previo = (await verParticipantes(repo)).find(p => p.avatarId === id);
      exigir(previo, 'Avatar no encontrado.', 404);
      exigir(datos.usuario === previo.id, 'El propietario del avatar es inmutable.', 409);
      const { alias, modelo3D, color, zona } = datos;
      await guardarParticipante(repo, previo.id, { ...previo, alias, modelo3D, color, zona }, null, previo);
    } else if (entidad === 'zonas') {
      const espacio = new ZonaArqueologica({ ...datos, id });
      let escena = opcional(datos.escena, 'Escena', 400) || null;
      if (escena) {
        try { escena = new URL(escena); } catch { exigir(false, 'URL de escena inválida.'); }
        exigir(['http:', 'https:'].includes(escena.protocol), 'La escena requiere una URL HTTP(S).');
        escena = texto(escena.href, 'Escena', 400);
      }
      if (editado) {
        const anclados = await repo.uno(`SELECT COUNT(*) AS incompatibles FROM avatares a JOIN roles r ON a.rol=r.id
          WHERE a.zona=? AND r.nivelAccesoMax < ?`, [id, ['PUBLICA', 'RESTRINGIDA', 'CERRADA'].indexOf(espacio.nivelAcceso)]);
        exigir(!anclados.incompatibles, 'El cambio es incompatible con la zona inicial de un avatar.', 409);
        const uso = await repo.uno(`SELECT COUNT(*) AS ocupacion,MIN(roles.nivelAccesoMax) AS minimo FROM inscripciones i JOIN recorridos r ON r.id=i.recorrido
          JOIN avatares a ON a.usuario=i.participante JOIN roles ON roles.id=a.rol
          WHERE i.zona=? AND i.activo AND r.estado='EN_CURSO'`, [id]);
        exigir(espacio.capacidad >= Number(uso.ocupacion) && (!uso.ocupacion || espacio.nivelAcceso === 'PUBLICA' ||
          (espacio.nivelAcceso === 'RESTRINGIDA' && uso.minimo === 1)), 'El cambio dejaría avatares fuera de la zona.', 409);
      }
      const valores = [espacio.nombre, opcional(datos.descripcion, 'Descripción', 500), espacio.nivelAcceso,
        espacio.capacidad, espacio.coordenadas.x, espacio.coordenadas.y, escena];
      if (editado) {
        await fila(repo, 'zonas', id);
        await repo.sql('UPDATE zonas SET nombre=?,descripcion=?,nivelAcceso=?,capacidad=?,x=?,y=?,escena=? WHERE id=?', [...valores, id]);
        if (espacio.nivelAcceso !== 'RESTRINGIDA') await repo.sql('UPDATE itinerario SET habilitada=FALSE WHERE zona=?', [id]);
      } else {
        await repo.sql('INSERT INTO zonas VALUES (?,?,?,?,?,?,?,?)', [id, ...valores]);
      }
    } else if (entidad === 'recorridos') {
      await guardarRecorrido(repo, id, datos, editado ? await fila(repo, 'recorridos', id) : null);
    } else if (entidad === 'servidores') {
      const servidor = administrador.registrarServidor(new Servidor({ ...datos, id }));
      const destino = await region(repo, datos.region);
      const respaldo = datos.respaldo ? clave(datos.respaldo) : null;
      exigir(respaldo !== id, 'El nodo de respaldo debe ser diferente.');
      const valores = [servidor.host, datos.region, servidor.capacidad, datos.estado, respaldo];
      if (editado) {
        const previo = await fila(repo, 'servidores', id);
        if (previo.region !== destino.region) {
          // mover un nodo de región: sale de la anterior (que debe conservar uno) y entra a la nueva
          (await region(repo, previo.region)).quitarServidor(id);
          destino.agregarServidor(servidor);
        }
        await repo.sql('UPDATE servidores SET host=?,region=?,capacidad=?,estado=?,respaldo=? WHERE id=?', [...valores, id]);
      } else {
        destino.agregarServidor(servidor);
        await repo.sql('INSERT INTO servidores VALUES (?,?,?,?,?,?)', [id, ...valores]);
      }
    } else if (entidad === 'regiones') {
      const nombre = texto(datos.nombre, 'Nombre');
      if (editado) {
        const nodos = await repo.sql('SELECT * FROM servidores WHERE region=?', [id]);
        const modelo = new ZonaGeografica(id, datos.huso, nodos.map(n => new Servidor(n)));
        await repo.sql('UPDATE regiones SET nombre=?,huso=? WHERE id=?', [nombre, modelo.husoHorario, id]);
      } else {
        exigir(datos.servidor && typeof datos.servidor === 'object', 'Una región nueva requiere un primer nodo.');
        const servidor = administrador.registrarServidor(new Servidor(datos.servidor));
        const modelo = new ZonaGeografica(id, datos.huso, [servidor]);
        await repo.sql('INSERT INTO regiones VALUES (?,?,?)', [id, nombre, modelo.husoHorario]);
        await repo.sql('INSERT INTO servidores VALUES (?,?,?,?,?,NULL)',
          [servidor.nodo, servidor.host, id, servidor.capacidad, datos.servidor.estado]);
      }
    }
    return { id };
  });
}

// baja con motivo (queda registrada en la tabla bajas)
export async function borrarCatalogo(repo, actor, entidad, id, motivo, revision) {
  opcion(entidad, entidades, 'Catálogo');
  const administrador = new Administrador(await fila(repo, 'usuarios', actor.id));
  return administrador.gestionarCatalogo(async () => {
    if (entidad === 'participantes') {
      const cuenta = await participante(repo, id);
      await repo.sql(`UPDATE usuarios SET estadoCuenta='SUSPENDIDA' WHERE id=?`, [cuenta.id]);
      await repo.sql('DELETE FROM accesos WHERE usuario=?', [id]);
    } else if (entidad === 'avatares') {
      const previo = await fila(repo, 'avatares', id);
      // El reemplazo mantiene la cardinalidad unitaria entre participante y avatar.
      const nuevo = new Avatar({ id: randomUUID(), alias: 'Avatar-' + previo.usuario.slice(0, 8), modelo3D: 'Explorador/a',
        rol: await rol(repo, previo.rol) });
      await repo.sql('UPDATE avatares SET id=?,alias=?,modelo3D=?,color=?,zona=NULL WHERE id=?',
        [nuevo.id, nuevo.alias, nuevo.modelo3D, 'Verde selva', id]);
    } else if (entidad === 'regiones') {
      await fila(repo, 'regiones', id);
      await repo.sql('UPDATE servidores SET respaldo=NULL WHERE respaldo IN (SELECT id FROM (SELECT id FROM servidores WHERE region=?) AS regionales)', [id]);
      await repo.sql('DELETE FROM servidores WHERE region=?', [id]);
      await repo.sql('DELETE FROM regiones WHERE id=?', [id]);
    } else {
      const registro = await fila(repo, entidad, id);
      if (entidad === 'servidores') (await region(repo, registro.region)).quitarServidor(id);
      if (entidad === 'recorridos') {
        const inscrito = await repo.uno('SELECT participante FROM inscripciones WHERE recorrido=? LIMIT 1', [id]);
        exigir(registro.estado === 'PROGRAMADO' && !inscrito, 'El recorrido tiene reservas o historial.', 409);
      }
      await repo.sql(`DELETE FROM ${entidad} WHERE id=?`, [id]);
    }
    await repo.sql('INSERT INTO bajas (revision,administrador,entidad,clave,motivo) VALUES (?,?,?,?,?)',
      [revision, administrador.id, entidad, id, texto(motivo, 'Motivo', 160)]);
    return { id };
  });
}
