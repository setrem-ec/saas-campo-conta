// O painel do laboratório (8081) pede o segredo de operador (achado P1 de docs/seguranca-enc15.md;
// decisão do dono do produto, 07/12/2026). Sem ele, ninguém liga nem desliga uma defesa.
// O segredo vai no cabeçalho Authorization, no formato Basic: usuário "operador", senha = o segredo.
// É o que o "curl.exe -u" manda, e o que o navegador manda depois de pedir a senha.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
//
// Efeito de cada execução: nenhum. As trocas de chave daqui são recusadas.
const test = require('node:test');
const assert = require('node:assert/strict');

const PAINEL = process.env.PAINEL_URL || 'http://127.0.0.1:8081';
const SEGREDO_OPERADOR = process.env.SEGREDO_OPERADOR || 'bancada-operador';  // o valor de bancada do compose.yaml
const basic = senha => 'Basic ' + Buffer.from('operador:' + senha).toString('base64');

async function painel(metodo, caminho, authorization) {
  const r = await fetch(PAINEL + caminho, {
    method: metodo, headers: authorization ? { authorization } : {}, signal: AbortSignal.timeout(5000),
  });
  return { status: r.status, pedeSenha: r.headers.get('www-authenticate'), corpo: await r.json().catch(() => null) };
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

  await t.test('a troca recusada não mudou a chave', async () => {
    const r = await painel('GET', '/chaves', basic(SEGREDO_OPERADOR));
    assert.equal(r.status, 200);
    assert.equal(r.corpo['filtro-app'], 'on', `a chave filtro-app mudou sem o segredo: ${JSON.stringify(r.corpo)}`);
  });
});
