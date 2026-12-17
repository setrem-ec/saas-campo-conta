// Papéis, associado e cota (docs/especificacao-cadastro.md, parte 1; critérios 1 a 7).
// O gestor cadastra associado e cota. O balanceiro e o token fixo só consultam e registram entrega.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// Efeito de cada execução: associados, cotas e entregas novas, com código único por execução, nas
// duas cooperativas. As taxas das entregas aparecem na cobrança.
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
  try { dados = JSON.parse(texto); } catch { /* resposta que não é JSON */ }
  return { status: r.status, dados, texto };
}

async function entrar(usuario) {
  const r = await pedir('POST', '/login', { corpo: { usuario, senha: 'lab' } });
  assert.equal(r.status, 200, `login de ${usuario}`);
  return r.dados.token;
}

const unico = () => 'T' + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');  // 1 + 8 + 10 = 19 caracteres, dentro dos 20
const cotaDe = async (token, codigo) => (await pedir('GET', '/cotas', { token })).dados.cotas.find(c => c.associado === codigo);

test('associado e cota', async (t) => {
  const gestor = await entrar('ana');          // Alvorada, gestora
  const balanceiro = await entrar('carla');    // Alvorada, balanceira
  const gestorBurica = await entrar('beto');   // Buricá, gestor
  const fixo = 'tok-alvorada';

  await t.test('1. o gestor cadastra associado e cota, registra entrega e vê a taxa', async () => {
    const codigo = unico();
    const a = await pedir('POST', '/associados', { token: gestor, corpo: { codigo, nome: 'Maria da Silva' } });
    assert.equal(a.status, 201);
    assert.equal((await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 5000 } })).status, 201);
    assert.equal((await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 6000 } })).status, 200, 'mudar a cota existente é 200');
    const e = await pedir('POST', '/entregas', { token: balanceiro, corpo: { associado: codigo, safra: '2026', kg: 400 } });
    assert.equal(e.status, 201, 'o balanceiro registra entrega');
    const lista = await pedir('GET', '/associados', { token: balanceiro });
    assert.equal(lista.status, 200, 'o balanceiro vê os associados');
    assert.ok(lista.dados.associados.some(x => x.codigo === codigo && x.nome === 'Maria da Silva'));
    // a taxa chega por evento: espera até 10 s
    let taxa;
    for (let i = 0; i < 40 && !taxa; i++) {
      taxa = (await pedir('GET', '/taxas', { token: gestor })).dados.taxas?.find(x => x.associado === codigo);
      if (!taxa) await new Promise(r => setTimeout(r, 250));
    }
    assert.ok(taxa, 'a entrega virou taxa');
  });

  await t.test('2. balanceiro e token fixo recebem 403 nas três rotas de escrita, e nada muda', async () => {
    const codigo = unico();
    const existente = unico();
    await pedir('POST', '/associados', { token: gestor, corpo: { codigo: existente, nome: 'Original' } });
    for (const token of [balanceiro, fixo]) {
      for (const [metodo, caminho, corpo] of [
        ['POST', '/associados', { codigo, nome: 'Intruso' }],
        ['PUT', `/associados/${existente}`, { nome: 'Trocado' }],
        ['PUT', `/cotas/${existente}/2026`, { limite_kg: 10 }],
      ]) {
        const r = await pedir(metodo, caminho, { token, corpo });
        assert.equal(r.status, 403, `${metodo} ${caminho} com ${token.slice(0, 8)}`);
        assert.match(r.dados.erro, /gestor/, 'a resposta diz o papel que a rota pede');
      }
    }
    const lista = (await pedir('GET', '/associados', { token: gestor })).dados.associados;
    assert.ok(!lista.some(x => x.codigo === codigo), 'o intruso não entrou');
    assert.equal(lista.find(x => x.codigo === existente).nome, 'Original');
    assert.equal(await cotaDe(gestor, existente), undefined, 'nenhuma cota nasceu');
  });

  await t.test('3. cota menor do que o entregue recebe 422 com o total; igual vale e trava a entrega', async () => {
    const codigo = unico();
    await pedir('POST', '/associados', { token: gestor, corpo: { codigo, nome: 'Entregador' } });
    await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 1000 } });
    assert.equal((await pedir('POST', '/entregas', { token: gestor, corpo: { associado: codigo, safra: '2026', kg: 600 } })).status, 201);
    const baixa = await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 500 } });
    assert.equal(baixa.status, 422);
    assert.match(baixa.texto, /600/, 'a resposta diz o total entregue');
    assert.equal((await cotaDe(gestor, codigo)).limite_kg, 1000, 'a cota não mudou');
    assert.equal((await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 600 } })).status, 200);
    assert.equal((await pedir('POST', '/entregas', { token: gestor, corpo: { associado: codigo, safra: '2026', kg: 1 } })).status, 422, 'a cota cheia trava');
  });

  await t.test('4. entrega e redução de cota ao mesmo tempo nunca deixam o entregue acima da cota', async () => {
    const codigo = unico();
    await pedir('POST', '/associados', { token: gestor, corpo: { codigo, nome: 'Corrida' } });
    await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 2000 } });
    const pedidos = [];
    for (let i = 0; i < 10; i++) {
      pedidos.push(pedir('POST', '/entregas', { token: gestor, corpo: { associado: codigo, safra: '2026', kg: 100 } }));
      pedidos.push(pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 2000 - 150 * (i + 1) } }));
    }
    const respostas = await Promise.all(pedidos);
    const entregas = respostas.filter((_, i) => i % 2 === 0), reducoes = respostas.filter((_, i) => i % 2 === 1);
    for (const r of respostas) assert.ok([200, 201, 422].includes(r.status), `resposta inesperada ${r.status}: ${r.texto}`);
    assert.ok(entregas.some(r => r.status === 201), 'nenhuma entrega foi aceita: o teste não exercitou a corrida');
    assert.ok(reducoes.some(r => r.status === 200), 'nenhuma redução foi aceita: o teste não exercitou a corrida');
    const c = await cotaDe(gestor, codigo);
    assert.ok(c.entregue_kg <= c.limite_kg, `entregue ${c.entregue_kg} acima da cota ${c.limite_kg}`);
  });

  await t.test('5. o gestor da Buricá não vê nem altera associado ou cota da Alvorada, nem com o filtro do código desligado', async () => {
    const codigo = unico();
    await pedir('POST', '/associados', { token: gestor, corpo: { codigo, nome: 'So da Alvorada' } });
    await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 100 } });
    const tentar = async () => {
      const lista = (await pedir('GET', '/associados', { token: gestorBurica })).dados.associados;
      assert.ok(!lista.some(x => x.codigo === codigo), 'a Buricá viu o associado da Alvorada');
      assert.equal((await pedir('PUT', `/associados/${codigo}`, { token: gestorBurica, corpo: { nome: 'Roubado' } })).status, 404);
      assert.equal((await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestorBurica, corpo: { limite_kg: 1 } })).status, 404);
    };
    await tentar();
    const chave = valor => pedir('POST', `/chaves/filtro-app/${valor}`, { base: PAINEL, cabecalhos: { authorization: OPERADOR } });
    try {
      const desligado = await chave('off');
      assert.equal(desligado.status, 200, 'o painel não desligou o filtro');
      assert.equal(desligado.dados['filtro-app'], 'off');
      await tentar();
    } finally {
      const ligado = await chave('on');
      assert.equal(ligado.status, 200, 'o filtro não voltou a ligar');
      assert.equal(ligado.dados['filtro-app'], 'on');
    }
    assert.equal((await cotaDe(gestor, codigo)).limite_kg, 100);
  });

  await t.test('6. o mesmo código pode existir em duas cooperativas, com nomes diferentes; repetido na mesma dá 409', async () => {
    const codigo = unico();
    assert.equal((await pedir('POST', '/associados', { token: gestor, corpo: { codigo, nome: 'Da Alvorada' } })).status, 201);
    assert.equal((await pedir('POST', '/associados', { token: gestorBurica, corpo: { codigo, nome: 'Da Buricá' } })).status, 201);
    assert.equal((await pedir('POST', '/associados', { token: gestor, corpo: { codigo, nome: 'Outra vez' } })).status, 409);
    const nomeEm = async token => (await pedir('GET', '/associados', { token })).dados.associados.find(x => x.codigo === codigo).nome;
    assert.equal(await nomeEm(gestor), 'Da Alvorada');
    assert.equal(await nomeEm(gestorBurica), 'Da Buricá');
    const c = await pedir('PUT', `/associados/${codigo}`, { token: gestor, corpo: { nome: 'Corrigido' } });
    assert.equal(c.status, 200);
    assert.equal(c.dados.nome, 'Corrigido');
  });

  await t.test('7. o nome do associado não aparece no evento, na cobrança nem nas respostas de cota e entrega', async () => {
    const codigo = unico();
    const nome = 'Nome Secreto ' + codigo;
    await pedir('POST', '/associados', { token: gestor, corpo: { codigo, nome } });
    await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 300 } });
    await pedir('POST', '/entregas', { token: gestor, corpo: { associado: codigo, safra: '2026', kg: 10 } });
    for (const rota of ['/cotas', '/entregas', '/taxas', '/relatorio']) {
      assert.ok(!(await pedir('GET', rota, { token: gestor })).texto.includes(nome), `o nome vazou em ${rota}`);
    }
    assert.equal(await consultar('producao', `SELECT count(*) FROM outbox WHERE payload::text LIKE '%${nome}%'`), '0', 'o nome foi para o evento');
    assert.equal(await consultar('cobranca', `SELECT count(*) FROM taxa WHERE taxa::text LIKE '%${nome}%'`), '0', 'o nome foi para a cobrança');
  });

  await t.test('entradas inválidas recebem 422; associado que não existe, 404', async () => {
    const codigo = unico();
    await pedir('POST', '/associados', { token: gestor, corpo: { codigo, nome: 'Valido' } });
    for (const corpo of [{ codigo: '', nome: 'x' }, { codigo: 'a'.repeat(21), nome: 'x' }, { codigo: 'com espaco', nome: 'x' }, { codigo: unico(), nome: '' }, { codigo: unico(), nome: 'n'.repeat(101) }, { codigo: ['a'], nome: 'x' }]) {
      assert.equal((await pedir('POST', '/associados', { token: gestor, corpo })).status, 422, JSON.stringify(corpo).slice(0, 60));
    }
    for (const limite_kg of [0, -5, 1.5, '100', 1000000001, null]) {
      assert.equal((await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg } })).status, 422, `limite ${limite_kg}`);
    }
    assert.equal((await pedir('PUT', `/cotas/${codigo}/26`, { token: gestor, corpo: { limite_kg: 10 } })).status, 422, 'safra com dois algarismos');
    assert.equal((await pedir('PUT', `/associados/${codigo}`, { token: gestor, corpo: { nome: '' } })).status, 422);
    assert.equal((await pedir('PUT', `/associados/${codigo}/extra`, { token: gestor, corpo: { nome: 'Trocado por rota errada' } })).status, 404, 'segmento a mais no endereço');
    assert.equal((await pedir('GET', '/associados', { token: gestor })).dados.associados.find(x => x.codigo === codigo).nome, 'Valido', 'a rota errada alterou o nome');
    assert.equal((await pedir('PUT', '/associados/NAOEXISTE9', { token: gestor, corpo: { nome: 'x' } })).status, 404);
    assert.equal((await pedir('PUT', '/cotas/NAOEXISTE9/2026', { token: gestor, corpo: { limite_kg: 10 } })).status, 404);
    assert.equal((await pedir('PUT', `/cotas/${codigo}/2026`, { token: gestor, corpo: { limite_kg: 1000000000 } })).status, 201, 'o teto vale');
  });
});
