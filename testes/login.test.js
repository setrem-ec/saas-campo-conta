// Login e tela (ADR 014). O login troca usuário e senha por um JWT assinado pelo gateway,
// com o tenant dentro e prazo de uma hora. Os tokens fixos de bancada continuam valendo.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// Nenhum token fica escrito aqui: os forjados nascem na hora, com o segredo de bancada.
//
// Efeito de cada execução: uma entrega de 1 kg em cada cooperativa, e as taxas delas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:8080';
const SEGREDO = process.env.JWT_SEGREDO || 'bancada-jwt';

async function pedir(metodo, caminho, { token, corpo, tipo = 'application/json' } = {}) {
  const r = await fetch(GATEWAY + caminho, {
    method: metodo,
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(corpo === undefined ? {} : { 'content-type': tipo }) },
    body: corpo === undefined ? undefined : (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)),
    signal: AbortSignal.timeout(10000),
  });
  const texto = await r.text();
  let dados = null;
  try { dados = JSON.parse(texto); } catch { /* resposta que não é JSON */ }
  return { status: r.status, dados, texto, cabecalhos: r.headers };
}

const entrar = (usuario, senha) => pedir('POST', '/login', { corpo: { usuario, senha } });

// O contrato do JWT (cabeçalho.claims.assinatura, HS256), refeito aqui para forjar variações.
const b64 = valor => Buffer.from(JSON.stringify(valor)).toString('base64url');
function forjar(claims, { cabecalho = { alg: 'HS256', typ: 'JWT' }, segredo = SEGREDO } = {}) {
  const dados = b64(cabecalho) + '.' + b64(claims);
  return dados + '.' + crypto.createHmac('sha256', segredo).update(dados).digest('base64url');
}
const agora = () => Math.floor(Date.now() / 1000);
const claimsDe = (mudanca = {}) => ({ sub: 'ana', tenant: 'alvorada', iat: agora(), exp: agora() + 60, iss: 'campoconta-gateway', ...mudanca });

test('login', async (t) => {
  await t.test('usuário e senha certos devolvem um token que diz o tenant', async () => {
    const r = await entrar('ana', 'lab');
    assert.equal(r.status, 200);
    const eu = await pedir('GET', '/eu', { token: r.dados.token });
    assert.deepEqual(eu.dados, { tenant: 'alvorada', usuario: 'ana' });
  });

  const RECUSADOS = [
    ['senha errada', { usuario: 'ana', senha: 'errada' }],
    ['usuário que não existe', { usuario: 'zeca', senha: 'lab' }],
    ['sem senha', { usuario: 'ana' }],
    ['nome herdado do JavaScript, sem senha', { usuario: 'constructor' }],
    ['usuário em lista', { usuario: ['ana'], senha: 'lab' }],
    ['corpo null', 'null'],
    ['corpo que não é JSON', 'usuario=ana'],
  ];
  for (const [nome, corpo] of RECUSADOS) {
    await t.test(`${nome}: 401`, async () => {
      assert.equal((await pedir('POST', '/login', { corpo })).status, 401);
    });
  }

  // Endereço fica em histórico e em log: a senha só vale no corpo.
  await t.test('senha no endereço não vale', async () => {
    assert.equal((await pedir('POST', '/login?usuario=ana&senha=lab', { corpo: {} })).status, 401);
  });

  await t.test('corpo grande demais recebe 413', async () => {
    assert.equal((await entrar('ana', 'x'.repeat(5000))).status, 413);
  });
});

// Dívida D5. A espera é de verdade (1 minuto no padrão): este teste bloqueia o beto, confere a ana
// e só termina quando o beto volta a entrar, para não atrapalhar o teste seguinte.
test('limite de senha errada', async (t) => {
  const ERROS = 5;
  const errar = async (usuario, vezes) => {
    for (let i = 1; i <= vezes; i++) assert.equal((await entrar(usuario, 'errada')).status, 401, `erro ${i} do ${usuario}`);
  };

  await t.test('o acerto zera a conta: 4 erros, um acerto e mais 4 erros não bloqueiam', async () => {
    assert.equal((await entrar('ana', 'lab')).status, 200);  // zera os erros que os testes de cima deixaram
    for (const rodada of [1, 2]) {
      await errar('ana', ERROS - 1);
      assert.equal((await entrar('ana', 'lab')).status, 200, `rodada ${rodada}`);
    }
  });

  await t.test('usuário fora do cadastro continua em 401', async () => {
    await errar('zeca', ERROS + 1);
  });

  await t.test('depois de 5 erros seguidos, nem a senha certa entra, e a resposta diz quanto falta', async () => {
    assert.equal((await entrar('beto', 'lab')).status, 200);
    await errar('beto', ERROS);
    const r = await entrar('beto', 'lab');
    assert.equal(r.status, 429);
    assert.equal(r.dados.token, undefined);
    assert.ok(r.dados.espere_s > 50 && r.dados.espere_s <= 60, `espere_s: ${r.dados.espere_s}`);
    assert.equal(r.cabecalhos.get('retry-after'), String(r.dados.espere_s));
  });

  await t.test('o beto em espera não trava a ana', async () => {
    assert.equal((await entrar('ana', 'lab')).status, 200);
  });

  await t.test('tentar durante a espera não a aumenta, e depois dela a conta recomeça do zero', async () => {
    const antes = (await entrar('beto', 'errada')).dados.espere_s;
    await new Promise(r => setTimeout(r, 1100));
    const recusa = await entrar('beto', 'errada');
    assert.equal(recusa.status, 429);
    const { espere_s } = recusa.dados;
    assert.ok(espere_s < antes, `a espera não diminuiu: ${antes} s, e depois ${espere_s} s`);
    await new Promise(r => setTimeout(r, espere_s * 1000 + 200));
    await errar('beto', 1);
    assert.equal((await entrar('beto', 'lab')).status, 200);
  });
});

test('JWT', async (t) => {
  await t.test('o token bem formado, feito por este teste, é aceito', async () => {
    assert.equal((await pedir('GET', '/eu', { token: forjar(claimsDe()) })).status, 200);
  });

  const [cab, , ass] = forjar(claimsDe()).split('.');
  const FORJADOS = {
    'tenant trocado depois da assinatura': [cab, b64(claimsDe({ tenant: 'burica' })), ass].join('.'),
    'assinado com outro segredo': forjar(claimsDe(), { segredo: 'outro' }),
    'expirado': forjar(claimsDe({ exp: agora() - 1 })),
    'sem prazo': forjar(claimsDe({ exp: undefined })),
    'prazo em texto': forjar(claimsDe({ exp: String(agora() + 60) })),
    'de outro emissor': forjar(claimsDe({ iss: 'outro' })),
    'sem tenant': forjar(claimsDe({ tenant: undefined })),
    // Assinatura, prazo e emissor certos: só a cooperativa não existe (dívida D3).
    'de cooperativa que não existe': forjar(claimsDe({ tenant: 'fantasma' })),
    'de cooperativa com nome herdado do JavaScript': forjar(claimsDe({ tenant: 'constructor' })),
    'usuário que não é texto': forjar(claimsDe({ sub: 1 })),
    'assinatura certa, com outro alg no cabeçalho': forjar(claimsDe(), { cabecalho: { alg: 'none', typ: 'JWT' } }),
    'alg none, sem assinatura': b64({ alg: 'none' }) + '.' + b64(claimsDe()) + '.',
    'cabeçalho null': forjar(claimsDe(), { cabecalho: null }),
    'claims null': forjar(null),
    'três pedaços sem sentido': 'a.b.c',
  };
  for (const [nome, token] of Object.entries(FORJADOS)) {
    await t.test(`${nome}: 401, e o gateway continua no ar`, async () => {
      assert.equal((await pedir('GET', '/eu', { token })).status, 401);
      assert.equal((await pedir('GET', '/saude')).status, 200);
    });
  }
});

// Dívida D3: a recusa vale em toda rota que pede token, não só em /eu.
test('token de cooperativa que não existe, rota a rota', async (t) => {
  const token = forjar(claimsDe({ tenant: 'fantasma' }));
  for (const [metodo, rota] of [['GET', '/cotas'], ['GET', '/entregas'], ['GET', '/entregas/1'], ['POST', '/entregas'],
    ['GET', '/taxas'], ['GET', '/relatorio'], ['GET', '/relatorio-pesado']]) {
    await t.test(`${metodo} ${rota}: 401`, async () => {
      assert.equal((await pedir(metodo, rota, { token })).status, 401);
    });
  }
});

test('isolamento com login, nos dois sentidos', async (t) => {
  const ana = (await entrar('ana', 'lab')).dados?.token;
  const beto = (await entrar('beto', 'lab')).dados?.token;
  const CASOS = [
    ['Buricá', 'Alvorada', ana, 'A-023', beto],
    ['Alvorada', 'Buricá', beto, 'B-102', ana],
  ];
  for (const [quem, dona, tokenDona, associado, tokenOutra] of CASOS) {
    await t.test(`a ${quem} não vê a entrega da ${dona}`, async () => {
      const nova = await pedir('POST', '/entregas', { token: tokenDona, corpo: { associado, kg: 1 } });
      assert.equal(nova.status, 201);
      const id = nova.dados.entrega_id;
      assert.equal((await pedir('GET', '/entregas/' + id, { token: tokenDona })).status, 200);
      assert.equal((await pedir('GET', '/entregas/' + id, { token: tokenOutra })).status, 404);
      const lista = await pedir('GET', '/entregas', { token: tokenOutra });
      assert.ok(lista.dados.entregas.length > 0);
      assert.ok(!lista.dados.entregas.some(e => e.id === id), `VAZAMENTO: a lista da ${quem} trouxe a entrega ${id}`);
    });
  }
});

test('tela', async (t) => {
  for (const [caminho, tipo] of [['/', 'text/html'], ['/app.js', 'text/javascript'], ['/estilo.css', 'text/css']]) {
    await t.test(`GET ${caminho} abre sem token`, async () => {
      const r = await pedir('GET', caminho);
      assert.equal(r.status, 200);
      assert.ok(r.cabecalhos.get('content-type').startsWith(tipo));
    });
    // Dívida D2: só arquivo do próprio endereço, e nunca dentro de um quadro de outro site.
    await t.test(`GET ${caminho} traz os cabeçalhos de segurança`, async () => {
      const { cabecalhos } = await pedir('GET', caminho);
      const politica = (cabecalhos.get('content-security-policy') || '').split(';').map(regra => regra.trim());
      assert.ok(politica.includes("default-src 'self'"), `política: ${politica}`);
      assert.ok(politica.includes("frame-ancestors 'none'"), `política: ${politica}`);
      assert.ok(!politica.join().includes('unsafe'), `a política abre exceção: ${politica}`);
      assert.equal(cabecalhos.get('x-content-type-options'), 'nosniff');
    });
  }
  await t.test('o resto da pasta do gateway não é servido', async () => {
    assert.equal((await pedir('GET', '/server.js')).status, 401);
    assert.equal((await pedir('GET', '/..%2fserver.js')).status, 401);
  });
  await t.test('a resposta traz o x-request-id, que a tela mostra', async () => {
    assert.match((await pedir('GET', '/eu', { token: 'tok-alvorada' })).cabecalhos.get('x-request-id') || '', /^[0-9a-f]{6}$/);
  });
});
