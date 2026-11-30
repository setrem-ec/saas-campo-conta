// Chamada interna sem assinatura válida é recusada (ADR 013; defeitos C1 e C6 do ADR 010).
// Os outros testes entram pela porta do gateway. Este faz o papel de quem já está DENTRO da rede
// e fala direto com a produção e com a cobrança, sem passar pelo gateway.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// Os serviços não publicam porta (ADR 009). Da sua máquina, o pedido sai de dentro do contêiner
// do gateway, com "docker compose exec". Dentro do Compose (serviço ferramentas), sai direto.
//
// Efeito de cada execução: nenhum. Todo pedido daqui é recusado ou é leitura.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

// Roda dentro da rede do Compose: faz o pedido e devolve status e corpo em JSON.
const SCRIPT = 'const [u,o]=JSON.parse(process.argv[1]);' +
  'fetch(u,{...o,signal:AbortSignal.timeout(5000)}).then(async r=>' +
  'console.log(JSON.stringify({status:r.status,corpo:await r.json().catch(()=>null)})))';

async function pedirDentro(servico, caminho, { metodo = 'GET', cabecalhos = {}, corpo } = {}) {
  const direto = process.env[servico.toUpperCase() + '_URL'];
  const opcoes = { method: metodo, headers: { 'content-type': 'application/json', ...cabecalhos }, body: corpo };
  if (direto) {
    const r = await fetch(direto + caminho, { ...opcoes, signal: AbortSignal.timeout(5000) });
    return { status: r.status, corpo: await r.json().catch(() => null) };
  }
  const saida = execFileSync('docker',
    ['compose', 'exec', '-T', 'gateway', 'node', '-e', SCRIPT, JSON.stringify([`http://${servico}:3000${caminho}`, opcoes])],
    { encoding: 'utf8', timeout: 20000 });
  return JSON.parse(saida);
}

// Evento que a produção nunca gravou: número e entrega que não existem.
const EVENTO_FORJADO = JSON.stringify({
  id: 987654321, tipo: 'EntregaRegistrada', tenant_id: 'alvorada',
  payload: { entrega_id: 987654, associado: 'A-023', safra: '2026', kg: 100000 },
});

test('chamada interna sem assinatura válida', async (t) => {
  await t.test('evento forjado, sem assinatura, recebe 401 e não vira taxa', async () => {
    const r = await pedirDentro('cobranca', '/eventos', { metodo: 'POST', corpo: EVENTO_FORJADO });
    assert.equal(r.status, 401, `a cobrança aceitou um evento sem assinatura: ${JSON.stringify(r.corpo)}`);
  });
});
