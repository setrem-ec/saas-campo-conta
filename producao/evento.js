// Contrato do evento EntregaRegistrada, do lado de quem PUBLICA (a producao).
// O que sai daqui e o que a cobranca le em cobranca/evento.js; o teste de contrato
// (cobranca/testes/contrato-evento.test.js) junta as duas pontas.
// Renomear um campo aqui quebra aquele teste, antes de quebrar a cobranca.

// O payload gravado na outbox, na mesma transacao da entrega.
function payloadEntregaRegistrada({ entrega_id, associado, safra, kg }) {
  return { entrega_id, associado, safra, kg };
}

// O corpo que o relay envia, a partir da linha da outbox (o id bigserial chega como texto).
function corpoDoEvento(linha) {
  return { id: Number(linha.id), tipo: linha.tipo, tenant_id: linha.tenant_id, payload: linha.payload };
}

module.exports = { payloadEntregaRegistrada, corpoDoEvento };
