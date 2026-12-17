// Banco de acesso (ADR 019): cooperativas e usuários moram no acesso-db, que só o gateway conecta.
// A senha só existe como resultado do scrypt, com sal por usuário. O banco diz quem ainda pode, e com que
// papel, a cada pedido: o token só diz quem é.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// Efeito de cada execução: nenhum. As mudanças feitas direto no banco, e o associado do teste de papel, são desfeitos ao fim de cada teste.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { consultar, DENTRO } = require('./banco');

const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:8080';

async function pedir(metodo, caminho, { token, corpo } = {}) {
  const r = await fetch(GATEWAY + caminho, {
    method: metodo,
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(corpo === undefined ? {} : { 'content-type': 'application/json' }) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(15000),
  });
  const texto = await r.text();
  let dados = null;
  try { dados = JSON.parse(texto); } catch { /* sem JSON */ }
  return { status: r.status, dados, texto };
}
const entrar = async usuario => (await pedir('POST', '/login', { corpo: { usuario, senha: 'lab' } })).dados.token;
const sql = comando => consultar('acesso', comando);

test('banco de acesso', async (t) => {
  await t.test('nenhuma senha fica em texto, e cada usuário tem o seu sal', async () => {
    assert.equal(await sql("SELECT count(*) FROM usuario WHERE hash = 'lab' OR sal = 'lab' OR hash !~ '^[0-9a-f]{128}$'"), '0');
    assert.equal(await sql('SELECT count(DISTINCT sal) = count(*) FROM usuario'), 't');
  });

  await t.test('o token diz quem é, e não o papel', async () => {
    const token = await entrar('ana');
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
    assert.deepEqual(Object.keys(claims).sort(), ['exp', 'iat', 'iss', 'sub', 'tenant']);
  });

  await t.test('o login informa o papel e se a senha ainda é provisória (a tela usa)', async () => {
    const r = await pedir('POST', '/login', { corpo: { usuario: 'ana', senha: 'lab' } });
    assert.equal(r.dados.papel, 'gestor');
    assert.equal(r.dados.provisoria, false);
    assert.equal((await pedir('POST', '/login', { corpo: { usuario: 'carla', senha: 'lab' } })).dados.papel, 'balanceiro');
  });

  await t.test('o papel vale na hora: mudado no banco, o mesmo token passa a poder', async () => {
    const token = await entrar('carla');
    const cadastrar = codigo => pedir('POST', '/associados', { token, corpo: { codigo, nome: 'Teste de papel' } });
    const codigo = 'P' + Date.now().toString(36);
    assert.equal((await cadastrar(codigo)).status, 403);
    try {
      await sql("UPDATE usuario SET papel = 'gestor' WHERE login = 'carla'");
      assert.equal((await cadastrar(codigo)).status, 201);
    } finally {
      await sql("UPDATE usuario SET papel = 'balanceiro' WHERE login = 'carla'");
      await consultar('producao', `DELETE FROM associado WHERE tenant_id = 'alvorada' AND codigo = '${codigo}'`);
    }
    assert.equal((await cadastrar('Q' + codigo)).status, 403);
  });

  await t.test('usuário desativado perde o acesso no pedido seguinte, com o token ainda no prazo', async () => {
    const token = await entrar('carla');
    assert.equal((await pedir('GET', '/cotas', { token })).status, 200);
    try {
      await sql("UPDATE usuario SET ativo = false WHERE login = 'carla'");
      assert.equal((await pedir('GET', '/cotas', { token })).status, 403);
      const r = await pedir('POST', '/login', { corpo: { usuario: 'carla', senha: 'lab' } });
      assert.equal(r.status, 403, 'senha certa de quem está desativado');
    } finally { await sql("UPDATE usuario SET ativo = true WHERE login = 'carla'"); }
    assert.equal((await pedir('GET', '/cotas', { token })).status, 200);
  });

  await t.test('cooperativa desativada: para todos os usuários e para o token fixo', async () => {
    const token = await entrar('ana');
    try {
      await sql("UPDATE cooperativa SET ativa = false WHERE id = 'alvorada'");
      assert.equal((await pedir('GET', '/cotas', { token })).status, 403);
      assert.equal((await pedir('GET', '/cotas', { token: 'tok-alvorada' })).status, 403);
      assert.equal((await pedir('GET', '/cotas', { token: 'tok-burica' })).status, 200, 'a outra segue');
    } finally { await sql("UPDATE cooperativa SET ativa = true WHERE id = 'alvorada'"); }
    assert.equal((await pedir('GET', '/cotas', { token })).status, 200);
  });

  await t.test('o operador só cria o primeiro gestor e dá senha provisória nova a gestor: não lê senha, não toca em balanceiro nem em papel', async () => {
    const operador = { papel: 'app_acesso_operador' };
    const inserir = (login, papel, provisoria) => consultar('acesso',
      `INSERT INTO usuario (login, cooperativa_id, papel, sal, hash, provisoria) VALUES ('${login}', 'alvorada', '${papel}', 'x', 'x', ${provisoria})`, operador);
    await assert.rejects(inserir('op-balanceiro', 'balanceiro', true), /row-level security/);
    await assert.rejects(inserir('op-definitiva', 'gestor', false), /row-level security/);
    await assert.rejects(consultar('acesso', "UPDATE usuario SET hash = 'x' WHERE login = 'ana'", operador), /row-level security/, 'senha de gestor que não vira provisória');
    assert.equal(await consultar('acesso', "WITH a AS (UPDATE usuario SET hash = 'x', provisoria = true WHERE login = 'carla' RETURNING 1) SELECT count(*) FROM a", operador), '0', 'o operador alcançou um balanceiro');
    await assert.rejects(consultar('acesso', "UPDATE usuario SET papel = 'gestor' WHERE login = 'carla'", operador), /permission denied/);
    await assert.rejects(consultar('acesso', 'SELECT hash FROM usuario', operador), /permission denied/);
    try {
      await inserir('op-gestor', 'gestor', true);  // o que o operador pode: um gestor com senha provisória
    } finally { await sql("DELETE FROM usuario WHERE login LIKE 'op-%'"); }
  });

  await t.test('erros de senha simultâneos não furam o limite: no máximo 5 tentativas de senha passam', async () => {
    const login = 'z' + Date.now().toString(36);
    await sql(`INSERT INTO usuario (login, cooperativa_id, papel, sal, hash) SELECT '${login}', cooperativa_id, papel, sal, hash FROM usuario WHERE login = 'ana'`);
    try {
      const r = await Promise.all(Array.from({ length: 25 }, (_, i) => pedir('POST', '/login', { corpo: { usuario: login, senha: 'errada-' + i } })));
      const tentadas = r.filter(x => x.status === 401).length;
      assert.ok(tentadas <= 5, `${tentadas} tentativas de senha passaram do limite de 5`);
      assert.ok(r.every(x => [401, 429].includes(x.status)));
      assert.equal((await pedir('POST', '/login', { corpo: { usuario: login, senha: 'lab' } })).status, 429, 'nem a senha certa entra na espera');
    } finally { await sql(`DELETE FROM usuario WHERE login = '${login}'`); }
  });

  // Só da máquina: de dentro do Compose não há como parar um serviço. O gateway tem de sobreviver à queda do banco.
  await t.test('sem o banco de acesso, toda rota com token e o login respondem 503, e o gateway segue de pé', { skip: DENTRO && 'só da máquina' }, async () => {
    const compose = (...a) => execFileSync('docker', ['compose', ...a], { stdio: 'ignore', timeout: 60000 });
    const token = await entrar('ana');
    compose('stop', 'acesso-db');
    try {
      assert.equal((await pedir('GET', '/cotas', { token })).status, 503);
      assert.equal((await pedir('GET', '/cotas', { token: 'tok-alvorada' })).status, 503);
      assert.equal((await pedir('POST', '/login', { corpo: { usuario: 'ana', senha: 'lab' } })).status, 503);
      assert.equal((await pedir('GET', '/saude')).status, 200, 'o gateway caiu junto com o banco');
    } finally { compose('start', 'acesso-db'); }
    let volta = 0;
    for (let i = 0; i < 40 && volta !== 200; i++) {
      volta = (await pedir('GET', '/cotas', { token: 'tok-alvorada' })).status;
      if (volta !== 200) await new Promise(r => setTimeout(r, 500));
    }
    assert.equal(volta, 200, 'o gateway não voltou a atender depois que o banco voltou');
  });
});
