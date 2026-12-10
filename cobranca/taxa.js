// Regra da taxa administrativa - o contexto Cobranca, sem banco e sem HTTP.
// R$ 0,05 por kg entregue, sem minimo (decisao do dono do produto, 03/12/2026).
// A conta e feita em CENTAVOS INTEIROS: 0,05 em ponto flutuante nao e exato (defeito C12).
// So o texto que vai ao banco e ao log vira reais, e sem passar por numero quebrado.

const CENTAVOS_POR_KG = 5;

function taxaEmCentavos(kg) {
  if (!Number.isInteger(kg) || kg <= 0) throw new Error('kg deve ser inteiro positivo');
  return kg * CENTAVOS_POR_KG;
}

// 6505 -> "65.05". Formato do numeric(10,2) do banco.
function emReais(centavos) {
  if (!Number.isInteger(centavos) || centavos < 0) throw new Error('valor deve ser em centavos inteiros');
  return `${Math.trunc(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;
}

module.exports = { taxaEmCentavos, emReais };
