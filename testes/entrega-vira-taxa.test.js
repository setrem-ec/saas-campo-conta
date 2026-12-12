// O fluxo inteiro, de ponta a ponta, como quem usa o produto: a cooperativa entra com usuário e
// senha, registra uma entrega e vê a taxa dela. Passa pelo gateway, pela produção, pelo relay e
// pela cobrança. Os outros testes conferem uma defesa por vez; este confere que o produto entrega
// o que promete (docs/visao.md).
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// O teste só usa a porta do gateway (8080): não abre o banco nem o painel.
//
// Efeito de cada execução: uma entrega de 1 kg da Alvorada e a taxa que ela gera.
const test = require('node:test');
const assert = require('node:assert/strict');

const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:8080';
const ASSOCIADO = 'A-023';

async function pedir(token, metodo, caminho, corpo) {
  const r = await fetch(GATEWAY + caminho, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  return { status: r.status, dados: await r.json().catch(() => null) };
}

async function entrar(usuario) {
  const r = await pedir(null, 'POST', '/login', { usuario, senha: 'lab' });
  assert.equal(r.status, 200, `${usuario} não conseguiu entrar: ${JSON.stringify(r.dados)}`);
  return r.dados.token;
}

test('uma entrega registrada vira taxa', async (t) => {
  const ana = await entrar('ana');    // Alvorada
  const beto = await entrar('beto');  // Buricá
  const entregueKg = async () => (await pedir(ana, 'GET', '/cotas')).dados.cotas.find(c => c.associado === ASSOCIADO).entregue_kg;
  const taxasDa = async (token, id) => (await pedir(token, 'GET', '/taxas')).dados.taxas.filter(taxa => taxa.entrega_id === id);

  const antes = await entregueKg();
  const criada = await pedir(ana, 'POST', '/entregas', { associado: ASSOCIADO, safra: '2026', kg: 1 });
  assert.equal(criada.status, 201, `a Alvorada não conseguiu registrar a entrega: ${JSON.stringify(criada.dados)}`);
  const id = criada.dados.entrega_id;

  await t.test('a cota do associado sobe 1 kg', async () => {
    assert.equal(await entregueKg(), antes + 1);
  });

  await t.test('a entrega aparece na lista da Alvorada', async () => {
    const { entregas } = (await pedir(ana, 'GET', '/entregas')).dados;
    assert.deepEqual(entregas.filter(e => e.id === id), [{ id, tenant_id: 'alvorada', associado: ASSOCIADO, safra: '2026', kg: 1 }]);
  });

  await t.test('em até 15 s, aparece a taxa da entrega, uma só, de R$ 0,05', async () => {
    const limite = Date.now() + 15000;
    let taxas = [];
    while (taxas.length === 0 && Date.now() < limite) {
      taxas = await taxasDa(ana, id);
      if (taxas.length === 0) await new Promise(pronto => setTimeout(pronto, 250));
    }
    assert.deepEqual(taxas, [{ entrega_id: id, associado: ASSOCIADO, kg: 1, valor: 0.05 }]);
  });

  await t.test('o relatório da Alvorada traz a mesma taxa', async () => {
    const { cobranca } = (await pedir(ana, 'GET', '/relatorio')).dados;
    assert.deepEqual(cobranca.taxas.filter(taxa => taxa.entrega_id === id).map(taxa => taxa.valor), [0.05]);
  });

  await t.test('a Buricá não vê essa taxa', async () => {
    assert.ok((await pedir(beto, 'GET', '/taxas')).dados.taxas.length > 0, 'a Buricá não tem taxa nenhuma: o teste não prova nada');
    assert.deepEqual(await taxasDa(beto, id), []);
  });
});
