// Contrato do evento EntregaRegistrada, do lado de quem CONSOME (a cobranca).
// Le so os campos que a cobranca usa e recusa o evento que nao os traz, dizendo qual falta:
// melhor recusar do que gravar uma taxa sem peso ou sem associado.
// Quem publica e producao/evento.js; o teste de contrato junta as duas pontas.

const inteiroPositivo = v => Number.isInteger(v) && v > 0;
const textoCheio = v => typeof v === 'string' && v !== '';

function lerEntregaRegistrada(evento) {
  // 422 diz ao relay que o defeito e do evento: tentar de novo nao resolve (ADR 018).
  const falta = campo => { throw Object.assign(new Error(`evento fora do contrato: ${campo}`), { status: 422 }); };
  if (!evento || typeof evento !== 'object') falta('corpo');
  if (evento.tipo !== 'EntregaRegistrada') falta('tipo');
  if (!inteiroPositivo(evento.id)) falta('id');
  if (!textoCheio(evento.tenant_id)) falta('tenant_id');
  const p = evento.payload;
  if (!p || typeof p !== 'object') falta('payload');
  if (!inteiroPositivo(p.entrega_id)) falta('payload.entrega_id');
  if (!textoCheio(p.associado)) falta('payload.associado');
  if (!inteiroPositivo(p.kg)) falta('payload.kg');
  return { id: evento.id, tenant: evento.tenant_id, entrega_id: p.entrega_id, associado: p.associado, kg: p.kg };
}

module.exports = { lerEntregaRegistrada };
