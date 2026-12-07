// Testes de unidade da regra da taxa: a conta sozinha, sem banco, sem rede e sem o sistema no ar.
// A regra (decidida pelo dono do produto em 03/12/2026): R$ 0,05 por kg entregue, sem mínimo,
// com a conta feita em centavos inteiros. Dinheiro não passa por número quebrado (defeito C12).
//   node --test "producao/testes/*.test.js" "cobranca/testes/*.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');
const { taxaEmCentavos, emReais } = require('../taxa');

test('cada kg custa 5 centavos', () => {
  assert.equal(taxaEmCentavos(100), 500);
});

test('a entrega de exemplo da Alvorada (1200 kg) dá R$ 60,00', () => {
  assert.equal(taxaEmCentavos(1200), 6000);
  assert.equal(emReais(6000), '60.00');
});

test('sem mínimo: 1 kg paga 5 centavos', () => {
  assert.equal(taxaEmCentavos(1), 5);
  assert.equal(emReais(5), '0.05');
});

test('a conta é exata em qualquer peso, sem arredondamento de número quebrado', () => {
  // 0,05 em ponto flutuante não é exato: 3 * 0.05 dá 0.15000000000000002. Em centavos, dá 15.
  assert.equal(taxaEmCentavos(3), 15);
  assert.equal(taxaEmCentavos(123457), 617285);
  assert.equal(emReais(617285), '6172.85');
});

test('emReais escreve sempre dois dígitos de centavos', () => {
  assert.equal(emReais(6505), '65.05');
  assert.equal(emReais(6550), '65.50');
  assert.equal(emReais(100), '1.00');
});

// Peso inválido não vira taxa. A cota já recusa esses pesos antes; aqui é a segunda trava.
for (const [nome, kg] of [['zero', 0], ['negativo', -5], ['fração', 0.5], ['texto', '100'], ['ausente', undefined]]) {
  test(`peso inválido (${nome}) não gera taxa`, () => {
    assert.throws(() => taxaEmCentavos(kg), /inteiro positivo/,
      `taxaEmCentavos(${JSON.stringify(kg)}) devia ser recusado`);
  });
}

test('centavos inválidos não viram texto de dinheiro', () => {
  assert.throws(() => emReais(0.5), /centavos inteiros/);
  assert.throws(() => emReais(-5), /centavos inteiros/);
});
