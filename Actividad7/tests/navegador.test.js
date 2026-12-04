// Validación con Chromium, dos contextos de navegador y evidencias opcionales.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { cliente, codigo, demos, guardarVisita, levantar } from './fixture.js';

let app;
let browser;
let id;
const errores = [];
const password = process.env.DEMO_PASSWORD;
const evidencia = process.env.EVIDENCIAS_DIR;

before(async () => {
  assert.ok(password, 'Configura DEMO_PASSWORD con la contraseña usada en db:init.');
  app = await levantar();
  browser = await chromium.launch({ headless: true });
  if (evidencia) await mkdir(evidencia, { recursive: true });
  const admin = cliente(app.url);
  assert.equal((await admin.pedir('/sesion', 'POST', { correo: demos.admin, password })).estado, 200);
  id = 'web-' + codigo();
  assert.equal((await guardarVisita(admin, id, { nombre: 'La Gran Plaza y El Castillo · demostración' })).estado, 201);
});

after(async () => {
  await browser?.close();
  await app?.cerrar();
  assert.deepEqual(errores, []);
});

function vigilar(page) {
  page.on('pageerror', e => errores.push(e.message));
  page.on('console', e => {
    if (e.type() === 'error' && !/Failed to load resource.*(409|403|422)/.test(e.text())) errores.push(e.text());
  });
}

async function pagina(viewport = { width: 1440, height: 1000 }) {
  const contexto = await browser.newContext({ viewport });
  const page = await contexto.newPage();
  vigilar(page);
  return { contexto, page };
}

async function acceso(page, correo, ruta) {
  await page.goto(app.url + ruta);
  await page.locator('#sesion-panel summary').waitFor();
  if (await page.locator('#sesion-panel').getAttribute('open') === null) await page.locator('#sesion-panel summary').click();
  await page.locator('#sesion-correo').fill(correo);
  await page.locator('#sesion-password').fill(password);
  await Promise.all([page.waitForNavigation(), page.locator('#sesion-panel button').click()]);
  await page.locator('#sesion-panel summary').waitFor({ state: 'visible' });
}

async function captura(page, archivo) {
  if (evidencia) await page.screenshot({ path: join(evidencia, archivo), fullPage: true, animations: 'disabled' });
}

test('catálogo dinámico, navegación y rejilla móvil', { timeout: 25000 }, async () => {
  const { contexto, page } = await pagina({ width: 420, height: 850 });
  try {
    const respuesta = page.waitForResponse(r => r.url().endsWith('/api/catalogo'));
    await page.goto(app.url + '/');
    const catalogo = await respuesta;
    assert.equal(catalogo.status(), 200);
    assert.equal(catalogo.request().resourceType(), 'xhr');
    const visita = page.locator('.tarjeta-recorrido').filter({ hasText: 'La Gran Plaza y El Castillo · demostración' });
    await visita.waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 420);
    await captura(page, '01-catalogo-movil.png');
    await visita.getByRole('link', { name: 'Reservar lugar' }).click();
    await page.locator('#recorrido option[value="' + id + '"]').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#recorrido').inputValue(), id);
  } finally { await contexto.close(); }
});

test('administración real de zona por AJAX y consulta de las otras pantallas', { timeout: 35000 }, async () => {
  const { contexto, page } = await pagina();
  try {
    await acceso(page, demos.admin, '/admin/zonas.html');
    const zonaConItinerario = page.locator('#consulta tbody tr').filter({ hasText: 'El Castillo' });
    await zonaConItinerario.getByRole('link', { name: 'Baja' }).click();
    await page.locator('#confirmar-baja').click();
    await page.locator('#error-baja').getByText('El registro todavía se utiliza en otra entidad.').waitFor();
    await page.locator('#baja').getByRole('link', { name: 'Cancelar' }).click();
    const clave = 'WEB-' + codigo();
    await page.locator('#z-id').fill(clave);
    await page.locator('#z-nombre').fill('Plaza de verificación');
    await page.locator('#z-coord').fill('110, 160');
    await page.evaluate(() => { window.pruebaAJAX = true; });
    const guardado = page.waitForResponse(r => r.url().endsWith('/api/admin/zonas') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Guardar zona' }).click();
    assert.equal((await guardado).status(), 201);
    const fila = page.locator('#consulta tr').filter({ hasText: clave });
    await fila.waitFor();
    await fila.getByRole('link', { name: 'Editar' }).click();
    await page.locator('#z-cap').fill('24');
    await page.getByRole('button', { name: 'Guardar zona' }).click();
    await fila.getByText('24', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.pruebaAJAX), true);
    await captura(page, '02-zonas-actualizadas-ajax.png');
    await fila.getByRole('link', { name: 'Baja' }).click();
    await page.locator('#confirmar-baja').click();
    await fila.waitFor({ state: 'detached' });
    for (const [pantalla, texto] of [
      ['participantes', 'Guía Itzel'], ['avatares', 'GuiaItzel'], ['regiones', 'Norteamérica'],
      ['recorridos', 'La Gran Plaza'], ['servidores', 'srv-mx-qro-01']
    ]) {
      await page.goto(app.url + '/admin/' + pantalla + '.html');
      await page.locator('#consulta tbody tr').filter({ hasText: texto }).first().waitFor();
    }
    console.log('Chromium verificó POST, PATCH y DELETE XHR y conservó el mismo documento.');
  } finally { await contexto.close(); }
});

test('dos navegadores registran, sincronizan mapa y chat, y guardan una calificación', { timeout: 50000 }, async () => {
  const guia = await pagina();
  const visita = await pagina();
  try {
    await acceso(guia.page, demos.guia, '/recorrido.html?id=' + id);
    const webSockets = [];
    for (const p of [guia.page, visita.page]) p.on('websocket', ws => webSockets.push(ws.url().includes('/socket.io/')));
    await guia.page.reload();
    await visita.page.goto(app.url + '/unirse.html?id=' + id);
    await visita.page.locator('#recorrido option[value="' + id + '"]').waitFor({ state: 'attached' });
    await visita.page.locator('#nombre').fill('Visitante de prueba');
    await visita.page.locator('#correo').fill(id + '@demo.invalid');
    await visita.page.locator('#password').fill(password);
    await visita.page.locator('#alias').fill('Visitante Web');
    await visita.page.locator('#pais').selectOption('España');
    await visita.page.locator('input[name=terminos]').check();
    await Promise.all([
      visita.page.waitForURL('**/recorrido.html?id=' + id),
      visita.page.getByRole('button', { name: 'Entrar al recorrido' }).click()
    ]);
    await guia.page.locator('.lista-participantes').getByText('Visitante Web', { exact: true }).waitFor();
    const normal = guia.page.getByRole('button', { name: 'Iniciar recorrido' });
    await normal.waitFor();
    await normal.click();
    await visita.page.locator('#zona-visor').getByText('Gran Juego de Pelota').waitFor();
    await visita.page.evaluate(() => { window.mismaPagina = true; });
    await guia.page.getByRole('button', { name: 'Avanzar a El Castillo (Kukulkán)' }).click();
    await visita.page.locator('#zona-visor').getByText('El Castillo (Kukulkán)').waitFor();
    assert.equal(await visita.page.evaluate(() => window.mismaPagina), true);
    assert.equal(await visita.page.locator('#estado-visor').textContent(), 'Conectado · srv-eu-mad-02');
    const mensaje = 'El mapa y el chat se sincronizaron.';
    await visita.page.locator('#mensaje').fill(mensaje);
    await visita.page.getByRole('button', { name: 'Enviar', exact: true }).click();
    await guia.page.locator('.chat').getByText(mensaje, { exact: false }).waitFor();
    assert.ok(webSockets.filter(Boolean).length >= 2);
    await captura(guia.page, '03-visor-guia-sincronizado.png');
    await captura(visita.page, '04-visor-visitante-sincronizado.png');
    await guia.page.getByRole('button', { name: 'Finalizar recorrido' }).click();
    await visita.page.locator('.seccion-titulo').getByText('Grupal · Finalizado').waitFor();
    await visita.page.locator('#salir-enlace').click();
    await visita.page.locator('#valor').selectOption('5');
    await Promise.all([
      visita.page.waitForURL('**/estadisticas.html'),
      visita.page.locator('#salir-confirmar').click()
    ]);
    const historial = visita.page.locator('tbody tr').filter({ hasText: 'La Gran Plaza y El Castillo · demostración' }).filter({ hasText: '5.0 / 5' });
    await historial.first().waitFor();
    await captura(visita.page, '05-estadisticas-reales.png');
    console.log('Dos contextos Chromium confirmaron WebSocket, avance sin recarga, chat y calificación.');
  } finally {
    await guia.contexto.close();
    await visita.contexto.close();
  }
});
