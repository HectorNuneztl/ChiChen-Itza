// Carga de páginas con Playwright: public/ (sin Webpack) vs dist/ (con Webpack), con y sin gzip.
// Requiere MySQL arriba y haber corrido `npm run build`.
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { guardar, resumen } from './util.js';

const VUELTAS = Number(process.env.VUELTAS || 12);
const paginas = ['/index.html', '/recorrido.html', '/estadisticas.html', '/admin/zonas.html'];
// red simulada tipo 4G regular: 40 ms de latencia y ~1.6 MB/s
const red4g = { offline: false, latency: 40, downloadThroughput: 1.6 * 1024 * 1024, uploadThroughput: 750 * 1024 };

// levanta el servidor real con la variante que toca
async function servidor(front, compresion, puerto) {
  const hijo = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.js'], {
    env: { ...process.env, FRONT: front, COMPRESION: compresion ? '1' : '0', PORT: String(puerto), NEO4J_URI: '' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  await new Promise((ok, mal) => {
    hijo.stdout.on('data', d => { if (String(d).includes('disponible')) ok(); });
    hijo.on('exit', mal);
  });
  return hijo;
}

// carga una página y regresa peticiones, bytes y tiempos
async function cargar(navegador, url, conCache, contexto) {
  const ctx = contexto ?? await navegador.newContext();
  const pagina = await ctx.newPage();
  const cdp = await ctx.newCDPSession(pagina);
  await cdp.send('Network.enable');
  if (!conCache) await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (process.env.RED !== 'local') await cdp.send('Network.emulateNetworkConditions', red4g);
  let bytes = 0;
  let peticiones = 0;
  // encodedDataLength = lo que de verdad viajó por la red (ya comprimido)
  cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; });
  cdp.on('Network.requestWillBeSent', () => { peticiones++; });
  await pagina.goto(url, { waitUntil: 'load' });
  const tiempos = await pagina.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, fcp: fcp?.startTime ?? null };
  });
  await pagina.close();
  if (!contexto) await ctx.close();
  return { bytes, peticiones, ...tiempos };
}

const variantes = [
  { nombre: 'Sin Webpack, sin gzip', front: 'public', compresion: false },
  { nombre: 'Sin Webpack, con gzip', front: 'public', compresion: true },
  { nombre: 'Webpack, sin gzip', front: 'dist', compresion: false },
  { nombre: 'Webpack + gzip', front: 'dist', compresion: true }
];

const navegador = await chromium.launch();
const resultados = [];
let puerto = 3100;
for (const v of variantes) {
  const hijo = await servidor(v.front, v.compresion, ++puerto);
  const base = 'http://127.0.0.1:' + puerto;
  for (const ruta of paginas) {
    const frio = [];
    const caliente = [];
    for (let i = 0; i < VUELTAS; i++) {
      // visita en frío: sin caché
      frio.push(await cargar(navegador, base + ruta, false));
      // visita repetida: mismo contexto, primero calienta la caché y luego mide
      const ctx = await navegador.newContext();
      await cargar(navegador, base + ruta, true, ctx);
      caliente.push(await cargar(navegador, base + ruta, true, ctx));
      await ctx.close();
    }
    const fila = { variante: v.nombre, pagina: ruta,
      peticiones: frio[0].peticiones, kb: +(frio.reduce((a, x) => a + x.bytes, 0) / frio.length / 1024).toFixed(1),
      load: resumen(frio.map(x => x.load)), dcl: resumen(frio.map(x => x.dcl)), fcp: resumen(frio.map(x => x.fcp ?? 0)),
      kbCache: +(caliente.reduce((a, x) => a + x.bytes, 0) / caliente.length / 1024).toFixed(1),
      loadCache: resumen(caliente.map(x => x.load)) };
    resultados.push(fila);
    console.log(v.nombre.padEnd(24), ruta.padEnd(20), fila.peticiones, 'pet', fila.kb, 'KB', fila.load.mediana, 'ms', '| caché', fila.kbCache, 'KB', fila.loadCache.mediana, 'ms');
  }
  hijo.kill();
}
await navegador.close();
await guardar(process.env.RED === 'local' ? 'front-local' : 'front', { vueltas: VUELTAS, red: process.env.RED === 'local' ? 'localhost' : red4g, resultados });
