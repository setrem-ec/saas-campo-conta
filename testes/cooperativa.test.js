// Abrir cooperativa, senha provisória e troca de senha (docs/especificacao-cadastro.md, parte 2; critérios 8 (sem o balanceiro), 9, 10 e 14).
// O operador abre a cooperativa pela porta 8081, com o segredo de operador, e recebe o login e a senha provisória do primeiro gestor.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// Efeito de cada execução: abre duas cooperativas de teste e as apaga ao fim (nos três bancos).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { consultar, DENTRO } = require('./banco');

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
const abrir = corpo => pedir('POST', '/cooperativas', { base: PAINEL, corpo, cabecalhos: { authorization: OPERADOR } });
const entrar = (usuario, senha) => pedir('POST', '/login', { corpo: { usuario, senha } });
const trocar = (token, atual, nova) => pedir('POST', '/senha', { token, corpo: { atual, nova } });
const nova = () => 'c' + crypto.randomBytes(6).toString('hex');  // 13 caracteres

test('abrir cooperativa e trocar a senha', async (t) => {
  const id = nova(), outra = nova();
  t.after(async () => {
    for (const c of [id, outra]) {
      await consultar('producao', `DELETE FROM outbox WHERE tenant_id = '${c}'`).catch(() => {});
      await consultar('producao', `DELETE FROM entrega WHERE tenant_id = '${c}'`).catch(() => {});
      await consultar('producao', `DELETE FROM cota WHERE tenant_id = '${c}'`).catch(() => {});
      await consultar('producao', `DELETE FROM associado WHERE tenant_id = '${c}'`).catch(() => {});
      await consultar('cobranca', `DELETE FROM taxa WHERE tenant_id = '${c}'`).catch(() => {});
      await consultar('cobranca', `DELETE FROM evento_processado WHERE tenant_id = '${c}'`).catch(() => {});
      await consultar('acesso', `DELETE FROM usuario WHERE cooperativa_id = '${c}'`);
      await consultar('acesso', `DELETE FROM cooperativa WHERE id = '${c}'`);
    }
  });

  const aberta = await abrir({ id, nome: 'Cooperativa de Teste', gestor: 'maria' });
  await t.test('o operador abre a cooperativa e recebe o login e a senha provisória do primeiro gestor', () => {
    assert.equal(aberta.status, 201);
    assert.equal(aberta.dados.login, `maria@${id}`);
    assert.ok(aberta.dados.senha_provisoria.length >= 10);
  });
  const login = aberta.dados.login, provisoria = aberta.dados.senha_provisoria;

  await t.test('sem o segredo de operador, 401; id repetido, 409; entradas inválidas, 422', async () => {
    assert.equal((await pedir('POST', '/cooperativas', { base: PAINEL, corpo: { id: nova(), nome: 'X', gestor: 'a' } })).status, 401);
    assert.equal((await abrir({ id, nome: 'Outra', gestor: 'joao' })).status, 409);
    for (const corpo of [
      { id: 'Maiuscula', nome: 'X', gestor: 'maria' }, { id: 'ab', nome: 'X', gestor: 'maria' }, { id: '1abc', nome: 'X', gestor: 'maria' },
      { id: 'a' + 'b'.repeat(30), nome: 'X', gestor: 'maria' }, { id: nova(), nome: '', gestor: 'maria' }, { id: nova(), nome: 'n'.repeat(101), gestor: 'maria' },
      { id: nova(), nome: 'X', gestor: 'Com Espaço' }, { id: nova(), nome: 'X', gestor: '' }, { id: nova(), nome: 'X', gestor: 'a@b' }, { id: ['x'], nome: 'X', gestor: 'maria' },
    ]) assert.equal((await abrir(corpo)).status, 422, JSON.stringify(corpo).slice(0, 70));
  });

  await t.test('a lista de cooperativas mostra as de exemplo e a nova', async () => {
    const r = await pedir('GET', '/cooperativas', { base: PAINEL, cabecalhos: { authorization: OPERADOR } });
    assert.equal(r.status, 200);
    const ids = r.dados.cooperativas.map(c => c.id);
    assert.ok(['alvorada', 'burica', id].every(x => ids.includes(x)));
    assert.ok(r.dados.cooperativas.every(c => !('hash' in c) && !('senha' in c)));
  });

  let token;
  await t.test('9. com a senha provisória, toda rota menos a troca responde 403', async () => {
    const e = await entrar(login, provisoria);
    assert.equal(e.status, 200);
    token = e.dados.token;
    for (const [metodo, caminho, corpo] of [['GET', '/cotas'], ['GET', '/associados'], ['POST', '/associados', { codigo: 'X1', nome: 'x' }], ['GET', '/relatorio'], ['POST', '/entregas', { associado: 'X1', kg: 1 }]]) {
      const r = await pedir(metodo, caminho, { token, corpo });
      assert.equal(r.status, 403, `${metodo} ${caminho}`);
      assert.match(r.dados.erro, /troque a senha/);
    }
  });

  await t.test('a troca recusa senha atual errada (401), nova curta ou igual à atual (422), e token fixo (403)', async () => {
    assert.equal((await trocar(token, 'errada-errada', 'uma-senha-nova-1')).status, 401);
    assert.equal((await trocar(token, provisoria, 'curta')).status, 422);
    assert.equal((await trocar(token, provisoria, provisoria)).status, 422);
    assert.equal((await trocar(token, provisoria, 12345678901)).status, 422);
    assert.equal((await trocar('tok-alvorada', 'lab', 'uma-senha-nova-1')).status, 403);
    assert.equal((await pedir('POST', '/senha', { corpo: { atual: 'a', nova: 'b' } })).status, 401);
  });

  const definitiva = 'uma-senha-nova-1';
  await t.test('9. depois da troca, a provisória não entra mais, a nova entra, e o gestor cadastra e registra entrega', async () => {
    assert.equal((await trocar(token, provisoria, definitiva)).status, 200);
    assert.equal((await entrar(login, provisoria)).status, 401);
    const e = await entrar(login, definitiva);
    assert.equal(e.status, 200);
    token = e.dados.token;
    assert.equal((await pedir('POST', '/associados', { token, corpo: { codigo: 'M-1', nome: 'Primeiro' } })).status, 201);
    assert.equal((await pedir('PUT', '/cotas/M-1/2026', { token, corpo: { limite_kg: 500 } })).status, 201);
    assert.equal((await pedir('POST', '/entregas', { token, corpo: { associado: 'M-1', safra: '2026', kg: 100 } })).status, 201);
    const cotas = (await pedir('GET', '/cotas', { token })).dados.cotas;
    assert.deepEqual(cotas.map(c => [c.associado, c.entregue_kg]), [['M-1', 100]]);
  });

  await t.test('8. a cooperativa nova não vê nada das outras, e as outras não veem a dela', async () => {
    const alvorada = (await entrar('ana', 'lab')).dados.token;
    assert.ok(!(await pedir('GET', '/associados', { token: alvorada })).dados.associados.some(a => a.codigo === 'M-1'));
    assert.ok(!(await pedir('GET', '/cotas', { token: alvorada })).dados.cotas.some(c => c.associado === 'M-1'));
    const cotas = (await pedir('GET', '/cotas', { token })).dados.cotas;
    assert.ok(cotas.every(c => c.tenant_id === id), 'a nova viu cota de outra cooperativa');
    assert.equal((await pedir('GET', '/relatorio', { token })).dados.tenant, id);
  });

  await t.test('10. nenhuma senha aparece no banco nem no log', async () => {
    for (const senha of [provisoria, definitiva]) {
      assert.equal(await consultar('acesso', `SELECT count(*) FROM usuario u WHERE u::text LIKE '%${senha}%'`), '0', 'a senha apareceu em alguma coluna do usuário');
    }
    assert.equal(await consultar('acesso', `SELECT provisoria FROM usuario WHERE login = '${login}'`), 'f', 'a senha segue provisória depois da troca');
    if (!DENTRO) {
      const log = execFileSync('docker', ['compose', 'logs', '--no-color', 'gateway'], { encoding: 'utf8', maxBuffer: 20e6 });
      for (const senha of [provisoria, definitiva]) assert.ok(!log.includes(senha), 'uma senha apareceu no log do gateway');
    }
  });

  await t.test('senha errada na troca conta como erro de login: depois de 5, nem a certa entra', async () => {
    const b = await abrir({ id: outra, nome: 'Segunda de Teste', gestor: 'joao' });
    assert.equal(b.status, 201);
    const tk = (await entrar(b.dados.login, b.dados.senha_provisoria)).dados.token;
    for (let i = 0; i < 5; i++) assert.equal((await trocar(tk, 'senha-errada-' + i, 'outra-senha-nova-1')).status, 401);
    assert.equal((await entrar(b.dados.login, b.dados.senha_provisoria)).status, 429);
  });

  await t.test('14. senha errada demora o mesmo para usuário que existe e que não existe', async () => {
    const medir = async usuario => {
      const t0 = process.hrtime.bigint();
      await entrar(usuario, 'senha-errada');
      return Number(process.hrtime.bigint() - t0) / 1e6;
    };
    const mediana = v => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
    const existe = [], inexistente = [];
    for (let rodada = 0; rodada < 3; rodada++) {
      for (let i = 0; i < 3; i++) { existe.push(await medir('beto')); inexistente.push(await medir('ninguem@' + id)); }
      assert.equal((await entrar('beto', 'lab')).status, 200);  // um acerto zera a contagem de erros seguidos
    }
    const a = mediana(existe), b = mediana(inexistente);
    assert.ok(Math.abs(a - b) < Math.max(40, 0.5 * Math.max(a, b)), `existe ${a.toFixed(0)} ms, não existe ${b.toFixed(0)} ms`);
  });
});
