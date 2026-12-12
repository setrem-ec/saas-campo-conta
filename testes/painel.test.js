// O painel do laboratório (8081) pede o segredo de operador (achado P1 de docs/seguranca-enc15.md;
// decisão do dono do produto, 07/12/2026). Sem ele, ninguém liga nem desliga uma defesa.
// O segredo vai no cabeçalho Authorization, no formato Basic: usuário "operador", senha = o segredo.
// É o que o "curl.exe -u" manda, e o que o navegador manda depois de pedir a senha.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
//
// Efeito de cada execução: nenhum. As trocas de chave daqui são recusadas ou desfeitas no fim.
const test = require('node:test');
const assert = require('node:assert/strict');

const PAINEL = process.env.PAINEL_URL || 'http://127.0.0.1:8081';
const SEGREDO_OPERADOR = process.env.SEGREDO_OPERADOR || 'bancada-operador';  // o valor de bancada do compose.yaml
const basic = senha => 'Basic ' + Buffer.from('operador:' + senha).toString('base64');

async function painel(metodo, caminho, authorization, origem) {
  const r = await fetch(PAINEL + caminho, {
    method: metodo, signal: AbortSignal.timeout(5000),
    headers: { ...(authorization && { authorization }), ...(origem && { origin: origem }) },
  });
  return { status: r.status, pedeSenha: r.headers.get('www-authenticate'), politica: r.headers.get('content-security-policy'), corpo: await r.json().catch(() => null) };
}

const ROTAS = [['GET', '/chaves'], ['POST', '/chaves/filtro-app/off'], ['GET', '/fila'], ['GET', '/limite']];

test('painel do laboratório sem o segredo de operador', async (t) => {
  for (const [metodo, caminho] of ROTAS) {
    await t.test(`${metodo} ${caminho} sem segredo recebe 401 e o pedido de senha`, async () => {
      const r = await painel(metodo, caminho);
      assert.equal(r.status, 401, `o painel respondeu sem o segredo: ${JSON.stringify(r.corpo)}`);
      assert.match(r.pedeSenha || '', /^Basic /, 'sem o cabeçalho WWW-Authenticate, o navegador não pede a senha');
    });
    await t.test(`${metodo} ${caminho} com o segredo errado recebe 401`, async () => {
      assert.equal((await painel(metodo, caminho, basic('errado'))).status, 401);
    });
  }

  await t.test('cabeçalho Authorization que não é Basic recebe 401, e o painel continua no ar', async () => {
    assert.equal((await painel('GET', '/chaves', 'Bearer tok-alvorada')).status, 401);
    assert.equal((await painel('GET', '/chaves', 'Basic %%%')).status, 401);
    assert.equal((await painel('GET', '/chaves', basic(SEGREDO_OPERADOR))).status, 200);
  });

  // O segredo certo, mas sem dizer que é o operador (dívida D4). O nome faz parte da credencial (ADR 016).
  for (const [nome, credencial] of [['outro usuário', `ana:${SEGREDO_OPERADOR}`], ['usuário vazio', `:${SEGREDO_OPERADOR}`], ['só o segredo', SEGREDO_OPERADOR]]) {
    await t.test(`o segredo certo com ${nome} recebe 401`, async () => {
      assert.equal((await painel('GET', '/chaves', 'Basic ' + Buffer.from(credencial).toString('base64'))).status, 401);
    });
  }

  await t.test('a troca recusada não mudou a chave', async () => {
    const r = await painel('GET', '/chaves', basic(SEGREDO_OPERADOR));
    assert.equal(r.status, 200);
    assert.equal(r.corpo['filtro-app'], 'on', `a chave filtro-app mudou sem o segredo: ${JSON.stringify(r.corpo)}`);
  });
});

// Dívida D2: o painel só devolve dados; nada dele se abre num quadro nem carrega conteúdo.
test('cabeçalhos de segurança do painel', async (t) => {
  for (const [nome, caminho, credencial] of [['200', '/chaves', basic(SEGREDO_OPERADOR)], ['401', '/chaves', undefined], ['404', '/nao-existe', basic(SEGREDO_OPERADOR)]]) {
    await t.test(`na resposta ${nome}`, async () => {
      const r = await painel('GET', caminho, credencial);
      assert.equal(String(r.status), nome);
      assert.equal(r.politica, "default-src 'none'; frame-ancestors 'none'");
    });
  }
});

// O navegador guarda a senha do painel e a manda sozinho, até num pedido feito por outra página.
// O cabeçalho Origin diz de que página o pedido saiu; o curl não o manda (dívida D1).
test('troca de chave pedida por outro site', async (t) => {
  const operador = basic(SEGREDO_OPERADOR);
  const estado = async chave => (await painel('GET', '/chaves', operador)).corpo[chave];
  t.after(async () => {
    await painel('POST', '/chaves/filtro-app/on', operador);
    await painel('POST', '/chaves/relay-duplica/off', operador);
  });

  for (const origem of ['http://outro-site.example', 'http://localhost:9999', 'null']) {
    await t.test(`com Origin ${origem} e o segredo certo, recebe 403, e a chave não muda`, async () => {
      const r = await painel('POST', '/chaves/filtro-app/off', operador, origem);
      assert.equal(await estado('filtro-app'), 'on', 'a página de outro site desligou uma defesa');
      assert.equal(r.status, 403);
    });
  }

  // O segredo vem antes da origem: quem não é o operador não descobre nada além do 401.
  for (const origem of [PAINEL, 'http://outro-site.example']) {
    await t.test(`sem o segredo, com Origin ${origem === PAINEL ? 'do próprio painel' : origem}, recebe 401`, async () => {
      assert.equal((await painel('POST', '/chaves/filtro-app/off', undefined, origem)).status, 401);
    });
  }

  for (const [nome, origem] of [['sem Origin, como o curl', undefined], ['com o Origin do próprio painel', PAINEL]]) {
    await t.test(`${nome}, a troca vale`, async () => {
      assert.equal((await painel('POST', '/chaves/relay-duplica/on', operador, origem)).status, 200);
      assert.equal(await estado('relay-duplica'), 'on');
      assert.equal((await painel('POST', '/chaves/relay-duplica/off', operador, origem)).status, 200);
      assert.equal(await estado('relay-duplica'), 'off');
    });
  }
});
