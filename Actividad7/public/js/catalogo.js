// Inicio. El catálogo y la capacidad de cada recorrido se consultan mediante AJAX.
(() => {
  const { api, el, iniciar, etiqueta, fechaLocal, abrirVisor, aviso } = window.chichen;

  // al cargar la página
  iniciar(async usuario => {
    async function cargar() {
      const { recorridos } = await api('/catalogo');
      // recomendaciones (Neo4j o MySQL); si falla no pasa nada, solo no se marcan
      const recomendados = new Set();
      if (usuario && usuario.tipo !== 'ADMIN') {
        try { (await api('/recomendaciones')).recorridos.forEach(r => recomendados.add(r.id)); } catch { /* sin recomendaciones */ }
      }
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
        // etiqueta extra si el grafo lo recomienda
        if (recomendados.has(r.id)) cuerpo.append(' ', el('span', 'etiqueta etiqueta-guia', 'Recomendado'));
        if (r.propio || (r.estado === 'PROGRAMADO' && r.inscritos < r.cupo && usuario?.tipo !== 'ADMIN')) cuerpo.append(' ', enlace);
        tarjeta.append(portada, cuerpo);
        listado.append(tarjeta);
      }
    }
    // primera carga y luego cada 12 s
    await cargar();
    setInterval(() => cargar().catch(error => aviso(error.message, 'alerta')), 12000);
  });
})();
