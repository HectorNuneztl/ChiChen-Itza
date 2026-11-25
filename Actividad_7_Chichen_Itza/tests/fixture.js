// Utilidades para ejecutar HTTP y Socket.IO con una base MySQL preparada por db:init.
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { crearAplicacion } from '../src/app.js';

export const codigo = () => randomBytes(5).toString('hex');
export const demos = { admin: 'admin@demo.invalid', guia: 'guia@demo.invalid',
  visitante: 'visitante@demo.invalid', investigador: 'investigador@demo.invalid' };

export async function levantar() {
  const app = crearAplicacion();
  try {
    await app.bd.repo.revision();
    app.http.listen(0, '127.0.0.1');
    await once(app.http, 'listening');
  } catch (error) {
    await app.cerrar();
    throw error;
  }
  return { ...app, url: 'http://127.0.0.1:' + app.http.address().port };
}

export function cliente(url) {
  let cookie;
  return {
    get cookie() { return cookie; },
    async pedir(ruta, method = 'GET', cuerpo, headers = {}) {
      const respuesta = await fetch(url + '/api' + ruta, {
        method, headers: { ...(cookie ? { Cookie: cookie } : {}),
          ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
      });
      if (respuesta.headers.has('set-cookie')) cookie = respuesta.headers.get('set-cookie').split(';')[0];
      return { estado: respuesta.status, ...(await respuesta.json()) };
    },
    usar(cookieAnterior) { cookie = cookieAnterior; }
  };
}

export const registrar = (c, correo, password, extras = {}) => c.pedir('/registro', 'POST', {
  nombre: 'Prueba Visitante', correo, password, pais: 'México', idioma: 'Español',
  rol: 'visitante', alias: 'PruebaLocal', color: 'Verde selva', subtitulos: true, terminos: true, ...extras
});

export const guardarVisita = (admin, id, extra = {}) => admin.pedir('/admin/recorridos', 'POST', {
  id, nombre: 'Visita de verificación ' + id, tipo: 'GRUPAL', guia: 'demo-guia', idioma: 'Español',
  fechaHora: '2026-11-28 18:00:00', duracionMin: 60, cupo: 4, zonas: ['ZN-PEL', 'ZN-CAS', 'ZN-CEN'], ...extra
});
