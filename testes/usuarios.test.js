// Usuários da cooperativa, desativação e senha provisória nova (docs/especificacao-cadastro.md, parte 2; critérios 8 inteiro, 11, 12 e 13).
// O gestor cadastra e desativa pessoas da cooperativa dele; o operador desativa a cooperativa e dá senha nova ao gestor.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// Efeito de cada execução: abre uma cooperativa de teste e a apaga ao fim (nos três bancos).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { consultar } = require('./banco');

const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:8080';
const PAINEL = process.env.PAINEL_URL || 'http://127.0.0.1:8081';
const OPERADOR = 'Basic ' + Buffer.from('operador:' + (process.env.SEGREDO_OPERADOR || 'bancada-operador')).toString('base64');

async function pedir(metodo, caminho, { token, corpo, base = GATEWAY, cabecalhos = {} } = {}) {
  const r = await fetch(base + caminho, {
    method: metodo,
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(corpo === undefined ? {} : { 'content-type': 'application/json' }), ...cabecalhos },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(15000),
  });
  const texto = await r.text();
  let dados = null;
  try { dados = JSON.parse(texto); } catch { /* sem JSON */ }
  return { status: r.status, dados, texto };
}
const painel = (metodo, caminho, corpo) => pedir(metodo, caminho, { base: PAINEL, corpo, cabecalhos: { authorization: OPERADOR } });
const entrar = (usuario, senha) => pedir('POST', '/login', { corpo: { usuario, senha } });
const trocar = (token, atual, nova) => pedir('POST', '/senha', { token, corpo: { atual, nova } });

// Entra com a provisória, troca por uma definitiva e devolve o token.
async function ativar(login, provisoria, definitiva = 'senha-definitiva-' + login.length) {
  const tk = (await entrar(login, provisoria)).dados.token;
  assert.equal((await trocar(tk, provisoria, definitiva)).status, 200);
  return (await entrar(login, definitiva)).dados.token;
}

test('usuários da cooperativa', async (t) => {
  const id = 'u' + crypto.randomBytes(6).toString('hex');
  t.after(async () => {
    await consultar('producao', `DELETE FROM outbox WHERE tenant_id = '${id}'`).catch(() => {});
    for (const tabela of ['entrega', 'cota', 'associado']) await consultar('producao', `DELETE FROM ${tabela} WHERE tenant_id = '${id}'`).catch(() => {});
    await consultar('acesso', `DELETE FROM usuario WHERE cooperativa_id = '${id}'`);
    await consultar('acesso', `DELETE FROM cooperativa WHERE id = '${id}'`);
  });
  const aberta = (await painel('POST', '/cooperativas', { id, nome: 'Usuarios de Teste', gestor: 'gina' })).dados;
  const gestor = await ativar(aberta.login, aberta.senha_provisoria);
  const ana = (await entrar('ana', 'lab')).dados.token;  // gestora da Alvorada
  let bia;  // balanceira, criada abaixo

  await t.test('4. o gestor cria o acesso de um balanceiro, sem saber a senha definitiva', async () => {
    const r = await pedir('POST', '/usuarios', { token: gestor, corpo: { nome: 'bia', papel: 'balanceiro' } });
    assert.equal(r.status, 201);
    assert.equal(r.dados.login, `bia@${id}`);
    assert.ok(r.dados.senha_provisoria.length >= 10);
    assert.equal((await pedir('POST', '/usuarios', { token: gestor, corpo: { nome: 'bia', papel: 'gestor' } })).status, 409, 'login repetido');
    for (const corpo of [{ nome: '', papel: 'gestor' }, { nome: 'Com Espaco', papel: 'gestor' }, { nome: 'a@b', papel: 'gestor' }, { nome: 'x', papel: 'chefe' }, { nome: 'x' }, { nome: ['x'], papel: 'gestor' }]) {
      assert.equal((await pedir('POST', '/usuarios', { token: gestor, corpo })).status, 422, JSON.stringify(corpo));
    }
    bia = await ativar(r.dados.login, r.dados.senha_provisoria);
    assert.equal((await pedir('GET', '/associados', { token: bia })).status, 200, 'o balanceiro vê os associados');
    assert.equal((await pedir('POST', '/associados', { token: bia, corpo: { codigo: 'B-1', nome: 'x' } })).status, 403);
  });

  await t.test('a lista de usuários é do gestor e nunca mostra senha', async () => {
    const r = await pedir('GET', '/usuarios', { token: gestor });
    assert.equal(r.status, 200);
    assert.deepEqual(r.dados.usuarios.map(u => [u.login, u.papel, u.ativo]).sort(), [[`bia@${id}`, 'balanceiro', true], [`gina@${id}`, 'gestor', true]]);
    assert.ok(r.dados.usuarios.every(u => !('hash' in u) && !('sal' in u) && !('senha' in u)));
    assert.equal((await pedir('GET', '/usuarios', { token: bia })).status, 403);
    assert.equal((await pedir('POST', '/usuarios', { token: bia, corpo: { nome: 'x', papel: 'gestor' } })).status, 403);
    assert.equal((await pedir('POST', '/usuarios/gina@' + id + '/situacao', { token: bia, corpo: { ativo: false } })).status, 403);
    assert.equal((await pedir('GET', '/usuarios', { token: 'tok-alvorada' })).status, 403);
  });

  await t.test('13. o gestor de outra cooperativa recebe 404, sem saber se o usuário existe', async () => {
    const existente = await pedir('POST', `/usuarios/bia@${id}/senha`, { token: ana });
    const inexistente = await pedir('POST', `/usuarios/ninguem@${id}/senha`, { token: ana });
    assert.equal(existente.status, 404);
    assert.deepEqual(existente.dados, inexistente.dados);
    assert.equal((await pedir('POST', `/usuarios/bia@${id}/situacao`, { token: ana, corpo: { ativo: false } })).status, 404);
    assert.equal((await pedir('GET', '/usuarios', { token: ana })).dados.usuarios.some(u => u.login.endsWith('@' + id)), false);
    assert.equal((await pedir('POST', `/usuarios/bia@${id}/situacao`, { token: bia })).status, 403);
    assert.equal(await consultar('acesso', `SELECT ativo FROM usuario WHERE login = 'bia@${id}'`), 't');
  });

  await t.test('11. desativado perde o acesso no pedido seguinte, com o token ainda no prazo; reativado volta', async () => {
    assert.equal((await pedir('POST', `/usuarios/bia@${id}/situacao`, { token: gestor, corpo: { ativo: false } })).status, 200);
    assert.equal((await pedir('GET', '/associados', { token: bia })).status, 403);
    assert.equal((await entrar(`bia@${id}`, 'senha-definitiva-' + `bia@${id}`.length)).status, 403, 'senha certa de quem está desativado');
    assert.equal((await entrar(`bia@${id}`, 'errada')).status, 401, 'senha errada segue 401');
    assert.equal((await pedir('POST', `/usuarios/bia@${id}/situacao`, { token: gestor, corpo: { ativo: 'sim' } })).status, 422);
    assert.equal((await pedir('POST', `/usuarios/bia@${id}/situacao`, { token: gestor, corpo: { ativo: true } })).status, 200);
    assert.equal((await pedir('GET', '/associados', { token: bia })).status, 200);
  });

  await t.test('senha provisória nova: a antiga cai, e a pessoa só consegue trocá-la', async () => {
    const r = await pedir('POST', `/usuarios/bia@${id}/senha`, { token: gestor });
    assert.equal(r.status, 200);
    assert.ok(r.dados.senha_provisoria.length >= 10);
    assert.equal((await entrar(`bia@${id}`, 'senha-definitiva-' + `bia@${id}`.length)).status, 401);
    const tk = (await entrar(`bia@${id}`, r.dados.senha_provisoria)).dados.token;
    assert.equal((await pedir('GET', '/associados', { token: tk })).status, 403, 'a provisória só troca a senha');
  });

  await t.test('12. o gestor não desativa o último gestor ativo', async () => {
    const eu = `gina@${id}`;
    assert.equal((await pedir('POST', `/usuarios/${eu}/situacao`, { token: gestor, corpo: { ativo: false } })).status, 422);
    const hugo = (await pedir('POST', '/usuarios', { token: gestor, corpo: { nome: 'hugo', papel: 'gestor' } })).dados;
    assert.equal((await pedir('POST', `/usuarios/${eu}/situacao`, { token: gestor, corpo: { ativo: false } })).status, 200, 'com outro gestor ativo, vale');
    const tkHugo = await ativar(hugo.login, hugo.senha_provisoria);
    assert.equal((await pedir('POST', `/usuarios/${hugo.login}/situacao`, { token: tkHugo, corpo: { ativo: false } })).status, 422, 'agora o Hugo é o último');
    assert.equal((await pedir('POST', `/usuarios/${eu}/situacao`, { token: tkHugo, corpo: { ativo: true } })).status, 200);
  });

  await t.test('cooperativa desativada: nenhum usuário entra; reativada, tudo volta (nada se perde)', async () => {
    assert.equal((await painel('POST', `/cooperativas/${id}/situacao`, { ativa: false })).status, 200);
    assert.equal((await pedir('GET', '/associados', { token: gestor })).status, 403);
    assert.equal((await entrar(`gina@${id}`, 'senha-definitiva-' + `gina@${id}`.length)).status, 403);
    assert.equal((await painel('POST', `/cooperativas/${id}/situacao`, { ativa: 'talvez' })).status, 422);
    assert.equal((await painel('POST', '/cooperativas/nao-existe/situacao', { ativa: false })).status, 404);
    assert.equal((await painel('POST', `/cooperativas/${id}/situacao`, { ativa: true })).status, 200);
    assert.equal((await pedir('GET', '/associados', { token: gestor })).status, 200);
  });

  await t.test('o operador dá senha provisória nova a um gestor, e só a gestor', async () => {
    const r = await painel('POST', `/cooperativas/${id}/gestores/gina@${id}/senha`);
    assert.equal(r.status, 200);
    assert.ok(r.dados.senha_provisoria.length >= 10);
    assert.equal((await entrar(`gina@${id}`, r.dados.senha_provisoria)).status, 200);
    assert.equal((await painel('POST', `/cooperativas/${id}/gestores/bia@${id}/senha`)).status, 404, 'balanceiro não é gestor');
    assert.equal((await painel('POST', `/cooperativas/${id}/gestores/ana/senha`)).status, 404, 'gestor de outra cooperativa');
    assert.equal((await painel('POST', `/cooperativas/${id}/gestores/ninguem@${id}/senha`)).status, 404);
    assert.equal((await pedir('POST', `/cooperativas/${id}/situacao`, { base: PAINEL, corpo: { ativa: false } })).status, 401, 'sem o segredo de operador');
  });
});
