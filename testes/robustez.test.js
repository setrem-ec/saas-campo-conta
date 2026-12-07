// Um endereço malformado não pode derrubar o produto.
// Achado da verificação de segurança de 24/11/2026 (docs/seguranca-enc15.md, achado S1):
// um único pedido para "//", sem token, fazia o `new URL` lançar fora do try e o processo
// do gateway terminar. Nada o sobe de volta: o produto inteiro sai do ar para todas as cooperativas.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// O pedido vai pelo módulo http do Node, e não pelo fetch, para o endereço chegar ao
// servidor exatamente como foi escrito ("//"), sem normalização.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const GATEWAY = new URL(process.env.GATEWAY_URL || 'http://127.0.0.1:8080');
const PAINEL = new URL(process.env.PAINEL_URL || 'http://127.0.0.1:8081');
const OPERADOR = 'Basic ' + Buffer.from('operador:' + (process.env.SEGREDO_OPERADOR || 'bancada-operador')).toString('base64');

function pedirCru(caminho, { destino = GATEWAY, metodo = 'GET', cabecalhos = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: destino.hostname, port: destino.port, path: caminho, method: metodo, headers: cabecalhos, timeout: 5000 },
      res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('timeout', () => req.destroy(new Error('sem resposta em 5 s')));
    req.on('error', reject);
    req.end();
  });
}

test('endereço malformado', async (t) => {
  await t.test('"//" recebe 400, e não derruba o gateway', async () => {
    const status = await pedirCru('//');
    assert.equal(status, 400);
  });

  await t.test('depois do "//", o gateway continua respondendo', async () => {
    const status = await pedirCru('/saude');
    assert.equal(status, 200);
  });
});

// Todo objeto do JavaScript já nasce com nomes como "constructor". Se o mapa de tokens for
// consultado só por TOKENS[token], esses nomes passam por token válido, sem tenant nenhum
// (docs/seguranca-enc15.md, achado S6, 03/12/2026).
const HERDADOS = ['constructor', '__proto__', 'toString'];

test('nome herdado do JavaScript não é token nem chave', async (t) => {
  for (const nome of HERDADOS) {
    await t.test(`"Bearer ${nome}" recebe 401, e o gateway continua no ar`, async () => {
      assert.equal(await pedirCru('/eu', { cabecalhos: { authorization: 'Bearer ' + nome } }), 401);
      assert.equal(await pedirCru('/saude'), 200);
    });
  }

  // O defeito C17 do ADR 010, com a mesma raiz: o painel dizia que o serviço dono estava fora do ar.
  // Com o segredo de operador: sem ele, a recusa seria 401 e não provaria nada sobre o nome.
  await t.test('o painel recusa a chave "constructor" com 400', async () => {
    assert.equal(await pedirCru('/chaves/constructor/on', { destino: PAINEL, metodo: 'POST', cabecalhos: { authorization: OPERADOR } }), 400);
  });
});
