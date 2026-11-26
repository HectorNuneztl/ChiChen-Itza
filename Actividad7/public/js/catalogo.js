// Inicio. El catálogo y la capacidad de cada recorrido se consultan mediante AJAX.
(() => {
  const { api, el, iniciar, etiqueta, fechaLocal, abrirVisor, aviso } = window.chichen;

  iniciar(async usuario => {
    async function cargar() {
      const { recorridos } = await api('/catalogo');
      const listado = document.querySelector('#recorridos .rejilla');
      const visibles = recorridos.filter(r => r.estado === 'PROGRAMADO' || r.propio);
      listado.replaceChildren();
      if (!visibles.length) listado.append(el('p', '', 'No hay recorridos programados.'));
      for (const [i, r] of visibles.entries()) {
        const tarjeta = el('article', 'tarjeta tarjeta-recorrido');
        const portada = el('div', 'portada portada-' + (i % 3 + 1));
        portada.setAttribute('aria-hidden', 'true');
        const cuerpo = el('div', 'cuerpo');
        const enlace = el('a', 'btn btn-primario btn-chico', r.propio ? 'Abrir recorrido' : 'Reservar lugar');
        enlace.href = r.propio ? abrirVisor(r.id) : '/unirse.html?id=' + encodeURIComponent(r.id);
        const lugares = el('p');
        lugares.append(etiqueta(`${r.cupo - r.inscritos} de ${r.cupo} lugares`), ' ', etiqueta(r.idioma));
        cuerpo.append(el('h3', '', r.nombre), el('p', 'meta', `${fechaLocal(r.fechaHora)} · ${r.duracionMin} min`),
          el('p', '', r.guia ? 'Guía · ' + r.guia : 'Recorrido individual'), lugares, etiqueta(r.estado));
        if (r.propio || (r.estado === 'PROGRAMADO' && r.inscritos < r.cupo && usuario?.tipo !== 'ADMIN')) cuerpo.append(' ', enlace);
        tarjeta.append(portada, cuerpo);
        listado.append(tarjeta);
      }
    }
    await cargar();
    setInterval(() => cargar().catch(error => aviso(error.message, 'alerta')), 12000);
  });
})();
