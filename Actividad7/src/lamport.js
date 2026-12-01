// Reloj lógico de Lamport (1978): cada nodo lleva su contador y lo ajusta al recibir mensajes.

export class RelojLamport {
  #valor;
  // arranca en el valor dado (sirve para retomar después de reiniciar)
  constructor(inicial = 0) {
    this.#valor = RelojLamport.validar(inicial);
  }
  get valor() { return this.#valor; }

  // regla 1: evento local o envío -> suma uno
  tick() {
    this.#valor += 1;
    return this.#valor;
  }

  // regla 2: al recibir -> max(local, remoto) + 1
  recibir(remoto = 0) {
    this.#valor = Math.max(this.#valor, RelojLamport.validar(remoto)) + 1;
    return this.#valor;
  }

  // valida que el valor sea entero no negativo
  static validar(valor) {
    if (!Number.isSafeInteger(valor) || valor < 0) throw new RangeError('Valor de reloj inválido.');
    return valor;
  }

  // orden total: primero el reloj y si empatan se desempata por el id del nodo
  static comparar(a, b) {
    return a.lamport - b.lamport || String(a.nodo).localeCompare(String(b.nodo));
  }
}
