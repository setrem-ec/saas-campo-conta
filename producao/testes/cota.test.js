// Testes de unidade da Cota: a regra sozinha, sem banco, sem rede e sem o sistema no ar.
// "A soma do entregue nunca passa da cota." Roda em milissegundos, em qualquer máquina:
//   node --test "producao/testes/*.test.js"
// Cada teste confere duas coisas: o que a regra responde e o que ela deixa na cota.
// Uma entrega recusada não pode mudar o total entregue.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Cota } = require('../cota');

const cotaCom = entregueKg => new Cota({ associado: 'A-023', safra: '2026', limiteKg: 10000, entregueKg });

test('a entrega que fecha a cota no limite exato é aceita', () => {
  const cota = cotaCom(9000);
  cota.registrarEntrega(1000);
  assert.equal(cota.entregueKg, 10000, 'o total entregue devia chegar exatamente ao limite');
});

test('1 kg acima do limite é recusado, e a cota não muda', () => {
  const cota = cotaCom(9000);
  assert.throws(() => cota.registrarEntrega(1001), /estoura a cota/,
    'a entrega de 1001 kg passaria de 10000 e devia ser recusada');
  assert.equal(cota.entregueKg, 9000, 'a entrega recusada mudou o total entregue');
});

test('com a cota cheia, até 1 kg é recusado', () => {
  const cota = cotaCom(10000);
  assert.throws(() => cota.registrarEntrega(1), /estoura a cota/);
  assert.equal(cota.entregueKg, 10000);
});

// Peso inválido: zero, negativo, fração e o que não é número. Um caso por linha da tabela.
for (const [nome, kg] of [['zero', 0], ['negativo', -5], ['fração', 0.5], ['texto', '100'], ['ausente', undefined]]) {
  test(`peso inválido (${nome}) é recusado, e a cota não muda`, () => {
    const cota = cotaCom(2000);
    assert.throws(() => cota.registrarEntrega(kg), /inteiro positivo/,
      `registrarEntrega(${JSON.stringify(kg)}) devia ser recusado`);
    assert.equal(cota.entregueKg, 2000, 'a entrega recusada mudou o total entregue');
  });
}

test('entregas seguidas somam', () => {
  const cota = cotaCom(0);
  cota.registrarEntrega(300);
  cota.registrarEntrega(700);
  assert.equal(cota.entregueKg, 1000);
});

// Mudar o limite (cadastro, critério 3): nunca abaixo do que já foi entregue.
test('baixar o limite abaixo do entregue é recusado, e o limite não muda', () => {
  const cota = cotaCom(1200);
  assert.throws(() => cota.mudarLimite(1000), /1200/, 'a mensagem devia dizer o total entregue');
  assert.equal(cota.limiteKg, 10000, 'o limite recusado mudou a cota');
});

test('baixar o limite até exatamente o entregue vale, e trava a próxima entrega', () => {
  const cota = cotaCom(1200);
  cota.mudarLimite(1200);
  assert.equal(cota.limiteKg, 1200);
  assert.throws(() => cota.registrarEntrega(1), /estoura a cota/);
});

for (const [nome, kg] of [['zero', 0], ['negativo', -1], ['fração', 1.5], ['texto', '100'], ['acima do teto', 1000000001]]) {
  test(`limite inválido (${nome}) é recusado`, () => {
    const cota = cotaCom(0);
    assert.throws(() => cota.mudarLimite(kg), /limite/, `mudarLimite(${JSON.stringify(kg)}) devia ser recusado`);
    assert.equal(cota.limiteKg, 10000);
  });
}

test('o teto de 1.000.000.000 kg vale', () => {
  const cota = cotaCom(0);
  cota.mudarLimite(1000000000);
  assert.equal(cota.limiteKg, 1000000000);
});
