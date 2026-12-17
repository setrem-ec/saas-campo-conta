// Exclusão dos dados de uma cooperativa que encerrou o contrato (docs/lgpd.md; decisão do dono
// do produto, 07/12/2026). É um comando de operador, sem rota HTTP:
//   docker compose run --rm ferramentas node excluir-cooperativa.js <cooperativa> --encerramento AAAA-MM-DD
// Recusa antes de 30 dias do encerramento e cooperativa sem dado, pede o identificador para confirmar e apaga
// cotas, entregas, eventos e taxas da cooperativa nos dois bancos.
//
// O teste não apaga a Alvorada nem a Buricá: os outros testes e os experimentos precisam delas.
// Ele cria uma terceira cooperativa, só de teste, direto nos dois bancos, e apaga essa.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// Da sua máquina, o comando roda como na documentação, por "docker compose run".
// Dentro do Compose (serviço ferramentas), roda direto com o node.
//
// Efeito de cada execução: nenhum. A cooperativa de teste é criada e apagada.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { consultar, DENTRO } = require('./banco');

const PAINEL = process.env.PAINEL_URL || 'http://127.0.0.1:8081';
const OPERADOR = { authorization: 'Basic ' + Buffer.from('operador:' + (process.env.SEGREDO_OPERADOR || 'bancada-operador')).toString('base64') };
const TESTE = 'teste-exclusao';  // a cooperativa só de teste

// Roda o comando de exclusão. "resposta" é o que o operador digita quando o comando pede o identificador.
function excluir(encerramento, resposta = '', cooperativa = TESTE) {
  const [programa, argumentos] = DENTRO
    ? ['node', ['/app/ferramentas/excluir-cooperativa.js']]
    : ['docker', ['compose', 'run', '--rm', '-T', 'ferramentas', 'node', 'excluir-cooperativa.js']];
  const r = spawnSync(programa, [...argumentos, cooperativa, '--encerramento', encerramento],
    { input: resposta, encoding: 'utf8', timeout: 60000 });
  return { codigo: r.status, saida: (r.stdout || '') + (r.stderr || '') };
}

const diasAtras = dias => new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10);

// Quantas linhas a cooperativa tem em cada tabela com tenant, nos dois bancos.
async function contagem(cooperativa) {
  const p = JSON.parse(await consultar('producao', 'SELECT json_build_object(' +
    `'cota', (SELECT count(*) FROM cota WHERE tenant_id = '${cooperativa}'), ` +
    `'associado', (SELECT count(*) FROM associado WHERE tenant_id = '${cooperativa}'), ` +
    `'entrega', (SELECT count(*) FROM entrega WHERE tenant_id = '${cooperativa}'), ` +
    `'outbox', (SELECT count(*) FROM outbox WHERE tenant_id = '${cooperativa}'))`));
  const taxa = Number(await consultar('cobranca', `SELECT count(*) FROM taxa WHERE tenant_id = '${cooperativa}'`));
  const usuario = Number(await consultar('acesso', `SELECT count(*) FROM usuario WHERE cooperativa_id = '${cooperativa}'`));
  const cooperativa_ = Number(await consultar('acesso', `SELECT count(*) FROM cooperativa WHERE id = '${cooperativa}'`));
  return { ...p, taxa, usuario, cooperativa: cooperativa_ };
}

// Espera o relay esvaziar a fila: um evento das outras cooperativas a caminho mudaria as taxas delas no meio do teste.
async function esperarFilaVazia() {
  const limite = Date.now() + 15000;
  while (Date.now() < limite) {
    const r = await fetch(PAINEL + '/fila', { headers: OPERADOR, signal: AbortSignal.timeout(5000) });
    if ((await r.json()).pendentes === 0) return;
    await new Promise(pronto => setTimeout(pronto, 250));
  }
  throw new Error('a fila de eventos não esvaziou em 15 s');
}

test('exclusão dos dados de uma cooperativa', async (t) => {
  // A cooperativa de teste: uma cota, uma entrega, o evento dela (já enviado) e a taxa, nos dois bancos.
  const [entrega, evento] = (await consultar('producao',
    "WITH a AS (INSERT INTO associado (tenant_id, codigo, nome) VALUES ('teste-exclusao', 'T-001', 'Associado de teste') ON CONFLICT DO NOTHING), c AS (INSERT INTO cota (tenant_id, associado, safra, limite_kg, entregue_kg) VALUES ('teste-exclusao', 'T-001', '2026', 1000, 10) ON CONFLICT DO NOTHING), " +
    "e AS (INSERT INTO entrega (tenant_id, associado, safra, kg) VALUES ('teste-exclusao', 'T-001', '2026', 10) RETURNING id), " +
    "o AS (INSERT INTO outbox (tipo, tenant_id, payload, enviado_em) SELECT 'EntregaRegistrada', 'teste-exclusao', " +
    "jsonb_build_object('entrega_id', id, 'associado', 'T-001', 'safra', '2026', 'kg', 10), now() FROM e RETURNING id) " +
    "SELECT (SELECT id FROM e) || ' ' || (SELECT id FROM o)")).split(' ').map(Number);
  await consultar('cobranca',
    `WITH t AS (INSERT INTO taxa (tenant_id, entrega_id, associado, kg, valor) VALUES ('teste-exclusao', ${entrega}, 'T-001', 10, 0.50)) ` +
    `INSERT INTO evento_processado (evento_id, tenant_id) VALUES (${evento}, 'teste-exclusao')`);
  // No banco de acesso: a cooperativa de teste, já desativada, com um gestor.
  await consultar('acesso', "INSERT INTO cooperativa (id, nome, ativa) VALUES ('teste-exclusao', 'Teste de exclusao', false) ON CONFLICT DO NOTHING");
  await consultar('acesso', "INSERT INTO usuario (login, cooperativa_id, papel, sal, hash) VALUES ('g@teste-exclusao', 'teste-exclusao', 'gestor', 'x', 'x') ON CONFLICT DO NOTHING");
  const processado = () => consultar('cobranca', `SELECT count(*) FROM evento_processado WHERE evento_id = ${evento}`);

  await esperarFilaVazia();
  const antes = { teste: await contagem(TESTE), alvorada: await contagem('alvorada'), burica: await contagem('burica') };
  assert.ok(Object.values(antes.teste).every(n => n >= 1), `a cooperativa de teste não foi criada: ${JSON.stringify(antes.teste)}`);
  assert.equal(await processado(), '1');

  // 29 dias é o último dia em que recusa; o teste que apaga, abaixo, usa 30, o primeiro em que aceita.
  for (const dias of [10, 29]) {
    await t.test(`a ${dias} dias do encerramento, recusa, e nada é apagado`, async () => {
      const r = excluir(diasAtras(dias), TESTE + '\n');
      assert.notEqual(r.codigo, 0, `o comando aceitou um contrato encerrado há ${dias} dias:\n${r.saida}`);
      assert.match(r.saida, /RECUSADO.*30 dias/, `a recusa não disse o motivo:\n${r.saida}`);
      assert.deepEqual(await contagem(TESTE), antes.teste);
    });
  }

  // As duas datas são de mais de 30 dias atrás: quem recusa é a conferência da data, não o prazo.
  for (const [motivo, data] of [['que não existe', '2026-02-30'], ['em outro formato', '31/10/2026']]) {
    await t.test(`com data ${motivo} (${data}), recusa, e nada é apagado`, async () => {
      const r = excluir(data, TESTE + '\n');
      assert.notEqual(r.codigo, 0, `o comando aceitou a data ${data}:\n${r.saida}`);
      assert.match(r.saida, /RECUSADO.*data de encerramento invalida/, `a recusa não disse o motivo:\n${r.saida}`);
      assert.deepEqual(await contagem(TESTE), antes.teste);
    });
  }

  await t.test('cooperativa ativa: recusa, e nada é apagado (primeiro se desativa, depois se apaga)', async () => {
    await consultar('acesso', "UPDATE cooperativa SET ativa = true WHERE id = 'teste-exclusao'", { papel: 'postgres' });
    try {
      const r = excluir(diasAtras(40), TESTE + '\n');
      assert.notEqual(r.codigo, 0, `o comando apagou uma cooperativa ativa:\n${r.saida}`);
      assert.match(r.saida, /RECUSADO.*ainda esta ativa/, `a recusa não disse o motivo:\n${r.saida}`);
      assert.deepEqual(await contagem(TESTE), antes.teste);
    } finally { await consultar('acesso', "UPDATE cooperativa SET ativa = false WHERE id = 'teste-exclusao'"); }
  });

  await t.test('sem o identificador da cooperativa para confirmar, recusa, e nada é apagado', async () => {
    for (const resposta of ['', 'burica\n']) {
      const r = excluir(diasAtras(40), resposta);
      assert.notEqual(r.codigo, 0, `o comando apagou com a confirmação "${resposta.trim()}":\n${r.saida}`);
      assert.match(r.saida, /RECUSADO.*identificador/, `a recusa não disse o motivo:\n${r.saida}`);
      assert.doesNotMatch(r.saida, /nome/, `o comando ainda pede o nome:\n${r.saida}`);  // dívida D9
      assert.deepEqual(await contagem(TESTE), antes.teste);
    }
  });

  // Dívida D6: um erro de digitação não pode parecer sucesso.
  const SEM_DADO = /RECUSADO: nenhum dado da cooperativa/;
  await t.test('cooperativa sem dado nos dois bancos: recusa antes de pedir a confirmação', async () => {
    const r = excluir(diasAtras(40), 'buricaa\n', 'buricaa');
    assert.notEqual(r.codigo, 0, `o comando tratou um identificador errado como sucesso:\n${r.saida}`);
    assert.match(r.saida, SEM_DADO);
    assert.doesNotMatch(r.saida, /Para confirmar/);
  });

  await t.test('a 30 dias do encerramento, com o identificador confirmado, apaga tudo da cooperativa nos três bancos', async () => {
    const r = excluir(diasAtras(30), TESTE + '\n');
    assert.equal(r.codigo, 0, `o comando não apagou:\n${r.saida}`);
    assert.deepEqual(await contagem(TESTE), { cota: 0, associado: 0, entrega: 0, outbox: 0, taxa: 0, usuario: 0, cooperativa: 0 });
    assert.equal(await processado(), '0', 'o evento processado da cooperativa ficou no banco da cobrança');
  });

  await t.test('de novo, com tudo já apagado, recusa', async () => {
    const r = excluir(diasAtras(30), TESTE + '\n');
    assert.notEqual(r.codigo, 0, r.saida);
    assert.match(r.saida, SEM_DADO);
  });

  // Os dois bancos não cabem numa transação só: uma falha no meio deixa sobra em um deles (ADR 017).
  const SOBRAS = {
    'só uma cota, na produção': ['producao', "INSERT INTO cota (tenant_id, associado, safra, limite_kg) VALUES ('teste-exclusao', 'T-001', '2026', 1000)", 'cota'],
    'só uma taxa, na cobrança': ['cobranca', "INSERT INTO taxa (tenant_id, entrega_id, associado, kg, valor) VALUES ('teste-exclusao', 987654, 'T-001', 10, 0.50)", 'taxa'],
    'só um evento processado, na cobrança': ['cobranca', `INSERT INTO evento_processado (evento_id, tenant_id) VALUES (${evento}, 'teste-exclusao')`, 'evento_processado'],
  };
  for (const [sobra, [banco, inserir, tabela]] of Object.entries(SOBRAS)) {
    await t.test(`sobrou ${sobra}: o comando aceita e termina o trabalho`, async () => {
      await consultar(banco, inserir);
      const r = excluir(diasAtras(30), TESTE + '\n');
      assert.equal(r.codigo, 0, `o comando deixou a sobra no banco:\n${r.saida}`);
      assert.equal(await consultar(banco, `SELECT count(*) FROM ${tabela} WHERE tenant_id = 'teste-exclusao'`), '0');
    });
  }

  await t.test('a Alvorada e a Buricá ficam intactas, com os usuários delas', async () => {
    assert.deepEqual(await contagem('alvorada'), antes.alvorada);
    assert.deepEqual(await contagem('burica'), antes.burica);
  });
});
