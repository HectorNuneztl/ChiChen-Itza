// Formularios ABMC, catálogos y filtros en las interfaces administrativas.
(() => {
  const { api, el, iniciar, selector, etiqueta, conCarga, aviso, fechaLocal } = window.chichen;
  // qué catálogo maneja esta página
  const entidad = document.body.dataset.entidad;
  const val = id => $('#' + id).val();
  const num = id => val(id) === '' ? null : Number(val(id));
  const estado = valores => valores.map(v => [v, window.chichen.rotulos[v]]);
  const opciones = (items, campo = 'nombre') => items.map(i => [i.id, i[campo] ?? i.id]);
  let datos;
  let editando = null;
  let baja = null;
  let orden = [];

  // por catálogo: campos del form, columnas de la tabla y filtros
  const esquemas = {
    participantes: {
      campos: { 'p-id': 'id', 'p-nombre': 'nombre', 'p-correo': 'correo', 'p-pais': 'pais', 'p-zona': 'region',
        'p-estado': 'estadoCuenta', 'p-rol': 'rol', 'p-cert': 'certificacion', 'p-max': 'maxGrupo', 'p-zonas': 'especialidades',
        'p-idioma': 'idioma' },
      valores: () => ({ password: val('p-password'), idiomas: val('p-idiomas').split(',').map(s => s.trim()).filter(Boolean), maxGrupo: num('p-max') }),
      fila: p => [p.id, p.nombre, etiqueta(p.rol), nombre('regiones', p.region), Number(p.reputacion).toFixed(1), etiqueta(p.estadoCuenta)],
      filtro: p => (!val('f-rol') || p.rol === val('f-rol')) && (!val('f-zona') || p.region === val('f-zona'))
        && contiene(p.nombre + ' ' + p.correo, val('f-buscar'))
    },
    avatares: {
      campos: { 'a-id': 'id', 'a-dueno': 'usuario', 'a-alias': 'alias', 'a-modelo': 'modelo3D', 'a-rol': 'rol',
        'a-zona': 'zona', 'a-color': 'color' },
      valores: () => ({ zona: val('a-zona') || null }),
      fila: a => [a.alias, a.nombre, etiqueta(a.rol), nombre('zonas', a.zona), a.nodo, etiqueta(a.conexion)],
      filtro: a => (!val('fa-estado') || a.conexion === val('fa-estado')) && contiene(a.alias, val('fa-buscar'))
    },
    zonas: {
      campos: { 'z-id': 'id', 'z-nombre': 'nombre', 'z-desc': 'descripcion', 'z-acceso': 'nivelAcceso',
        'z-cap': 'capacidad', 'z-modelo': 'escena' },
      valores: () => {
        const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(val('z-coord'));
        if (!m) throw new Error('Indica las coordenadas como x, y.');
        return { capacidad: num('z-cap'), x: Number(m[1]), y: Number(m[2]) };
      },
      fila: z => [z.id, z.nombre, etiqueta(z.nivelAcceso), z.capacidad, z.ocupacion]
    },
    regiones: {
      campos: { 'g-id': 'id', 'g-nombre': 'nombre', 'g-huso': 'huso' },
      valores: () => ({ servidor: { id: val('g-servidor'), host: val('g-host'), capacidad: num('g-cap'), estado: 'ACTIVO' } }),
      fila: g => [g.id, g.nombre, g.huso, datos.servidores.filter(s => s.region === g.id).length]
    },
    recorridos: {
      campos: { 'r-nombre': 'nombre', 'r-tipo': 'tipo', 'r-guia': 'guia', 'r-idioma': 'idioma' },
      valores: () => ({
        guia: val('r-tipo') === 'GRUPAL' ? val('r-guia') : null, zonas: orden, cupo: num('r-cupo'),
        duracionMin: num('r-dur'), fechaHora: val('r-fecha') + ' ' + val('r-hora') + ':00'
      }),
      fila: r => [r.id, r.nombre, nombre('participantes', r.guia), fechaLocal(r.fechaHora), r.inscritos + ' / ' + r.cupo, etiqueta(r.estado)],
      filtro: r => (!val('fr-fecha') || r.fechaHora.slice(0, 10) === val('fr-fecha'))
        && (!val('fr-estado') || r.estado === val('fr-estado')),
      editable: r => r.estado === 'PROGRAMADO'
    },
    servidores: {
      campos: { 's-id': 'id', 's-host': 'host', 's-region': 'region', 's-estado': 'estado', 's-respaldo': 'respaldo' },
      valores: () => ({ capacidad: num('s-cap'), respaldo: val('s-respaldo') || null }),
      fila: s => [s.id, nombre('regiones', s.region), s.conectados + ' / ' + s.capacidad,
        Math.round(100 * s.conectados / s.capacidad) + '%', s.respaldo, etiqueta(s.estado)]
    }
  };

  const esquema = esquemas[entidad];
  // nombre de un registro por id
  function nombre(tabla, id) { return datos[tabla].find(x => x.id === id)?.nombre ?? '—'; }
  // búsqueda sin importar mayúsculas
  function contiene(texto, busqueda) { return texto.toLocaleLowerCase().includes((busqueda ?? '').trim().toLocaleLowerCase()); }

  // llena los selects con los catálogos
  function cargarSelectores() {
    const regiones = opciones(datos.regiones);
    const zonas = opciones(datos.zonas);
    const roles = opciones(datos.roles);
    selector('p-rol', roles);
    selector('a-rol', roles);
    selector('f-rol', roles, 'Todos');
    selector('p-zona', regiones);
    selector('f-zona', regiones, 'Todas');
    selector('s-region', regiones);
    selector('p-pais', ['México', 'Estados Unidos', 'España', 'Argentina', 'Japón', 'Otro'].map(p => [p, p]));
    selector('p-zonas', zonas);
    selector('p-estado', estado(['ACTIVA', 'SUSPENDIDA']));
    selector('a-dueno', opciones(datos.participantes), 'Selecciona desde la tabla');
    selector('a-zona', zonas, 'Sin zona asignada');
    selector('fa-estado', estado(['EN_LINEA', 'RECONECTANDO', 'DESCONECTADO']), 'Todos');
    selector('z-acceso', estado(['PUBLICA', 'RESTRINGIDA', 'CERRADA']));
    selector('r-tipo', estado(['GRUPAL', 'INDIVIDUAL']));
    selector('r-guia', opciones(datos.participantes.filter(p => p.tipo === 'GUIA')), 'Selecciona un guía');
    selector('r-zonas', zonas);
    selector('fr-estado', estado(['PROGRAMADO', 'EN_CURSO', 'FINALIZADO']), 'Todos');
    selector('s-estado', estado(['ACTIVO', 'MANTENIMIENTO', 'INACTIVO']));
    selector('s-respaldo', opciones(datos.servidores), 'Sin respaldo');
  }

  // muestra u oculta campos según rol o tipo
  function efectosDelFormulario() {
    const guia = val('p-rol') === 'guia';
    $('#p-cert,#p-idiomas,#p-max,#p-zonas').prop('disabled', !guia).prop('required', guia);
    $('#p-password').prop('required', entidad === 'participantes' && !editando);
    $('#a-dueno').prop('disabled', true);
    if (entidad === 'avatares') $('#formulario button[type=submit]').prop('disabled', !editando);
    const individual = val('r-tipo') === 'INDIVIDUAL';
    $('#r-guia').prop('disabled', individual).prop('required', !individual);
    $('#r-cupo').prop('readOnly', individual);
    if (individual) $('#r-cupo').val(1);
    $('#g-nodo').prop('disabled', Boolean(editando)).prop('hidden', Boolean(editando));
    const permitidos = new Set(datos.rolPermisos.filter(p => p.rol === val('a-rol')).map(p => p.permiso));
    $('#formulario input[type=checkbox]').each((i, c) => {
      c.checked = permitidos.has(['mover', 'chat', 'restringida', 'guiar', 'calificar', 'moderar'][i]);
    });
  }

  // deja el formulario en modo alta
  function limpiar() {
    editando = null;
    orden = [];
    const formulario = document.getElementById('formulario');
    $(formulario).find('input,textarea').val('');
    $(formulario).find('select').each((i, n) => { n.selectedIndex = n.multiple ? -1 : 0; });
    $('#p-rol').val('visitante');
    $('#p-zona').val(datos.regiones.some(r => r.id === 'mx') ? 'mx' : datos.regiones[0]?.id);
    $('#p-max,#r-cupo').val(20);
    $('#r-dur').val(60);
    $('#z-cap').val(20);
    $('#s-cap,#g-cap').val(100);
    $('#r-hora').val('19:00');
    $('#s-id,#g-id,#z-id').prop('readOnly', false);
    describirOrden();
    efectosDelFormulario();
  }

  // muestra el orden elegido del itinerario
  function describirOrden() {
    $('#r-zonas').prev('.ayuda').text(orden.length
      ? orden.map(id => nombre('zonas', id)).join(' → ')
      : 'Selecciona las paradas en el orden de visita.');
  }

  // carga un registro en el formulario
  function editar(item) {
    limpiar();
    editando = item.id;
    for (const [id, campo] of Object.entries(esquema.campos)) {
      $('#' + id).val(item[campo] ?? '');
    }
    $('#s-id,#g-id,#z-id').prop('readOnly', true);
    if (entidad === 'participantes') $('#p-idiomas').val(item.idiomas?.join(', ') ?? '');
    if (entidad === 'recorridos') {
      $('#r-fecha').val(item.fechaHora.slice(0, 10));
      $('#r-hora').val(item.fechaHora.slice(11, 16));
      $('#r-dur').val(item.duracionMin);
      $('#r-cupo').val(item.cupo);
      orden = [...item.zonas];
      $('#r-zonas').val(orden);
      describirOrden();
    }
    if (entidad === 'zonas') $('#z-coord').val(item.x + ', ' + item.y);
    if (entidad === 'servidores') $('#s-cap').val(item.capacidad);
    efectosDelFormulario();
  }

  // prepara el diálogo de baja
  function elegirBaja(item) {
    baja = item;
    $('#error-baja').text('');
    const mensajes = { participantes: 'Suspender cuenta', avatares: 'Reemplazar avatar',
      regiones: 'Eliminar región y sus nodos' };
    $('#baja-registro').text((mensajes[entidad] ?? 'Eliminar registro') + ' · ' + (item.nombre ?? item.alias ?? item.id));
    $('#confirmar-baja').prop('disabled', false);
  }

  // tabla de consulta con filtros
  function renderizar() {
    const cuerpo = document.querySelector('#consulta tbody');
    cuerpo.replaceChildren();
    const registros = datos[entidad].filter(esquema.filtro ?? (() => true));
    for (const item of registros) {
      const tr = el('tr');
      for (const campo of esquema.fila(item)) {
        const celda = el('td');
        celda.append(campo ?? '—');
        tr.append(celda);
      }
      const acciones = el('td', 'acciones');
      if (!esquema.editable || esquema.editable(item)) {
        const edicion = el('a', 'btn btn-secundario btn-chico', 'Editar');
        edicion.href = '#formulario';
        edicion.addEventListener('click', () => editar(item));
        const eliminar = el('a', 'btn btn-peligro btn-chico', 'Baja');
        eliminar.href = '#baja';
        eliminar.addEventListener('click', () => elegirBaja(item));
        acciones.append(edicion, eliminar);
      }
      tr.append(acciones);
      cuerpo.append(tr);
    }
    if (!registros.length) {
      const tr = el('tr');
      const td = el('td', '', 'No hay registros para esta consulta.');
      td.colSpan = cuerpo.closest('table').tHead.rows[0].cells.length;
      tr.append(td);
      cuerpo.append(tr);
    }
    if (entidad === 'avatares') {
      const matriz = document.querySelector('section:not(#consulta) tbody');
      matriz.replaceChildren();
      for (const permiso of datos.permisos) {
        const tr = el('tr');
        tr.append(el('td', '', permiso.descripcion));
        for (const id of ['visitante', 'estudiante', 'investigador', 'guia']) {
          tr.append(el('td', '', datos.rolPermisos.some(p => p.rol === id && p.permiso === permiso.id) ? 'Sí' : '—'));
        }
        matriz.append(tr);
      }
    }
    if (entidad === 'servidores') {
      const ocupados = datos.servidores.filter(s => s.conectados / s.capacidad >= 0.8);
      $('#carga-nodos').text(ocupados.length
        ? 'Nodos con al menos 80 % de ocupación · ' + ocupados.map(s => s.id).join(', ')
        : 'Nodos regionales administrados por el servicio de recorridos.');
    }
  }

  // vuelve a pedir todo por AJAX
  async function recargar() {
    datos = await api('/admin/catalogos');
    cargarSelectores();
    limpiar();
    renderizar();
  }

  iniciar(async usuario => {
    const contenido = document.querySelector('.admin-lateral').nextElementSibling;
    if (usuario?.tipo !== 'ADMIN') {
      contenido.querySelectorAll('form,#consulta,.pestanas,.modal,section').forEach(n => { n.hidden = true; });
      aviso(usuario ? 'Tu cuenta no tiene acceso a la administración.' : 'Inicia sesión con una cuenta de administración.');
      return;
    }
    await recargar();
    $('#fr-fecha').val('');
    renderizar();
    $('#p-rol,#r-tipo').on('change', efectosDelFormulario);
    $('#r-zonas').on('change', () => {
      const selección = val('r-zonas');
      orden = [...orden.filter(id => selección.includes(id)), ...selección.filter(id => !orden.includes(id))];
      describirOrden();
    });
    $('#formulario').on('reset', ev => { ev.preventDefault(); limpiar(); aviso(); });
    $('#consulta form').on('submit', ev => { ev.preventDefault(); renderizar(); });
    $('.pestanas a[href="#baja"]').on('click', () => {
      if (!baja) {
        $('#baja-registro').text('Selecciona el registro desde la tabla de consulta.');
        $('#confirmar-baja').prop('disabled', true);
      }
    });
    $('#baja a').on('click', () => { baja = null; });
    const url = '/admin/' + entidad;
    // guardar: POST si es alta, PATCH si es edición
    $('#formulario').on('submit', ev => {
      ev.preventDefault();
      conCarga(ev.originalEvent.submitter, async () => {
        const valores = Object.fromEntries(Object.entries(esquema.campos).map(([id, campo]) => [campo, val(id)]));
        await api(url + (editando ? '/' + encodeURIComponent(editando) : ''), editando ? 'PATCH' : 'POST',
          { ...valores, ...esquema.valores() });
        await recargar();
        aviso('Cambios guardados.');
      }).then(efectosDelFormulario);
    });
    // confirmar baja con motivo
    $('#confirmar-baja').on('click', ev => {
      if (!baja) return;
      $('#error-baja').text('');
      conCarga(ev.currentTarget, async () => {
        try {
          await api(url + '/' + encodeURIComponent(baja.id), 'DELETE', { motivo: val('motivo') });
          baja = null;
          history.replaceState(null, '', location.pathname + '#consulta');
          await recargar();
          aviso('Baja registrada.');
        } catch (error) {
          $('#error-baja').text(error.message);
          throw error;
        }
      }).then(() => { if (!baja) $('#confirmar-baja').prop('disabled', true); });
    });
  });
})();
