// Registro público y reserva de una cuenta existente.
(() => {
  const { api, iniciar, selector, conCarga, aviso, fechaLocal, abrirVisor } = window.chichen;
  iniciar(async usuario => {
    // recorridos con lugar disponible
    const catalogo = await api('/catalogo');
    const recorridos = catalogo.recorridos.filter(r => r.propio || (r.estado === 'PROGRAMADO' && r.inscritos < r.cupo));
    const opciones = recorridos.map(r => [r.id, r.nombre + ' · ' + fechaLocal(r.fechaHora)]);
    const elegido = new URLSearchParams(location.search).get('id');
    for (const id of ['recorrido', 'elegir-recorrido']) {
      selector(id, opciones, 'Selecciona un recorrido');
      if (recorridos.some(r => r.id === elegido)) $('#' + id).val(elegido);
    }
    // si ya hay sesión solo se muestra la reserva
    const registro = document.getElementById('registro');
    const reserva = document.getElementById('reserva');
    registro.hidden = Boolean(usuario);
    reserva.hidden = !usuario || usuario.tipo === 'ADMIN';
    if (usuario?.tipo === 'ADMIN') aviso('Inicia sesión como participante para reservar.');
    if (!opciones.length) aviso('No hay recorridos con lugares disponibles.');
    // la modalidad sigue al tipo del recorrido
    $('#recorrido').on('change', () => {
      const tipo = recorridos.find(r => r.id === $('#recorrido').val())?.tipo;
      document.getElementById('modalidad').selectedIndex = tipo === 'INDIVIDUAL' ? 1 : 0;
    }).trigger('change');
    // registro nuevo y entra al visor
    registro.addEventListener('submit', ev => {
      ev.preventDefault();
      const datos = Object.fromEntries(new FormData(registro));
      datos.terminos = registro.elements.terminos.checked;
      datos.subtitulos = registro.elements.subtitulos.checked;
      conCarga(ev.submitter, async () => {
        await api('/registro', 'POST', datos);
        location.assign(abrirVisor(datos.recorrido));
      });
    });
    // reserva con una cuenta existente
    reserva.addEventListener('submit', ev => {
      ev.preventDefault();
      const id = $('#elegir-recorrido').val();
      conCarga(ev.submitter, async () => {
        if (!recorridos.find(r => r.id === id)?.propio) await api('/recorridos/' + encodeURIComponent(id) + '/reservas', 'POST', {});
        location.assign(abrirVisor(id));
      });
    });
  });
})();
