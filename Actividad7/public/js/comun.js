// Cliente AJAX, mensajes accesibles y sesión compartida entre páginas.
(() => {
  'use strict';

  /** Resuelve el cuerpo de éxito y convierte los errores HTTP en mensajes para el usuario. */
  async function api(ruta, metodo = 'GET', datos = undefined) {
    try {
      const respuesta = await $.ajax({
        url: '/api' + ruta, method: metodo, dataType: 'json',
        ...(datos === undefined ? {} : { contentType: 'application/json', data: JSON.stringify(datos) })
      });
      return respuesta.datos;
    } catch (error) {
      const mensaje = new Error(error.responseJSON?.error?.mensaje || 'No se pudo comunicar con el servidor.');
      mensaje.estado = error.status;
      throw mensaje;
    }
  }

  // crea un elemento con clase y texto (sin innerHTML)
  const el = (tag, clase, contenido) => {
    const nodo = document.createElement(tag);
    if (clase) nodo.className = clase;
    if (contenido !== undefined) nodo.textContent = contenido;
    return nodo;
  };
  // contenedor principal de la página
  const principal = () => document.querySelector('main > .contenedor');
  // textos bonitos para los valores del sistema
  const rotulos = {
    PUBLICA: 'Pública', RESTRINGIDA: 'Restringida', CERRADA: 'Cerrada',
    EN_LINEA: 'En línea', RECONECTANDO: 'Reconectando', DESCONECTADO: 'Desconectado',
    ACTIVA: 'Activa', SUSPENDIDA: 'Suspendida', ACTIVO: 'Activo', MANTENIMIENTO: 'En mantenimiento', INACTIVO: 'Inactivo',
    PROGRAMADO: 'Programado', EN_CURSO: 'En curso', FINALIZADO: 'Finalizado',
    INDIVIDUAL: 'Individual', GRUPAL: 'Grupal', guia: 'Guía de turista', visitante: 'Visitante',
    estudiante: 'Estudiante', investigador: 'Investigador'
  };

  // muestra un mensaje arriba de la página
  function aviso(mensaje = '', tipo = 'info') {
    const area = document.getElementById('estado-api');
    area.className = 'aviso aviso-' + tipo;
    area.textContent = mensaje;
    area.hidden = !mensaje;
  }

  // desactiva el botón mientras corre la operación y muestra errores
  async function conCarga(boton, operacion) {
    if (boton) { boton.disabled = true; boton.setAttribute('aria-busy', 'true'); }
    aviso();
    try { return await operacion(); }
    catch (error) { aviso(error.message, 'alerta'); }
    finally {
      if (boton?.isConnected) { boton.disabled = false; boton.removeAttribute('aria-busy'); }
    }
  }

  // panel de sesión: nombre y salir, o formulario de login
  function mostrarSesion(usuario) {
    const panel = document.getElementById('sesion-panel');
    panel.replaceChildren();
    if (usuario) {
      panel.open = false;
      const resumen = el('summary', '', usuario.nombre + (usuario.tipo === 'ADMIN' ? ' · Administración' : ''));
      const salir = el('button', 'btn btn-secundario btn-chico', 'Cerrar sesión');
      salir.type = 'button';
      salir.addEventListener('click', () => conCarga(salir, async () => {
        await api('/sesion', 'DELETE', {});
        location.reload();
      }));
      panel.append(resumen, salir);
      return;
    }
    panel.append(el('summary', '', 'Iniciar sesión'));
    panel.open = document.body.hasAttribute('data-entidad');
    const form = el('form', 'formulario');
    const campos = el('div', 'campos');
    for (const [id, tipo, etiqueta, autocomplete] of [
      ['sesion-correo', 'email', 'Correo electrónico', 'username'],
      ['sesion-password', 'password', 'Contraseña', 'current-password']
    ]) {
      const campo = el('div', 'campo');
      const label = el('label', '', etiqueta);
      label.htmlFor = id;
      const input = el('input');
      Object.assign(input, { id, type: tipo, required: true, autocomplete });
      campo.append(label, input);
      campos.append(campo);
    }
    const boton = el('button', 'btn btn-primario btn-chico', 'Entrar');
    form.append(campos, boton);
    form.addEventListener('submit', ev => {
      ev.preventDefault();
      conCarga(boton, async () => {
        await api('/sesion', 'POST', { correo: $('#sesion-correo').val(), password: $('#sesion-password').val() });
        location.reload();
      });
    });
    panel.append(form);
  }

  // llena un <select> con opciones
  function selector(id, opciones, inicial = null) {
    const select = document.getElementById(id);
    if (!select) return;
    select.replaceChildren();
    if (inicial !== null) select.append(new Option(inicial, ''));
    for (const [valor, nombre] of opciones) select.append(new Option(nombre, valor));
  }

  // etiqueta de color según el estado o rol
  function etiqueta(valor) {
    const clase = ['ACTIVA', 'ACTIVO', 'EN_LINEA', 'PUBLICA', 'EN_CURSO'].includes(valor) ? 'ok'
      : ['SUSPENDIDA', 'INACTIVO', 'DESCONECTADO', 'CERRADA'].includes(valor) ? 'off'
        : ['MANTENIMIENTO', 'RESTRINGIDA', 'RECONECTANDO'].includes(valor) ? 'alerta'
          : ({ guia: 'guia', visitante: 'visitante', investigador: 'arqueo' })[valor];
    return el('span', 'etiqueta' + (clase ? ' etiqueta-' + clase : ''), rotulos[valor] ?? valor);
  }

  // fecha UTC a la hora local del usuario
  function fechaLocal(fecha) {
    return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
      .format(new Date(fecha.replace(' ', 'T') + 'Z'));
  }

  // url del visor de un recorrido
  const abrirVisor = id => '/recorrido.html?id=' + encodeURIComponent(id);
  // al cargar: agrega el panel de sesión y el área de avisos
  $(() => {
    const estado = el('div');
    estado.id = 'estado-api';
    estado.setAttribute('role', 'status');
    estado.hidden = true;
    const panel = el('details', 'tarjeta');
    panel.id = 'sesion-panel';
    principal().prepend(panel, estado);
  });
  // La cola de inicialización conserva el orden de carga de los scripts defer.
  function iniciar(operacion) {
    $(() => conCarga(null, async () => {
      const usuario = await api('/sesion');
      mostrarSesion(usuario);
      await operacion(usuario);
    }));
  }

  // lo que usan los demás scripts
  window.chichen = { api, el, aviso, conCarga, selector, iniciar, rotulos, etiqueta, fechaLocal, abrirVisor };
})();
