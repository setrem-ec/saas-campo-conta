// Teste de contrato do evento EntregaRegistrada: o acordo entre quem publica (produção) e quem
// consome (cobrança). Não precisa do sistema no ar: junta as duas pontas do código e confere que
// o que uma escreve é o que a outra lê. Se a produção renomear um campo (kg -> peso, por exemplo),
// este teste fica vermelho antes de a cobrança quebrar em produção.
//   node --test "producao/testes/*.test.js" "cobranca/testes/*.test.js"
// O teste mora na cobrança de propósito: é o consumidor quem diz o que precisa receber.
const test = require('node:test');
const assert = require('node:assert/strict');
const { payloadEntregaRegistrada, corpoDoEvento } = require('../../producao/evento');
const { lerEntregaRegistrada } = require('../evento');

// O caminho real do evento: a produção grava o payload na outbox (jsonb), o relay lê a linha
// (o id bigserial chega do driver como texto) e envia o corpo em JSON. Cada passo é uma ida e
// volta por texto, como no sistema.
const pelaRede = objeto => JSON.parse(JSON.stringify(objeto));

function eventoPublicado() {
  const payload = payloadEntregaRegistrada({ entrega_id: 42, associado: 'A-023', safra: '2026', kg: 100 });
  const linhaDaOutbox = { id: '7', tipo: 'EntregaRegistrada', tenant_id: 'alvorada', payload: pelaRede(payload) };
  return pelaRede(corpoDoEvento(linhaDaOutbox));
}

test('o evento que a produção publica tem tudo o que a cobrança lê', () => {
  assert.deepEqual(lerEntregaRegistrada(eventoPublicado()),
    { id: 7, tenant: 'alvorada', entrega_id: 42, associado: 'A-023', kg: 100 });
});

// Cada campo que a cobrança usa, um por vez. Sem ele, a cobrança recusa o evento e diz qual falta,
// em vez de gravar uma taxa sem peso ou sem associado.
for (const campo of ['id', 'tipo', 'tenant_id']) {
  test(`evento sem "${campo}" está fora do contrato`, () => {
    const evento = eventoPublicado();
    delete evento[campo];
    assert.throws(() => lerEntregaRegistrada(evento), new RegExp(`fora do contrato: ${campo}`));
  });
}
for (const campo of ['entrega_id', 'associado', 'kg']) {
  test(`payload sem "${campo}" está fora do contrato`, () => {
    const evento = eventoPublicado();
    delete evento.payload[campo];
    assert.throws(() => lerEntregaRegistrada(evento), new RegExp(`fora do contrato: payload.${campo}`));
  });
}

test('o peso que viaja como texto está fora do contrato', () => {
  const evento = eventoPublicado();
  evento.payload.kg = '100';
  assert.throws(() => lerEntregaRegistrada(evento), /fora do contrato: payload.kg/);
});

test('evento de outro tipo não vira taxa', () => {
  const evento = eventoPublicado();
  evento.tipo = 'EntregaCancelada';
  assert.throws(() => lerEntregaRegistrada(evento), /fora do contrato: tipo/);
});
