// Visor compartido. Socket.IO avisa; AJAX obtiene la instantánea o aplica la operación.
(() => {
  const { api, el, iniciar, conCarga, aviso, rotulos, etiqueta, selector, abrirVisor } = window.chichen;
  // colores de los avatares
  const paleta = { 'Verde selva': '#2f6b4f', Ocre: '#a65e12', Jade: '#187977', Rojo: '#a73328' };
  // mapa svg del visor
  const svg = document.querySelector('.visor svg');
  const espacioSVG = 'http://www.w3.org/2000/svg';
  // id del recorrido desde la url
  const id = new URLSearchParams(location.search).get('id');
  const ruta = '/recorridos/' + encodeURIComponent(id ?? '');
  let vista;
  let unido = false;
  let siguiendo = false;
  let zoom = false;
  let subtitulos = true;
  let latencia = null;
  let refrescando = false;
  let pendiente = false;
  // reloj de Lamport del cliente
  let reloj = 0;
  // regla de recepción: max(local, remoto) + 1
  function recibirReloj(remoto) {
    if (Number.isSafeInteger(remoto)) reloj = Math.max(reloj, remoto) + 1;
    $('#reloj-visor').text(reloj);
  }

  // crea un elemento svg
  function nodoSVG(tipo, atributos, texto) {
    const nodo = document.createElementNS(espacioSVG, tipo);
    Object.entries(atributos).forEach(([k, v]) => nodo.setAttribute(k, v));
    if (texto) nodo.textContent = texto;
    return nodo;
  }

  // coordenadas de la zona en el mapa
  const posicion = z => ({ x: 38 + z.x * 1.31, y: 56 + z.y * 1.07 });

  // acerca el mapa a la zona del guía o la propia
  function actualizarZoom() {
    const objetivo = vista.zonas.find(z => z.id === (siguiendo ? vista.recorrido.zonaGrupo : vista.perfil.zona));
    if (!zoom || !objetivo) return svg.setAttribute('viewBox', '0 0 760 440');
    const { x, y } = posicion(objetivo);
    svg.setAttribute('viewBox', `${Math.max(0, Math.min(300, x - 230))} ${Math.max(0, Math.min(174, y - 133))} 460 266`);
  }

  // dibuja ruta, zonas y avatares
  function pintarMapa() {
    const actual = vista.recorrido.indice;
    const g = document.getElementById('mapa-dinamico');
    g.replaceChildren();
    for (const [i, z] of vista.zonas.entries()) {
      if (!i) continue;
      const a = posicion(vista.zonas[i - 1]);
      const b = posicion(z);
      g.append(nodoSVG('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#cbb994',
        'stroke-width': 10, 'stroke-linecap': 'round' }));
      if (i <= actual && vista.recorrido.estado !== 'PROGRAMADO') {
        g.append(nodoSVG('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#c8862a',
          'stroke-width': 4, 'stroke-dasharray': '8 6' }));
      }
    }
    for (const [i, z] of vista.zonas.entries()) {
      const { x, y } = posicion(z);
      const activa = i === actual && vista.recorrido.estado !== 'PROGRAMADO';
      g.append(nodoSVG('rect', { x: x - 32, y: y - 23, width: 64, height: 46, rx: 6,
        fill: z.accesible ? activa ? '#e6b060' : '#efe5cf' : 'url(#rayas)',
        stroke: activa ? '#a65e12' : '#8a7a5a', 'stroke-width': activa ? 4 : 2 }));
      g.append(nodoSVG('text', { x, y: y + 40, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 600 },
        z.nombre + (z.accesible ? '' : ' · Bloqueada')));
      const avatares = vista.participantes.filter(p => p.zona === z.id && p.conexion !== 'DESCONECTADO');
      for (const [j, p] of avatares.entries()) {
        const ax = x + (j % 6 - (Math.min(6, avatares.length) - 1) / 2) * 22;
        const ay = y - 32 - Math.floor(j / 6) * 18;
        const iniciales = p.alias.slice(0, 2).toUpperCase();
        const circulo = nodoSVG('circle', { cx: ax, cy: ay, r: 10, fill: paleta[p.color] || paleta['Verde selva'], stroke: '#fff' });
        circulo.append(nodoSVG('title', {}, p.alias));
        g.append(circulo, nodoSVG('text', { class: 'inicial', x: ax, y: ay + 3.5, 'text-anchor': 'middle',
          'font-size': 9, fill: '#fff' }, iniciales));
      }
    }
    actualizarZoom();
  }

  // descripción de la zona actual
  function narracionActual() {
    return vista.zonas.find(z => z.id === vista.perfil.zona)?.descripcion || '';
  }

  // subtítulos y botón de narración
  function mostrarNarracion() {
    $('#narracion').text(subtitulos ? narracionActual() : '');
    $('#subtitulos').text('Subtítulos · ' + (subtitulos ? 'sí' : 'no')).attr('aria-pressed', subtitulos);
    $('#narrar').prop('disabled', !('speechSynthesis' in window) || !narracionActual());
  }

  // cronómetro del recorrido
  function actualizarReloj() {
    if (!vista) return;
    const { inicio, fin, duracionMin } = vista.recorrido;
    const parsear = s => new Date(s.replace(' ', 'T') + 'Z').getTime();
    const segundos = inicio ? Math.max(0, Math.floor(((fin ? parsear(fin) : Date.now()) - parsear(inicio)) / 1000)) : 0;
    $('#tiempo-visor').text(Math.floor(segundos / 60) + ':' + String(segundos % 60).padStart(2, '0') + ' / ' + duracionMin + ':00');
  }

  // manda una acción al servidor por AJAX
  async function accion(datos) {
    if (!unido) throw new Error('Espera a que el visor se reconecte.');
    // enviar es un evento: se incrementa el reloj y se manda con la acción
    reloj += 1;
    const respuesta = await api(ruta + '/acciones', 'POST', { ...datos, lamport: reloj });
    // la respuesta del nodo también cuenta como mensaje recibido
    recibirReloj(respuesta.lamport);
    await refrescar();
  }

  // botón que dispara una acción
  function botonAccion(rotulo, datos, primario = false) {
    const boton = el('button', 'btn btn-chico ' + (primario ? 'btn-primario' : 'btn-secundario'), rotulo);
    boton.type = 'button';
    boton.disabled = !unido;
    boton.addEventListener('click', () => conCarga(boton, () => accion(datos)));
    return boton;
  }

  // pinta toda la vista con la instantánea actual
  function renderizar() {
    const { recorrido, participantes, zonas, perfil, mensajes } = vista;
    const guia = recorrido.guia === perfil.usuario;
    const dirige = guia || recorrido.tipo === 'INDIVIDUAL';
    const enCurso = recorrido.estado === 'EN_CURSO';
    const actual = zonas[recorrido.indice];
    recorrido.zonaGrupo = actual.id;
    const propia = zonas.find(z => z.id === perfil.zona);
    const yo = participantes.find(p => p.id === perfil.usuario);
    const siguiente = zonas[recorrido.indice + 1];
    $('.recorrido').prop('hidden', false);
    $('.seccion-titulo h1').text(recorrido.nombre);
    $('.seccion-titulo p').text(rotulos[recorrido.tipo] + ' · ' + rotulos[recorrido.estado]);
    $('.seccion-titulo > .etiqueta').replaceWith(etiqueta(perfil.rol));
    $('#estado-visor').text(unido ? 'Conectado' + (yo?.nodo ? ' · ' + yo.nodo : '') : 'Reconectando');
    $('#latencia-visor').text(latencia === null ? '—' : latencia + ' ms');
    $('#zona-visor').text(propia?.nombre ?? (recorrido.inicio ? 'Fuera de la zona del grupo' : 'Por iniciar'));
    $('.lista-participantes').closest('.panel').find('h2').text('Participantes · ' + participantes.filter(p => p.id !== recorrido.guia).length + ' / ' + recorrido.cupo);
    const lista = document.querySelector('.lista-participantes');
    lista.replaceChildren();
    for (const p of participantes) {
      const item = el('li');
      const icono = el('span', 'avatar av-1', p.alias.slice(0, 2).toUpperCase());
      icono.style.background = paleta[p.color] || paleta['Verde selva'];
      const detalle = el('div');
      detalle.append(el('div', 'nombre', p.alias + (p.id === perfil.usuario ? ' (tú)' : '')),
        el('div', 'detalle', [p.pais, p.nodo, rotulos[p.conexion]].filter(Boolean).join(' · ')));
      item.append(icono, detalle, etiqueta(p.rol));
      if (guia && enCurso && p.id !== perfil.usuario) {
        item.append(botonAccion(p.silenciado ? 'Reactivar chat' : 'Silenciar', {
          tipo: 'MODERAR', participante: p.id, silenciado: !p.silenciado
        }));
      }
      lista.append(item);
    }
    const itinerario = document.querySelector('.itinerario');
    itinerario.replaceChildren();
    for (const [i, z] of zonas.entries()) {
      const clase = !z.accesible ? 'bloqueado' : recorrido.inicio && i === recorrido.indice ? 'actual'
        : i < recorrido.indice ? 'hecho' : '';
      const item = el('li', clase);
      item.append(el('span', 'estado'), z.nombre + (!z.accesible ? ' · acceso restringido' : ''));
      itinerario.append(item);
    }
    const chat = document.querySelector('.chat');
    const ultima = chat.lastElementChild?.dataset.revision;
    if (String(mensajes.at(-1)?.revision ?? '') !== (ultima ?? '')) {
      const fondo = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
      chat.replaceChildren();
      for (const m of mensajes) {
        const div = el('div', 'msg' + (m.tipo === 'GESTO' ? ' sistema' : m.participante === recorrido.guia ? ' guia' : ''));
        div.dataset.revision = m.revision;
        // la marca (L, nodo) queda en el tooltip del mensaje
        div.title = 'L=' + m.lamport + (m.nodo ? ' · ' + m.nodo : '');
        div.append(el('b', '', m.alias + ' · '), m.mensaje);
        chat.append(div);
      }
      if (fondo) chat.scrollTop = chat.scrollHeight;
    }
    $('.chat-form input,.chat-form button,#gesto').prop('disabled', !unido || !enCurso || Boolean(yo?.silenciado));
    $('#seguir').prop('hidden', dirige);
    $('#salir-enlace').prop('hidden', guia && recorrido.estado !== 'FINALIZADO');
    $('#calificar-campo').prop('hidden', !recorrido.guia || guia || recorrido.estado !== 'FINALIZADO' || Boolean(perfil.voto));
    const direccion = document.getElementById('direccion');
    direccion.replaceChildren();
    if (dirige && recorrido.estado === 'PROGRAMADO') {
      direccion.append(botonAccion('Iniciar recorrido', { tipo: 'INICIAR' }, true));
    }
    if (dirige && enCurso) {
      if (siguiente?.nivelAcceso === 'RESTRINGIDA' && guia && !siguiente.habilitada) {
        direccion.append(botonAccion('Habilitar ' + siguiente.nombre, { tipo: 'HABILITAR', zona: siguiente.id }));
      } else if (siguiente) {
        direccion.append(botonAccion('Avanzar a ' + siguiente.nombre, { tipo: 'MOVER', zona: siguiente.id }, true));
      }
      direccion.append(botonAccion('Finalizar recorrido', { tipo: 'FINALIZAR' }));
    }
    pintarMapa();
    mostrarNarracion();
    actualizarReloj();
  }

  // pide la instantánea; si llegan varios avisos juntos solo hace una petición más
  async function refrescar() {
    pendiente = true;
    if (refrescando) return;
    refrescando = true;
    try {
      while (pendiente) {
        pendiente = false;
        const nueva = await api(ruta);
        if (!vista) subtitulos = Boolean(nueva.perfil.subtitulos);
        if (!vista || nueva.revision >= vista.revision) { vista = nueva; renderizar(); }
      }
    } finally { refrescando = false; }
  }

  iniciar(async usuario => {
    if (!usuario || usuario.tipo === 'ADMIN') {
      aviso('Inicia sesión como participante para entrar a un recorrido.');
      return;
    }
    const { recorridos } = await api('/catalogo');
    const propios = recorridos.filter(r => r.propio);
    selector('mi-recorrido', propios.map(r => [r.id, r.nombre]), 'Selecciona una reserva');
    $('#mi-recorrido').on('change', ev => {
      if (ev.currentTarget.value) location.assign(abrirVisor(ev.currentTarget.value));
    });
    if (!id) {
      if (propios.length === 1) location.replace(abrirVisor(propios[0].id));
      else if (!propios.length) aviso('Aún no tienes reservas. Elige un recorrido desde el catálogo.');
      return;
    }
    $('#mi-recorrido').val(id);
    await refrescar();

    // socket.io: primero websocket y si no se puede long polling
    const socket = io({ transports: ['websocket', 'polling'] });
    const actualizar = () => refrescar().catch(error => aviso(error.message, 'alerta'));
    // al conectar (o reconectar) entra a la sala
    socket.on('connect', () => {
      socket.timeout(6000).emit('recorrido:entrar', id, (error, respuesta) => {
        if (error || !respuesta?.ok) {
          aviso(respuesta?.mensaje || 'El servidor tardó en abrir el recorrido.', 'alerta');
          return;
        }
        unido = true;
        aviso();
        actualizar();
      });
    });
    // se cayó: se desactivan los botones
    socket.on('disconnect', motivo => {
      unido = false;
      renderizar();
      if (motivo === 'io server disconnect') setTimeout(() => socket.connect(), 1000);
    });
    // error al conectar
    socket.on('connect_error', error => aviso(error.message, 'alerta'));
    // aviso de cambio: se ajusta el reloj y se pide la instantánea nueva
    socket.on('recorrido:cambio', notificacion => {
      if (notificacion.id !== id) return;
      if (notificacion.lamport) recibirReloj(notificacion.lamport);
      actualizar();
    });
    // cada 4 s mide la latencia con un ack
    setInterval(() => {
      actualizarReloj();
      if (!unido) return;
      const inicio = performance.now();
      socket.timeout(3000).emit('sesion:latencia', latencia, error => {
        if (!error) {
          latencia = Math.min(60000, Math.round(performance.now() - inicio));
          $('#latencia-visor').text(latencia + ' ms');
        }
      });
    }, 4000);

    // seguir al guía con zoom
    $('#seguir').on('click', ev => {
      siguiendo = !siguiendo;
      zoom = siguiendo;
      $(ev.currentTarget).text(siguiendo ? 'Dejar de seguir' : 'Seguir al guía').attr('aria-pressed', siguiendo);
      $('#ampliar').text(zoom ? 'Ver mapa completo' : 'Ampliar mapa');
      actualizarZoom();
    });
    // zoom manual
    $('#ampliar').on('click', ev => {
      zoom = !zoom;
      $(ev.currentTarget).text(zoom ? 'Ver mapa completo' : 'Ampliar mapa');
      actualizarZoom();
    });
    // prender/apagar subtítulos
    $('#subtitulos').on('click', () => { subtitulos = !subtitulos; mostrarNarracion(); });
    // lee la descripción con la voz del navegador
    $('#narrar').on('click', () => {
      const narracion = new SpeechSynthesisUtterance(narracionActual());
      narracion.lang = 'es-MX';
      speechSynthesis.cancel();
      speechSynthesis.speak(narracion);
    });
    // levantar la mano
    $('#gesto').on('click', ev => conCarga(ev.currentTarget, () => accion({ tipo: 'GESTO' })));
    // mandar mensaje al chat
    $('.chat-form').on('submit', ev => {
      ev.preventDefault();
      conCarga(ev.originalEvent.submitter, async () => {
        await accion({ tipo: 'CHAT', mensaje: $('#mensaje').val() });
        $('#mensaje').val('').trigger('focus');
      });
    });
    // salir (y calificar si ya terminó)
    $('#salir-confirmar').on('click', ev => conCarga(ev.currentTarget, async () => {
      $('#error-salida').text('');
      try {
        const valor = $('#calificar-campo').prop('hidden') ? '' : $('#valor').val();
        if (valor) await api(ruta + '/calificaciones', 'POST', { valor: Number(valor), comentario: $('#comentario').val() });
        if (vista.recorrido.guia !== vista.perfil.usuario) await api(ruta + '/reservas', 'DELETE', {});
        socket.disconnect();
        location.assign('/estadisticas.html');
      } catch (error) {
        $('#error-salida').text(error.message);
        throw error;
      }
    }));
  });
})();
