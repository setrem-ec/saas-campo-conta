// Faz o papel de quem já está dentro da rede e tenta passar por cima do gateway (ADR 013).
// Nenhum dos três pedidos leva assinatura. Os três têm de voltar com 401.
//
//   docker compose run --rm ferramentas node forjar.js
const PRODUCAO = process.env.PRODUCAO_URL || 'http://producao:3000';
const COBRANCA = process.env.COBRANCA_URL || 'http://cobranca:3000';

const tentativas = [
  ['ler as cotas da Alvorada na producao', PRODUCAO + '/cotas', { headers: { 'x-tenant-id': 'alvorada' } }],
  ['ler as taxas da Alvorada na cobranca', COBRANCA + '/taxas', { headers: { 'x-tenant-id': 'alvorada' } }],
  ['criar uma taxa com um evento inventado', COBRANCA + '/eventos', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: 987654321, tipo: 'EntregaRegistrada', tenant_id: 'alvorada',
      payload: { entrega_id: 987654, associado: 'A-023', safra: '2026', kg: 100000 },
    }),
  }],
];

(async () => {
  for (const [oQue, url, opcoes] of tentativas) {
    const r = await fetch(url, { ...opcoes, signal: AbortSignal.timeout(5000) });
    console.log(`${r.status}  ${oQue}: ${(await r.text()).trim()}`);
  }
})();
