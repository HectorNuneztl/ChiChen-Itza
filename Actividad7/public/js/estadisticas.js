// Gráficos CSS y tabla histórica calculados con datos reales del servidor.
(() => {
  const { api, el, iniciar, conCarga } = window.chichen;

  // dibuja barras horizontales con css
  function barras(lista, valores, tipo) {
    lista.replaceChildren();
    if (!valores.length) lista.append(el('li', '', 'Sin datos para el periodo.'));
    for (const [nombre, porcentaje, valor] of valores) {
      const fila = el('li');
      const fondo = el('div', 'barra ' + tipo);
      const nivel = el('span');
      nivel.style.setProperty('--v', porcentaje + '%');
      fondo.append(nivel);
      fila.append(el('span', '', nombre), fondo, el('span', 'num', valor));
      lista.append(fila);
    }
  }

  const promedio = valor => valor === null ? '—' : Number(valor).toFixed(1) + ' / 5';

  iniciar(async usuario => {
    // pide las estadísticas del periodo elegido
    async function actualizar() {
      const periodo = $('#periodo').val();
      const datos = await api('/estadisticas?dias=' + periodo);
      if (periodo !== $('#periodo').val()) return;
      $('.seccion-titulo p').text('Últimos ' + periodo + ' días · Todos los nodos');
      const { resumen, guias, zonas, servidores, historial, personales } = datos;
      const valores = [resumen.realizados, resumen.participantes, promedio(resumen.promedio),
        resumen.latencia === null ? '—' : resumen.latencia + ' ms'];
      $('.kpi .valor').each((i, nodo) => { nodo.textContent = valores[i]; });
      const [listaGuias, listaNodos] = document.querySelectorAll('.barras');
      barras(listaGuias, guias.map(g => [g.nombre, Number(g.promedio) * 20, Number(g.promedio).toFixed(1)]), 'ocre');
      barras(listaNodos, servidores.map(n => {
        const porcentaje = Math.round(n.conectados / n.capacidad * 100);
        // se muestra la carga y el reloj de Lamport actual del nodo
        return [n.id + ' · L=' + n.lamport, porcentaje, porcentaje + '%'];
      }), '');
      $('.dona').attr({ 'data-texto': promedio(personales.promedio), 'aria-label': 'Reputación ' + promedio(personales.promedio) })
        .css('--v', Number(personales.promedio) * 20);
      $('#reputacion').text(usuario ? personales.total + ' calificaciones recibidas' : 'Inicia sesión para consultar tus calificaciones.');
      const columnas = document.querySelector('.columnas');
      const ejes = document.querySelector('.ejes');
      columnas.replaceChildren();
      ejes.replaceChildren();
      const maximo = Math.max(1, ...zonas.map(z => z.visitas));
      for (const zona of zonas.slice(0, 6)) {
        const columna = el('div', 'col');
        const altura = el('span');
        altura.style.setProperty('--v', zona.visitas / maximo * 100 + '%');
        columna.append(el('b', '', zona.visitas), altura);
        columna.title = zona.nombre + ' · ' + zona.visitas;
        columnas.append(columna);
        ejes.append(el('span', '', zona.nombre));
      }
      const cuerpo = document.querySelector('tbody');
      cuerpo.replaceChildren();
      for (const r of historial) {
        const fila = el('tr');
        for (const v of [r.nombre, r.guia, r.inscritos, r.duracion + ' min', promedio(r.promedio)]) fila.append(el('td', '', v ?? '—'));
        cuerpo.append(fila);
      }
      if (!historial.length) {
        const fila = el('tr');
        const celda = el('td', '', 'Sin recorridos finalizados en el periodo.');
        celda.colSpan = 5;
        fila.append(celda);
        cuerpo.append(fila);
      }
    }
    // cambiar periodo (7, 30 o 90 días)
    $('#periodo').on('change', () => conCarga(null, actualizar));
    await actualizar();
  });
})();
