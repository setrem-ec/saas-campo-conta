// Agregado Cota - a regra de negocio do contexto Producao, sem banco e sem HTTP.
// "Um associado entrega a safra contra uma cota. A soma do entregue nunca passa da cota."
// E o Passo 3 do exemplo do Encontro 08: a cota e do par associado + safra.

const LIMITE_MAXIMO_KG = 1000000000;  // evita, pela porta do produto, o estouro da divida D19

class Cota {
  constructor({ associado, safra, limiteKg, entregueKg }) {
    this.associado = associado;
    this.safra = safra;
    this.limiteKg = limiteKg;
    this.entregueKg = entregueKg;
  }

  registrarEntrega(kg) {
    if (!Number.isInteger(kg) || kg <= 0) throw new Error('kg deve ser inteiro positivo');
    const novoTotal = this.entregueKg + kg;
    if (novoTotal > this.limiteKg)
      throw new Error(`entrega estoura a cota do associado (${novoTotal} > ${this.limiteKg} kg)`);
    this.entregueKg = novoTotal; // so muda depois de a regra valer
  }

  // O gestor muda o limite (cadastro, ADR 019): inteiro de 1 a 1.000.000.000 kg, e nunca abaixo do que ja foi entregue.
  mudarLimite(kg) {
    if (!Number.isInteger(kg) || kg < 1 || kg > LIMITE_MAXIMO_KG) throw new Error(`limite deve ser inteiro de 1 a ${LIMITE_MAXIMO_KG} kg`);
    if (kg < this.entregueKg) throw new Error(`limite abaixo do que ja foi entregue (${this.entregueKg} kg entregues)`);
    this.limiteKg = kg;
  }
}

module.exports = { Cota };
