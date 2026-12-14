// Servico COBRANCA: gera a taxa administrativa de cada entrega.
// Nao le o banco da producao. Fica sabendo das entregas por EVENTO.
const http = require('http');
const { Pool } = require('pg');
const { log, lerEntrada, responder, assinaturaConfere, operadorConfere, exigirSegredo } = require('../comum/util');
const { taxaEmCentavos, emReais } = require('./taxa');
const { lerEntregaRegistrada } = require('./evento');

const S = 'cobranca';
const SEGREDO_EVENTOS = exigirSegredo('SEGREDO_EVENTOS');  // confere quem mandou o evento
const SEGREDO_GATEWAY = exigirSegredo('SEGREDO_GATEWAY');  // confere o tenant escrito pelo gateway
const SEGREDO_OPERADOR = exigirSegredo('SEGREDO_OPERADOR');  // rotas /lab, so o painel do laboratorio
const pool = new Pool({ host: process.env.DB_HOST, database: 'cobranca', user: 'app_cobranca', password: 'lab', max: 5 });

// Chave do laboratorio: idempotencia=off simula o consumidor que nao confere se ja processou.
const chaves = { idempotencia: 'on' };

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

// Consumidor do evento EntregaRegistrada. O tenant vem DENTRO do evento: na fila
// nao existe requisicao do usuario nem token - o evento precisa carregar de quem ele e.
// Evento fora do contrato (cobranca/evento.js) lanca antes de abrir a transacao.
async function processarEvento(evento) {
  const { id, tenant, entrega_id, associado, kg } = lerEntregaRegistrada(evento);
  return comTenant(tenant, async c => {
    if (chaves.idempotencia === 'on') {
      const novo = await c.query(
        'INSERT INTO evento_processado (evento_id, tenant_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING evento_id', [id, tenant]);
      if (novo.rowCount === 0) return { duplicado: true }; // ja vi este evento: confirmo e nao cobro de novo
    }
    const valor = emReais(taxaEmCentavos(kg));  // a regra mora em taxa.js
    await c.query(
      'INSERT INTO taxa (tenant_id, entrega_id, associado, kg, valor) VALUES ($1, $2, $3, $4, $5)',
      [tenant, entrega_id, associado, kg, valor]);
    return { duplicado: false, valor };
  });
}

async function listarTaxas(tenant) {
  return comTenant(tenant, async c => {
    // O banco devolve centavos inteiros; a soma e feita em centavos e so a resposta vira reais.
    // bigint chega do driver como texto: Number() o traz de volta, exato ate 9 quatrilhoes.
    const linhas = (await c.query(
      'SELECT entrega_id, associado, kg, (valor * 100)::bigint AS centavos FROM taxa WHERE tenant_id = $1 ORDER BY id', [tenant])).rows;
    const taxas = linhas.map(t => ({ entrega_id: t.entrega_id, associado: t.associado, kg: t.kg, valor: Number(t.centavos) / 100 }));
    const totalCentavos = linhas.reduce((soma, t) => soma + Number(t.centavos), 0);
    return { taxas, total: totalCentavos / 100 };
  });
}

http.createServer(async (req, res) => {
  // Corpo cortado no meio lanca: vira endereco invalido, em vez de derrubar o processo (achado S7).
  const { caminho, dados, bruto } = await lerEntrada(req).catch(() => ({ caminho: null }));
  if (caminho === null) return responder(res, 400, { erro: 'endereco invalido' });
  const rid = req.headers['x-request-id'] || '-';
  try {
    if (/^\/lab(\/|$)/.test(caminho) && !operadorConfere(req, res, SEGREDO_OPERADOR)) return;
    if (caminho === '/lab' && req.method === 'GET') return responder(res, 200, chaves);
    if (caminho.startsWith('/lab/') && req.method === 'POST') {
      const [, , nome, valor] = caminho.split('/');
      if (!Object.hasOwn(chaves, nome) || !['on', 'off'].includes(valor)) return responder(res, 400, { erro: 'chave ou valor invalido' });
      chaves[nome] = valor;
      log(S, `CHAVE ${nome} = ${valor}`);
      return responder(res, 200, chaves);
    }

    if (caminho === '/eventos' && req.method === 'POST') {
      // So a producao tem o segredo: sem a assinatura do corpo, nada e gravado (ADR 013).
      if (!assinaturaConfere(SEGREDO_EVENTOS, bruto, req.headers['x-assinatura'])) {
        log(S, 'evento RECUSADO: assinatura ausente ou invalida');
        return responder(res, 401, { erro: 'assinatura ausente ou invalida' });
      }
      // O evento sai do corpo assinado, nunca dos parametros do endereco.
      let evento = null;
      try { evento = JSON.parse(bruto); } catch { /* nao e JSON: fora do contrato, como o corpo null */ }
      const r = await processarEvento(evento);
      log(S, r.duplicado
        ? `evento ${evento.id} (tenant=${evento.tenant_id}) JA PROCESSADO - ignorado`
        : `evento ${evento.id} (tenant=${evento.tenant_id}) -> taxa de R$ ${r.valor} gerada`);
      return responder(res, 200, r);
    }

    const tenant = req.headers['x-tenant-id'];
    if (!tenant) return responder(res, 400, { erro: 'requisicao sem tenant: so o gateway fala com este servico' });
    if (!assinaturaConfere(SEGREDO_GATEWAY, tenant, req.headers['x-assinatura'])) {
      log(S, `req=${rid} ${caminho} RECUSADO: assinatura ausente ou invalida`);
      return responder(res, 401, { erro: 'assinatura ausente ou invalida' });
    }

    if (caminho === '/taxas' && req.method === 'GET') {
      const r = await listarTaxas(tenant);
      log(S, `req=${rid} tenant=${tenant} GET /taxas -> ${r.taxas.length} linhas`);
      return responder(res, 200, { tenant, ...r });
    }
    responder(res, 404, { erro: 'rota desconhecida' });
  } catch (erro) {
    log(S, `req=${rid} ERRO ${erro.message}`);
    responder(res, erro.status || 500, { erro: erro.message });
  }
}).listen(3000, () => log(S, 'no ar'));
