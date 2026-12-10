// A outbox tem política por linha, como a cota e a entrega (ADR 015; defeito C7 do ADR 010).
// O evento guarda o código e o peso do associado. Só o relay, com papel próprio no banco,
// lê a outbox inteira; o resto da produção vê só a cooperativa da vez.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// O teste consulta o banco da produção com cada papel (testes/banco.js).
//
// Efeito de cada execução: uma entrega de 1 kg da Alvorada e a taxa que ela gera.
const test = require('node:test');
const assert = require('node:assert/strict');
const { consultar } = require('./banco');

const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:8080';

async function pedir(token, metodo, caminho, corpo) {
  const r = await fetch(GATEWAY + caminho, {
    method: metodo,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  return { status: r.status, dados: await r.json().catch(() => null) };
}

const pausa = ms => new Promise(pronto => setTimeout(pronto, ms));
const contar = (filtro, papel, tenant) => consultar('producao', `SELECT count(*) FROM outbox WHERE ${filtro}`, { papel, tenant });

test('outbox com política por linha', async (t) => {
  // Sem um evento na tabela, "não vê nada" passaria com a tabela vazia. Por isso o teste cria um.
  const criada = await pedir('tok-alvorada', 'POST', '/entregas', { associado: 'A-023', safra: '2026', kg: 1 });
  assert.equal(criada.status, 201, `a Alvorada não conseguiu registrar a entrega: ${JSON.stringify(criada.dados)}`);
  const { evento_id: evento, entrega_id: entrega } = criada.dados;
  const doEvento = `id = ${Number(evento)}`;

  await t.test('o evento da Alvorada está na outbox (o dono do banco vê)', async () => {
    assert.equal(await contar(doEvento, 'postgres'), '1');
  });

  await t.test('o relay, com papel próprio, lê o evento sem dizer a cooperativa', async () => {
    assert.equal(await contar(doEvento, 'app_relay'), '1');
  });

  await t.test('a produção, com a cooperativa da vez = Buricá, não vê o evento da Alvorada', async () => {
    assert.equal(await contar(doEvento, 'app_producao', 'burica'), '0');
  });

  await t.test('a produção, sem cooperativa da vez, não vê evento nenhum', async () => {
    assert.equal(await contar('true', 'app_producao'), '0');
  });

  await t.test('a produção, com a cooperativa da vez = Alvorada, vê o próprio evento', async () => {
    assert.equal(await contar(doEvento, 'app_producao', 'alvorada'), '1');
  });

  await t.test('com a política, o relay continua entregando: a entrega vira taxa', async () => {
    const limite = Date.now() + 15000;
    let taxas = [];
    while (Date.now() < limite) {
      const r = await pedir('tok-alvorada', 'GET', '/taxas');
      taxas = r.status === 200 ? r.dados.taxas.filter(taxa => taxa.entrega_id === entrega) : [];
      if (taxas.length > 0) break;
      await pausa(250);
    }
    assert.equal(taxas.length, 1, `a entrega ${entrega} não virou taxa em 15 s: o relay não leu o evento ${evento}`);
  });
});
