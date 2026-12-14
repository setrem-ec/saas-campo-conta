// O evento que a cobrança recusa não para a fila (ADR 018; dívida D10).
// O relay separa o evento recusado, com data e motivo, e segue com os outros, de qualquer cooperativa.
// Só a recusa pelo contrato (422) separa. Qualquer outra falha faz o relay esperar e tentar de novo.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// A produção não grava evento fora do contrato: o teste grava um, direto no banco (testes/banco.js).
//
// Efeito de cada execução: duas entregas de 1 kg, uma por cooperativa, e as taxas delas. Os eventos
// que o teste gravou saem no fim, mesmo se ele falhar: senão, a fila ficaria parada para os outros testes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { consultar } = require('./banco');

const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:8080';
const PAINEL = process.env.PAINEL_URL || 'http://127.0.0.1:8081';
const OPERADOR = 'Basic ' + Buffer.from('operador:' + (process.env.SEGREDO_OPERADOR || 'bancada-operador')).toString('base64');

async function pedir(endereco, autorizacao, metodo = 'GET', corpo) {
  const r = await fetch(endereco, {
    method: metodo,
    headers: { authorization: autorizacao, 'content-type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  return { status: r.status, dados: await r.json().catch(() => null) };
}

// Repete a pergunta até a resposta servir, ou até 15 s. Devolve a última resposta.
async function ate(perguntar, serve) {
  const limite = Date.now() + 15000;
  for (;;) {
    const r = await perguntar();
    if (serve(r) || Date.now() > limite) return r;
    await new Promise(pronto => setTimeout(pronto, 250));
  }
}

// Grava um evento na outbox, como se a produção tivesse errado, e devolve o número dele.
const gravarEvento = (tenant, payload) => consultar('producao',
  `INSERT INTO outbox (tipo, tenant_id, payload) VALUES ('EntregaRegistrada', '${tenant}', '${JSON.stringify(payload)}') RETURNING id`);
const doEvento = (id, campo) => consultar('producao', `SELECT ${campo} FROM outbox WHERE id = ${Number(id)}`);
const fila = async () => (await pedir(PAINEL + '/fila', OPERADOR)).dados;

// Registra 1 kg e devolve a taxa dessa entrega, ou undefined se ela não apareceu em 15 s.
async function entregaViraTaxa(token, associado) {
  const autorizacao = 'Bearer ' + token;
  const nova = await pedir(GATEWAY + '/entregas', autorizacao, 'POST', { associado, kg: 1 });
  assert.equal(nova.status, 201, JSON.stringify(nova.dados));
  return ate(
    async () => (await pedir(GATEWAY + '/taxas', autorizacao)).dados?.taxas?.find(t => t.entrega_id === nova.dados.entrega_id),
    Boolean);
}

test('evento recusado pela cobrança', async (t) => {
  // Sem recusa, o /fila responde como sempre respondeu: é o que o experimento 4 lê.
  assert.deepEqual(await ate(fila, f => f.pendentes === 0), { pendentes: 0 });
  // Sem o peso: fora do contrato. O nome do associado serve para procurar o que não pode vazar.
  const ruim = await gravarEvento('alvorada', { entrega_id: 987660, associado: 'NAO-MOSTRAR', safra: '2026' });
  t.after(() => consultar('producao', `DELETE FROM outbox WHERE id = ${Number(ruim)}`));

  await t.test('com ele na frente, a entrega da Buricá vira taxa', async () => {
    assert.ok(await entregaViraTaxa('tok-burica', 'B-102'), 'o evento recusado da Alvorada parou a taxa da Buricá');
  });
  await t.test('e a da própria Alvorada também', async () => {
    assert.ok(await entregaViraTaxa('tok-alvorada', 'A-023'), 'o evento recusado parou a fila');
  });

  await t.test('ele fica guardado, com a data, o motivo e o conteúdo, e sem a marca de entregue', async () => {
    assert.equal(await doEvento(ruim, 'motivo_recusa'), 'evento fora do contrato: payload.kg');
    assert.equal(await doEvento(ruim, "recusado_em > now() - interval '1 minute' AND enviado_em IS NULL"), 't');
    assert.equal(await doEvento(ruim, "payload->>'associado'"), 'NAO-MOSTRAR');
  });

  await t.test('o painel mostra quantos e por quê, sem contar como pendente e sem mostrar o conteúdo', async () => {
    assert.deepEqual(await ate(fila, f => f.pendentes === 0),
      { pendentes: 0, recusados: 1, motivos: { 'evento fora do contrato: payload.kg': 1 } });
  });
});

// O peso cabe no contrato e não cabe na coluna do banco da cobrança: ela responde 500, como numa queda.
test('falha que não é do evento não separa evento nenhum: o relay espera e tenta de novo', async (t) => {
  const certo = await gravarEvento('alvorada', { entrega_id: 987661, associado: 'A-023', safra: '2026', kg: 3000000000 });
  t.after(() => consultar('producao', `DELETE FROM outbox WHERE id = ${Number(certo)}`));
  await new Promise(pronto => setTimeout(pronto, 3000));  // tempo para o relay tentar mais de uma vez
  assert.equal(await doEvento(certo, 'recusado_em IS NULL AND enviado_em IS NULL'), 't', 'o evento saiu da fila');
});
