// Chamada interna sem assinatura válida é recusada (ADR 013; defeitos C1 e C6 do ADR 010).
// Os outros testes entram pela porta do gateway. Este faz o papel de quem já está DENTRO da rede
// e fala direto com a produção e com a cobrança, sem passar pelo gateway.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// Os serviços não publicam porta (ADR 009). Da sua máquina, o pedido sai de dentro do contêiner
// do gateway, com "docker compose exec". Dentro do Compose (serviço ferramentas), sai direto.
//
// Efeito de cada execução: nenhum. Todo pedido daqui é recusado ou é leitura.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const { consultar } = require('./banco');

const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:8080';

// Os segredos de bancada do compose.yaml. A conta e o contrato escrito no ADR 013: HMAC-SHA256 em hexadecimal.
const SEGREDO_GATEWAY = process.env.SEGREDO_GATEWAY || 'bancada-gateway';
const SEGREDO_EVENTOS = process.env.SEGREDO_EVENTOS || 'bancada-eventos';
const assinar = (segredo, texto) => crypto.createHmac('sha256', segredo).update(texto).digest('hex');
// As rotas /lab pedem o segredo de operador, como o painel: usuário "operador", senha = o segredo.
const OPERADOR = { authorization: 'Basic ' + Buffer.from('operador:' + (process.env.SEGREDO_OPERADOR || 'bancada-operador')).toString('base64') };

// Roda dentro da rede do Compose: faz o pedido e devolve status e corpo em JSON.
const SCRIPT = 'const [u,o]=JSON.parse(process.argv[1]);' +
  'fetch(u,{...o,signal:AbortSignal.timeout(5000)}).then(async r=>' +
  'console.log(JSON.stringify({status:r.status,corpo:await r.json().catch(()=>null)})))';

async function pedirDentro(servico, caminho, { metodo = 'GET', cabecalhos = {}, corpo } = {}) {
  const direto = process.env[servico.toUpperCase() + '_URL'];
  const opcoes = { method: metodo, headers: { 'content-type': 'application/json', ...cabecalhos }, body: corpo };
  if (direto) {
    const r = await fetch(direto + caminho, { ...opcoes, signal: AbortSignal.timeout(5000) });
    return { status: r.status, corpo: await r.json().catch(() => null) };
  }
  const saida = execFileSync('docker',
    ['compose', 'exec', '-T', 'gateway', 'node', '-e', SCRIPT, JSON.stringify([`http://${servico}:3000${caminho}`, opcoes])],
    { encoding: 'utf8', timeout: 20000 });
  return JSON.parse(saida);
}

// Promete 50 bytes de corpo, manda 3 e fecha a conexão no meio. Não há resposta a ler.
const SCRIPT_CORTE = "const r=require('http').request({host:process.argv[1],port:3000,method:'POST',path:'/lab'," +
  "headers:{'content-length':50}});r.on('error',()=>{});r.write('abc');setTimeout(()=>r.destroy(),200)";

function cortarCorpoDentro(servico) {
  const comando = process.env[servico.toUpperCase() + '_URL']
    ? ['node', ['-e', SCRIPT_CORTE, servico]]
    : ['docker', ['compose', 'exec', '-T', 'gateway', 'node', '-e', SCRIPT_CORTE, servico]];
  execFileSync(...comando, { timeout: 20000 });
}

// Evento que a produção nunca gravou: número e entrega que não existem.
const EVENTO_FORJADO = JSON.stringify({
  id: 987654321, tipo: 'EntregaRegistrada', tenant_id: 'alvorada',
  payload: { entrega_id: 987654, associado: 'A-023', safra: '2026', kg: 100000 },
});

test('chamada interna sem assinatura válida', async (t) => {
  await t.test('evento forjado, sem assinatura, recebe 401 e não vira taxa', async () => {
    const r = await pedirDentro('cobranca', '/eventos', { metodo: 'POST', corpo: EVENTO_FORJADO });
    assert.equal(r.status, 401, `a cobrança aceitou um evento sem assinatura: ${JSON.stringify(r.corpo)}`);

    // E nada foi gravado: pela porta do gateway, a Alvorada não tem taxa da entrega inventada.
    const taxas = await fetch(GATEWAY + '/taxas', {
      headers: { authorization: 'Bearer tok-alvorada' }, signal: AbortSignal.timeout(10000),
    });
    assert.equal(taxas.status, 200);
    const inventadas = (await taxas.json()).taxas.filter(taxa => taxa.entrega_id === 987654);
    assert.equal(inventadas.length, 0, `o evento recusado virou taxa: ${JSON.stringify(inventadas)}`);
  });

  // Leituras internas com o tenant escrito no cabeçalho, como o gateway faz, mas sem a assinatura dele.
  const LEITURAS = [
    ['producao', '/cotas'],
    ['producao', '/entregas'],
    ['producao', '/entregas/1'],
    ['producao', '/relatorio-pesado'],
    ['cobranca', '/taxas'],
  ];
  for (const [servico, rota] of LEITURAS) {
    await t.test(`${servico} ${rota} com x-tenant-id e sem assinatura recebe 401`, async () => {
      const r = await pedirDentro(servico, rota, { cabecalhos: { 'x-tenant-id': 'alvorada' } });
      assert.equal(r.status, 401, `${servico} entregou dado sem assinatura: ${JSON.stringify(r.corpo)}`);
    });
  }

  // O corpo nomeia um associado que não existe: mesmo aceita, a chamada não gravaria nada.
  await t.test('producao POST /entregas com x-tenant-id e sem assinatura recebe 401', async () => {
    const r = await pedirDentro('producao', '/entregas', {
      metodo: 'POST', cabecalhos: { 'x-tenant-id': 'alvorada' },
      corpo: JSON.stringify({ associado: 'NAO-EXISTE', safra: '2026', kg: 1 }),
    });
    assert.equal(r.status, 401, `a produção aceitou a escrita sem assinatura: ${JSON.stringify(r.corpo)}`);
  });

  // Controle: a recusa acima vale pela assinatura, porque com a assinatura certa a mesma leitura passa.
  await t.test('com a assinatura do gateway, a leitura passa', async () => {
    const r = await pedirDentro('producao', '/cotas', {
      cabecalhos: { 'x-tenant-id': 'alvorada', 'x-assinatura': assinar(SEGREDO_GATEWAY, 'alvorada') },
    });
    assert.equal(r.status, 200, `assinatura certa recusada: ${JSON.stringify(r.corpo)}`);
    assert.equal(r.corpo.tenant, 'alvorada');
  });

  await t.test('a assinatura da Buricá não serve para pedir o dado da Alvorada', async () => {
    const r = await pedirDentro('producao', '/cotas', {
      cabecalhos: { 'x-tenant-id': 'alvorada', 'x-assinatura': assinar(SEGREDO_GATEWAY, 'burica') },
    });
    assert.equal(r.status, 401);
  });

  await t.test('evento assinado e depois alterado recebe 401', async () => {
    const alterado = EVENTO_FORJADO.replace('"alvorada"', '"burica"');
    assert.notEqual(alterado, EVENTO_FORJADO);
    const r = await pedirDentro('cobranca', '/eventos', {
      metodo: 'POST', corpo: alterado, cabecalhos: { 'x-assinatura': assinar(SEGREDO_EVENTOS, EVENTO_FORJADO) },
    });
    assert.equal(r.status, 401);
  });
});

// A assinatura prova quem mandou, não que o evento está certo: a rota confere também o contrato
// (cobranca/evento.js). Nos dois casos, só o campo dito no nome está errado; sem a conferência,
// o banco aceitaria a linha e a taxa nasceria. A recusa é 422: é ela que faz o relay separar o evento
// e seguir com os outros (ADR 018). Queda e erro de banco não podem dar 422.
test('evento assinado, mas fora do contrato', async (t) => {
  const certo = JSON.parse(EVENTO_FORJADO);
  const CASOS = [
    ['de outro tipo', { ...certo, id: 987654322, tipo: 'OutroEvento', payload: { ...certo.payload, entrega_id: 987655 } }],
    ['com o associado vazio', { ...certo, id: 987654323, payload: { ...certo.payload, entrega_id: 987656, associado: '' } }],
  ];
  // Se a cobrança aceitar o evento, o teste falha e tira o que ela gravou: a próxima execução começa limpa.
  t.after(async () => {
    await consultar('cobranca', 'DELETE FROM taxa WHERE entrega_id IN (987655, 987656)');
    await consultar('cobranca', 'DELETE FROM evento_processado WHERE evento_id IN (987654322, 987654323)');
  });
  for (const [nome, evento] of CASOS) {
    await t.test(`evento ${nome} é recusado e não vira taxa`, async () => {
      const corpo = JSON.stringify(evento);
      const r = await pedirDentro('cobranca', '/eventos', {
        metodo: 'POST', corpo, cabecalhos: { 'x-assinatura': assinar(SEGREDO_EVENTOS, corpo) },
      });
      assert.equal(r.status, 422, `evento ${nome}: ${r.status} ${JSON.stringify(r.corpo)}`);
      assert.match(r.corpo.erro, /^evento fora do contrato: /);
      assert.equal(await consultar('cobranca', `SELECT count(*) FROM taxa WHERE entrega_id = ${evento.payload.entrega_id}`), '0');
      assert.equal(await consultar('cobranca', `SELECT count(*) FROM evento_processado WHERE evento_id = ${evento.id}`), '0',
        'o evento recusado ficou marcado como processado');
    });
  }
  const mandar = corpo => pedirDentro('cobranca', '/eventos', {
    metodo: 'POST', corpo, cabecalhos: { 'x-assinatura': assinar(SEGREDO_EVENTOS, corpo) },
  });
  for (const corpo of ['isto não é JSON', 'null']) {
    await t.test(`corpo assinado que não é evento (${corpo}) também recebe 422`, async () => {
      assert.equal((await mandar(corpo)).status, 422);
    });
  }
  // O peso cabe no contrato e não cabe na coluna do banco: a falha é do banco, e o relay tem de tentar de novo.
  await t.test('evento certo que o banco não consegue gravar recebe 500, e não 422', async () => {
    const r = await mandar(JSON.stringify({ ...certo, id: 987654324, payload: { ...certo.payload, kg: 3000000000 } }));
    assert.equal(r.status, 500, JSON.stringify(r.corpo));
  });
});

// Robustez por dentro da rede. Estes pedidos não têm assinatura, e não podem derrubar o serviço.
test('entrada hostil por dentro da rede não derruba o serviço', async (t) => {
  for (const servico of ['producao', 'cobranca']) {
    await t.test(`${servico}: corpo cortado no meio, e o serviço continua no ar (S7)`, async () => {
      cortarCorpoDentro(servico);
      await new Promise(pronto => setTimeout(pronto, 500));
      assert.equal((await pedirDentro(servico, '/lab', { cabecalhos: OPERADOR })).status, 200);
    });

    await t.test(`${servico}: a chave "constructor" recebe 400 (C17)`, async () => {
      assert.equal((await pedirDentro(servico, '/lab/constructor/on', { metodo: 'POST', cabecalhos: OPERADOR })).status, 400);
    });
  }
});

// As rotas /lab mudam as defesas do serviço. Por dentro da rede, sem o segredo de operador, nada muda (achado P1).
test('rotas /lab sem o segredo de operador', async (t) => {
  const chaveDe = { producao: 'filtro-app', cobranca: 'idempotencia' };
  for (const servico of ['producao', 'cobranca']) {
    await t.test(`${servico}: GET /lab sem segredo recebe 401`, async () => {
      assert.equal((await pedirDentro(servico, '/lab')).status, 401);
    });
    await t.test(`${servico}: GET /lab com o segredo certo, mas sem o usuário operador, recebe 401 (D4)`, async () => {
      const certa = Buffer.from(OPERADOR.authorization.slice(6), 'base64').toString();
      for (const usuario of ['ana:', ':', '']) {
        const cabecalhos = { authorization: 'Basic ' + Buffer.from(certa.replace('operador:', usuario)).toString('base64') };
        assert.equal((await pedirDentro(servico, '/lab', { cabecalhos })).status, 401, `entrou com o usuário "${usuario}"`);
      }
    });
    await t.test(`${servico}: POST /lab/${chaveDe[servico]}/off sem segredo recebe 401, e a chave não muda`, async () => {
      assert.equal((await pedirDentro(servico, `/lab/${chaveDe[servico]}/off`, { metodo: 'POST' })).status, 401);
      const estado = await pedirDentro(servico, '/lab', { cabecalhos: OPERADOR });
      assert.equal(estado.corpo[chaveDe[servico]], 'on', `a chave mudou sem o segredo: ${JSON.stringify(estado.corpo)}`);
    });
  }
});
