// Servico PRODUCAO (o core do CampoConta): registra entregas contra a cota.
// Dono do banco producao-db. Ninguem mais le essas tabelas.
const http = require('http');
const { Pool } = require('pg');
const { log, lerEntrada, responder, chamar, dormir, assinar, assinaturaConfere, operadorConfere, exigirSegredo } = require('../comum/util');
const { Cota } = require('./cota');
const { payloadEntregaRegistrada, corpoDoEvento } = require('./evento');

const S = 'producao';
const COBRANCA_URL = process.env.COBRANCA_URL;
const SEGREDO_EVENTOS = exigirSegredo('SEGREDO_EVENTOS');  // assina os eventos que vao a cobranca
const SEGREDO_GATEWAY = exigirSegredo('SEGREDO_GATEWAY');  // confere o tenant escrito pelo gateway
const SEGREDO_OPERADOR = exigirSegredo('SEGREDO_OPERADOR');  // rotas /lab, so o painel do laboratorio
const conexao = { host: process.env.DB_HOST, database: 'producao', user: 'app_producao', password: 'lab' };
const POOL_MAX = Number(process.env.POOL_MAX || 20);  // conexoes do banco para as requisicoes
const pool = new Pool({ ...conexao, max: POOL_MAX });  // atende as requisicoes
const poolRelay = new Pool({ ...conexao, user: 'app_relay', max: 1 });  // so o relay: le a outbox inteira (ADR 015)

// Chaves do laboratorio (mudam pelo painel :8081, nunca pelo produto).
const chaves = { 'filtro-app': 'on', 'relay-duplica': 'off' };

// Toda consulta de tenant roda dentro de uma transacao que diz ao banco QUEM e o tenant.
// E esse app.tenant que a politica de RLS do init.sql consulta.
async function comTenant(tenant, trabalho) {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query("SELECT set_config('app.tenant', $1, true)", [tenant]);
    const resultado = await trabalho(cliente);
    await cliente.query('COMMIT');
    return resultado;
  } catch (erro) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally {
    cliente.release();
  }
}

// Primeira camada de isolamento: o WHERE do codigo. A chave filtro-app=off simula
// o dev que esqueceu esse WHERE numa consulta.
function filtro(tenant) {
  return chaves['filtro-app'] === 'on'
    ? { sql: ' WHERE tenant_id = $1', params: [tenant] }
    : { sql: '', params: [] };
}

async function listarCotas(tenant) {
  const f = filtro(tenant);
  return comTenant(tenant, async c =>
    (await c.query('SELECT tenant_id, associado, safra, limite_kg, entregue_kg FROM cota' + f.sql + ' ORDER BY id', f.params)).rows);
}

async function listarEntregas(tenant) {
  const f = filtro(tenant);
  return comTenant(tenant, async c =>
    (await c.query('SELECT id, tenant_id, associado, safra, kg FROM entrega' + f.sql + ' ORDER BY id', f.params)).rows);
}

async function buscarEntrega(tenant, id) {
  return comTenant(tenant, async c =>
    (await c.query('SELECT id, tenant_id, associado, safra, kg FROM entrega WHERE id = $1 AND tenant_id = $2', [id, tenant])).rows[0]);
}

// O caso de uso central. Tres gravacoes, UMA transacao: cota, entrega e evento.
// Ou as tres acontecem, ou nenhuma - e por isso que o evento nunca se perde.
async function registrarEntrega(tenant, { associado, safra, kg }) {
  return comTenant(tenant, async c => {
    const linha = (await c.query(
      'SELECT id, limite_kg, entregue_kg FROM cota WHERE tenant_id = $1 AND associado = $2 AND safra = $3 FOR UPDATE',
      [tenant, associado, safra])).rows[0];
    if (!linha) { const e = new Error('cota nao encontrada para este associado e safra'); e.status = 404; throw e; }

    const cota = new Cota({ associado, safra, limiteKg: linha.limite_kg, entregueKg: linha.entregue_kg });
    try { cota.registrarEntrega(kg); } catch (e) { e.status = 422; throw e; }

    await c.query('UPDATE cota SET entregue_kg = $1 WHERE id = $2', [cota.entregueKg, linha.id]);
    const entrega = (await c.query(
      'INSERT INTO entrega (tenant_id, associado, safra, kg) VALUES ($1, $2, $3, $4) RETURNING id',
      [tenant, associado, safra, kg])).rows[0];
    const evento = (await c.query(
      "INSERT INTO outbox (tipo, tenant_id, payload) VALUES ('EntregaRegistrada', $1, $2) RETURNING id",
      [tenant, payloadEntregaRegistrada({ entrega_id: entrega.id, associado, safra, kg })])).rows[0];
    return { entrega_id: entrega.id, evento_id: Number(evento.id), entregue_kg: cota.entregueKg, limite_kg: cota.limiteKg };
  });
}

// ---- Cadastro (especificacao-cadastro.md, parte 1). Quem pode e conferido no gateway (ADR 013). ----
const recusar = (status, mensagem) => Object.assign(new Error(mensagem), { status });
const CODIGO = /^[A-Za-z0-9-]{1,20}$/;
const nomeValido = nome => typeof nome === 'string' && nome.trim().length >= 1 && nome.length <= 100;

async function listarAssociados(tenant) {
  const f = filtro(tenant);
  return comTenant(tenant, async c => (await c.query('SELECT codigo, nome FROM associado' + f.sql + ' ORDER BY codigo', f.params)).rows);
}

async function criarAssociado(tenant, { codigo, nome }) {
  if (typeof codigo !== 'string' || !CODIGO.test(codigo)) throw recusar(422, 'codigo deve ter de 1 a 20 letras, numeros ou hifen');
  if (!nomeValido(nome)) throw recusar(422, 'nome deve ter de 1 a 100 caracteres');
  return comTenant(tenant, async c => {
    const r = await c.query('INSERT INTO associado (tenant_id, codigo, nome) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [tenant, codigo, nome]);
    if (!r.rowCount) throw recusar(409, 'codigo ja cadastrado nesta cooperativa');
    return { codigo, nome };
  });
}

async function corrigirAssociado(tenant, codigo, nome) {
  if (!nomeValido(nome)) throw recusar(422, 'nome deve ter de 1 a 100 caracteres');
  return comTenant(tenant, async c => {
    const r = await c.query('UPDATE associado SET nome = $3 WHERE tenant_id = $1 AND codigo = $2', [tenant, codigo, nome]);
    if (!r.rowCount) throw recusar(404, 'associado nao existe nesta cooperativa');
    return { codigo, nome };
  });
}

// Cria a cota (201) ou muda o limite (200). A linha da cota e travada, como a entrega faz: as duas nao se atropelam.
async function definirCota(tenant, associado, safra, limiteKg) {
  if (!/^\d{4}$/.test(safra)) throw recusar(422, 'safra deve ter quatro algarismos');
  return comTenant(tenant, async c => {
    const existe = await c.query('SELECT 1 FROM associado WHERE tenant_id = $1 AND codigo = $2', [tenant, associado]);
    if (!existe.rowCount) throw recusar(404, 'associado nao existe nesta cooperativa');
    const nova = new Cota({ associado, safra, limiteKg: 0, entregueKg: 0 });
    try { nova.mudarLimite(limiteKg); } catch (e) { e.status = 422; throw e; }
    const criada = await c.query(
      'INSERT INTO cota (tenant_id, associado, safra, limite_kg) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [tenant, associado, safra, limiteKg]);
    if (criada.rowCount) return { status: 201, tenant, associado, safra, limite_kg: limiteKg, entregue_kg: 0 };
    const linha = (await c.query('SELECT id, limite_kg, entregue_kg FROM cota WHERE tenant_id = $1 AND associado = $2 AND safra = $3 FOR UPDATE', [tenant, associado, safra])).rows[0];
    const cota = new Cota({ associado, safra, limiteKg: linha.limite_kg, entregueKg: linha.entregue_kg });
    try { cota.mudarLimite(limiteKg); } catch (e) { e.status = 422; throw e; }
    await c.query('UPDATE cota SET limite_kg = $1 WHERE id = $2', [cota.limiteKg, linha.id]);
    return { status: 200, tenant, associado, safra, limite_kg: cota.limiteKg, entregue_kg: cota.entregueKg };
  });
}

// Relatorio caro de proposito: segura uma conexao do pool por 0,5 s (pg_sleep faz o
// papel do calculo pesado de fechamento de safra). Serve ao experimento do vizinho barulhento.
async function relatorioPesado(tenant) {
  return comTenant(tenant, async c => {
    await c.query('SELECT pg_sleep(0.5)');
    return (await c.query('SELECT count(*)::int AS entregas, coalesce(sum(kg),0)::int AS total_kg FROM entrega WHERE tenant_id = $1', [tenant])).rows[0];
  });
}

// ---- Relay da outbox: le eventos pendentes e entrega para a cobranca, em ordem. ----
// Entrega "pelo menos uma vez": se a cobranca nao confirmar, tenta de novo com recuo.
// So o 422 separa o evento (ADR 018): o defeito e dele, e tentar de novo nao resolve. Queda, erro do
// banco (500) e assinatura recusada (401) nao sao do evento: o relay espera, sem passar adiante.
async function relay() {
  let recuo = 500;
  for (;;) {
    try {
      const pendentes = (await poolRelay.query(
        'SELECT id, tipo, tenant_id, payload FROM outbox WHERE enviado_em IS NULL AND recusado_em IS NULL ORDER BY id LIMIT 10')).rows;
      for (const ev of pendentes) {
        const envios = chaves['relay-duplica'] === 'on' ? 2 : 1; // on = simula o relay que caiu entre enviar e marcar
        const corpo = corpoDoEvento(ev);  // o formato do evento e contrato: producao/evento.js
        // A assinatura cobre o texto exato que viaja: "chamar" envia JSON.stringify(corpo).
        const cabecalhos = { 'x-assinatura': assinar(SEGREDO_EVENTOS, JSON.stringify(corpo)) };
        let recusa = null;
        for (let i = 0; i < envios && !recusa; i++) {
          const r = await chamar(COBRANCA_URL + '/eventos', { metodo: 'POST', timeoutMs: 2000, cabecalhos, corpo });
          if (r.status === 422) recusa = r.corpo?.erro || 'sem motivo na resposta';
          else if (r.status >= 300) throw new Error(`cobranca respondeu ${r.status}: ${r.corpo?.erro || 'sem motivo'}`);
        }
        if (recusa) {
          await poolRelay.query('UPDATE outbox SET recusado_em = now(), motivo_recusa = $2 WHERE id = $1', [ev.id, recusa]);
          log(S + '/relay', `evento ${ev.id} (tenant=${ev.tenant_id}) RECUSADO pela cobranca (${recusa}); fica separado, e a fila segue`);
          continue;
        }
        await poolRelay.query('UPDATE outbox SET enviado_em = now() WHERE id = $1', [ev.id]);
        log(S + '/relay', `evento ${ev.id} (tenant=${ev.tenant_id}) entregue a cobranca` + (envios === 2 ? ' DUAS VEZES' : ''));
      }
      recuo = 500;
    } catch (erro) {
      log(S + '/relay', `cobranca indisponivel (${erro.message}); evento fica na fila; nova tentativa em ${recuo} ms`);
      await dormir(recuo);
      recuo = Math.min(recuo * 2, 8000);
      continue;
    }
    await dormir(500);
  }
}

http.createServer(async (req, res) => {
  // Corpo cortado no meio lanca: vira endereco invalido, em vez de derrubar o processo (achado S7).
  const { caminho, dados } = await lerEntrada(req).catch(() => ({ caminho: null }));
  if (caminho === null) return responder(res, 400, { erro: 'endereco invalido' });
  const tenant = req.headers['x-tenant-id'];
  const rid = req.headers['x-request-id'] || '-';
  try {
    // Rotas internas (painel do laboratorio); nao passam pelo gateway do produto.
    if (/^\/lab(\/|$)/.test(caminho) && !operadorConfere(req, res, SEGREDO_OPERADOR)) return;
    if (caminho === '/lab' && req.method === 'GET') return responder(res, 200, chaves);
    if (caminho.startsWith('/lab/') && req.method === 'POST') {
      const [, , nome, valor] = caminho.split('/');
      if (!Object.hasOwn(chaves, nome) || !['on', 'off'].includes(valor)) return responder(res, 400, { erro: 'chave ou valor invalido' });
      chaves[nome] = valor;
      log(S, `CHAVE ${nome} = ${valor}`);
      return responder(res, 200, chaves);
    }
    if (caminho === '/interno/fila') {
      // Por motivo: sem motivo, o evento espera entrega; com motivo, a cobranca o recusou (ADR 018).
      const { rows } = await poolRelay.query('SELECT motivo_recusa AS motivo, count(*)::int AS n FROM outbox WHERE enviado_em IS NULL GROUP BY 1');
      const pendentes = rows.find(l => l.motivo === null)?.n || 0;
      const recusas = rows.filter(l => l.motivo !== null);
      if (recusas.length === 0) return responder(res, 200, { pendentes });
      return responder(res, 200, {
        pendentes, recusados: recusas.reduce((soma, l) => soma + l.n, 0), motivos: Object.fromEntries(recusas.map(l => [l.motivo, l.n])),
      });
    }

    if (!tenant) return responder(res, 400, { erro: 'requisicao sem tenant: so o gateway fala com este servico' });
    if (!assinaturaConfere(SEGREDO_GATEWAY, tenant, req.headers['x-assinatura'])) {
      log(S, `req=${rid} ${caminho} RECUSADO: assinatura ausente ou invalida`);
      return responder(res, 401, { erro: 'assinatura ausente ou invalida' });
    }

    if (caminho === '/associados' && req.method === 'GET') {
      return responder(res, 200, { tenant, associados: await listarAssociados(tenant) });
    }
    if (caminho === '/associados' && req.method === 'POST') {
      const a = await criarAssociado(tenant, dados);
      log(S, `req=${rid} tenant=${tenant} associado ${a.codigo} cadastrado`);
      return responder(res, 201, { tenant, ...a });
    }
    if (/^\/associados\/[^/]+$/.test(caminho) && req.method === 'PUT') {
      return responder(res, 200, { tenant, ...await corrigirAssociado(tenant, decodeURIComponent(caminho.split('/')[2] || ''), dados.nome) });
    }
    if (/^\/cotas\/[^/]+\/[^/]+$/.test(caminho) && req.method === 'PUT') {
      const [, , associado, safra] = caminho.split('/').map(decodeURIComponent);
      const { status, ...cota } = await definirCota(tenant, associado, safra, dados.limite_kg);
      log(S, `req=${rid} tenant=${tenant} cota de ${associado}/${safra} = ${cota.limite_kg} kg (${status === 201 ? 'criada' : 'alterada'})`);
      return responder(res, status, cota);
    }
    if (caminho === '/cotas' && req.method === 'GET') {
      const cotas = await listarCotas(tenant);
      log(S, `req=${rid} tenant=${tenant} GET /cotas -> ${cotas.length} linhas`);
      return responder(res, 200, { tenant, cotas });
    }
    if (caminho === '/entregas' && req.method === 'GET') {
      const entregas = await listarEntregas(tenant);
      log(S, `req=${rid} tenant=${tenant} GET /entregas -> ${entregas.length} linhas`);
      return responder(res, 200, { tenant, entregas });
    }
    if (caminho.startsWith('/entregas/') && req.method === 'GET') {
      const entrega = await buscarEntrega(tenant, parseInt(caminho.split('/')[2]) || 0);
      log(S, `req=${rid} tenant=${tenant} GET ${caminho} -> ${entrega ? 'achou' : 'nao existe para este tenant'}`);
      return entrega ? responder(res, 200, entrega) : responder(res, 404, { erro: 'entrega nao encontrada' });
    }
    if (caminho === '/entregas' && req.method === 'POST') {
      const r = await registrarEntrega(tenant, { associado: dados.associado, safra: dados.safra || '2026', kg: parseInt(dados.kg) });
      log(S, `req=${rid} tenant=${tenant} entrega ${r.entrega_id} gravada + evento ${r.evento_id} na outbox (mesma transacao)`);
      return responder(res, 201, { tenant, ...r });
    }
    if (caminho === '/relatorio-pesado' && req.method === 'GET') {
      const r = await relatorioPesado(tenant);
      return responder(res, 200, { tenant, ...r });
    }
    responder(res, 404, { erro: 'rota desconhecida' });
  } catch (erro) {
    log(S, `req=${rid} tenant=${tenant} ERRO ${erro.message}`);
    responder(res, erro.status || 500, { erro: erro.message });
  }
}).listen(3000, () => { log(S, 'no ar'); relay(); });
