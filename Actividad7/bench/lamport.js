// Simulación: 3 nodos con relojes físicos desfasados. Cuenta cuántas veces se rompe la causalidad
// si ordenamos por hora del reloj físico contra ordenar por Lamport.
import { RelojLamport } from '../src/lamport.js';
import { guardar } from './util.js';

// generador pseudoaleatorio con semilla para que siempre salga igual
function aleatorio(semilla) {
  let x = semilla;
  return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
}

// corre una simulación con cierto desfase máximo entre relojes (ms)
function simular(desfaseMax, mensajes = 3000, semilla = 7) {
  const azar = aleatorio(semilla);
  const nodos = ['mx', 'eu', 'ap'].map((id, i) => ({
    id, reloj: new RelojLamport(),
    // cada nodo tiene su reloj físico adelantado o atrasado
    desfase: i === 0 ? 0 : (azar() * 2 - 1) * desfaseMax
  }));
  let ahora = 0;
  const pares = [];
  for (let i = 0; i < mensajes; i++) {
    const a = nodos[Math.floor(azar() * 3)];
    let b = nodos[Math.floor(azar() * 3)];
    if (b === a) b = nodos[(nodos.indexOf(a) + 1) % 3];
    ahora += azar() * 20;
    // evento de envío en a
    const envio = { fisico: ahora + a.desfase, lamport: a.reloj.tick(), nodo: a.id };
    // la red tarda entre 5 y 80 ms
    const llegada = ahora + 5 + azar() * 75;
    const recibo = { fisico: llegada + b.desfase, lamport: b.reloj.recibir(envio.lamport), nodo: b.id };
    pares.push([envio, recibo]);
  }
  // envío -> recibo siempre es causal; contamos cuando el orden elegido lo pone al revés
  const violFisico = pares.filter(([e, r]) => r.fisico < e.fisico).length;
  const violLamport = pares.filter(([e, r]) => RelojLamport.comparar(r, e) < 0).length;
  return { desfaseMax, mensajes, violFisico, violLamport, pctFisico: +(violFisico / mensajes * 100).toFixed(2), pctLamport: +(violLamport / mensajes * 100).toFixed(2) };
}

// cuánto cuesta un tick/recibir (para ver que no pesa nada)
function costo() {
  const r = new RelojLamport();
  const n = 5_000_000;
  const t = process.hrtime.bigint();
  for (let i = 0; i < n; i++) r.recibir(i % 1000);
  return Number(process.hrtime.bigint() - t) / n;
}

const resultados = [0, 10, 25, 50, 100, 200, 400].map(d => simular(d));
const nsPorOperacion = +costo().toFixed(2);
console.table(resultados);
console.log('ns por recibir():', nsPorOperacion);
await guardar('lamport', { resultados, nsPorOperacion });
