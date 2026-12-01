// Funciones que usan todos los benchmarks.
import { mkdir, writeFile } from 'node:fs/promises';

// guarda el resultado en bench/resultados/<nombre>.json
export async function guardar(nombre, datos) {
  const carpeta = new URL('./resultados/', import.meta.url);
  await mkdir(carpeta, { recursive: true });
  const info = { fecha: new Date().toISOString(), node: process.version, plataforma: process.platform + '-' + process.arch };
  await writeFile(new URL(nombre + '.json', carpeta), JSON.stringify({ ...info, ...datos }, null, 2) + '\n');
}

// percentil de una lista de números
export function percentil(lista, p) {
  const orden = [...lista].sort((a, b) => a - b);
  return orden[Math.min(orden.length - 1, Math.floor(p / 100 * orden.length))];
}

// mediana, p95 y promedio redondeados a 3 decimales
export function resumen(lista) {
  const r = x => +x.toFixed(3);
  return { mediana: r(percentil(lista, 50)), p95: r(percentil(lista, 95)), promedio: r(lista.reduce((a, b) => a + b, 0) / lista.length), n: lista.length };
}

// milisegundos desde un hrtime
export const ms = inicio => Number(process.hrtime.bigint() - inicio) / 1e6;
