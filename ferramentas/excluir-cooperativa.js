// Exclusao dos dados de uma cooperativa que encerrou o contrato (docs/lgpd.md). Comando de
// operador, sem rota HTTP e sem rotina automatica:
//
//   docker compose run --rm ferramentas node excluir-cooperativa.js <cooperativa> --encerramento AAAA-MM-DD
//
// Apaga associados, cotas, entregas e eventos (banco da producao) e taxas e eventos processados (banco da
// cobranca), mais usuarios e a propria cooperativa (banco de acesso). Recusa antes de 30 dias do encerramento do contrato,
// cooperativa ainda ativa (primeiro se desativa) e quando nao ha dado da cooperativa, e pede o identificador dela para confirmar. Conecta com o papel operador_exclusao, que so le e apaga, e diz ao banco qual e
// a cooperativa da vez: a politica por linha nao deixa apagar linha de outra.
const readline = require('readline');
const { Client } = require('pg');

const PRAZO_DIAS = 30;
const DIA_MS = 24 * 60 * 60 * 1000;
// O banco de acesso (ADR 019) chama a cooperativa de "id" e de "cooperativa_id"; usuario sai antes dela (chave estrangeira).
const TABELAS = { producao: ['entrega', 'cota', 'associado', 'outbox'], cobranca: ['taxa', 'evento_processado'], acesso: ['usuario', 'cooperativa'] };
const COLUNA = { usuario: 'cooperativa_id', cooperativa: 'id' };  // as demais usam tenant_id

function recusar(motivo) {
  console.error(`RECUSADO: ${motivo}. Nada foi apagado.`);
  process.exit(1);
}

// Dias inteiros entre a data de encerramento e hoje (UTC). NaN se a data nao existe.
function diasDesde(data) {
  const dia = new Date(data + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || isNaN(dia) || dia.toISOString().slice(0, 10) !== data) return NaN;
  return Math.floor((Date.now() - dia.getTime()) / DIA_MS);
}

function perguntar(texto) {
  return new Promise(resolver => {
    const leitor = readline.createInterface({ input: process.stdin, output: process.stdout });
    leitor.question(texto, resposta => { resolver(resposta.trim()); leitor.close(); });
    leitor.on('close', () => resolver(''));  // entrada fechada sem resposta: nao confirmou
  });
}

async function abrir(banco, cooperativa) {
  const cliente = new Client({ host: banco + '-db', database: banco, user: 'operador_exclusao', password: 'lab' });
  await cliente.connect();
  await cliente.query('BEGIN');
  await cliente.query("SELECT set_config('app.tenant', $1, true)", [cooperativa]);
  return cliente;
}

// Sobrou linha em qualquer tabela, ha o que apagar: e assim que uma exclusao pela metade se completa.
async function temDado(cooperativa) {
  for (const [banco, tabelas] of Object.entries(TABELAS)) {
    const cliente = await abrir(banco, cooperativa);
    try {
      for (const tabela of tabelas)
        if ((await cliente.query(`SELECT 1 FROM ${tabela} WHERE ${COLUNA[tabela] || 'tenant_id'} = $1 LIMIT 1`, [cooperativa])).rowCount) return true;
    } finally { await cliente.end(); }
  }
  return false;
}

async function main() {
  const [cooperativa, opcao, encerramento] = process.argv.slice(2);
  if (!cooperativa || opcao !== '--encerramento' || !encerramento) recusar('use: node excluir-cooperativa.js <cooperativa> --encerramento AAAA-MM-DD');
  const dias = diasDesde(encerramento);
  if (Number.isNaN(dias)) recusar(`data de encerramento invalida: ${encerramento} (use AAAA-MM-DD)`);
  if (dias < PRAZO_DIAS) {
    const liberada = new Date(Date.parse(encerramento) + PRAZO_DIAS * DIA_MS).toISOString().slice(0, 10);
    recusar(`o contrato acabou ha ${dias} dia(s); a exclusao so pode ser feita ${PRAZO_DIAS} dias depois do encerramento, a partir de ${liberada}`);
  }
  if (!await temDado(cooperativa)) recusar(`nenhum dado da cooperativa "${cooperativa}" nos tres bancos: confira o identificador, ou os dados ja foram apagados`);
  // Primeiro se desativa, depois se apaga (decisao do dono do produto, 14/12/2026): cooperativa ativa nao se apaga.
  const acessoLeitura = await abrir('acesso', cooperativa);
  try {
    if ((await acessoLeitura.query('SELECT ativa FROM cooperativa WHERE id = $1', [cooperativa])).rows[0]?.ativa) recusar(`a cooperativa "${cooperativa}" ainda esta ativa: desative antes (porta 8081, POST /cooperativas/<id>/situacao com ativa=false)`);
  } finally { await acessoLeitura.end(); }
  console.log(`Isto apaga TODOS os dados da cooperativa "${cooperativa}" nos tres bancos, sem volta.`);
  if (await perguntar('Para confirmar, digite o identificador da cooperativa, como no comando: ') !== cooperativa) recusar('o identificador digitado nao confere');

  // Os tres bancos nao cabem numa transacao so. Confirmam em ordem: cobranca, producao e, por ultimo, o acesso. Se uma
  // falhar depois, o que sobrou continua la (e a cooperativa, desativada), e rodar o comando de novo termina o trabalho.
  const producao = await abrir('producao', cooperativa);
  const cobranca = await abrir('cobranca', cooperativa);
  const acesso = await abrir('acesso', cooperativa);
  try {
    const apagar = async (cliente, tabela) => (await cliente.query(`DELETE FROM ${tabela} WHERE tenant_id = $1`, [cooperativa])).rowCount;
    const feito = {
      entregas: await apagar(producao, 'entrega'), cotas: await apagar(producao, 'cota'), associados: await apagar(producao, 'associado'), eventos: await apagar(producao, 'outbox'),
      taxas: await apagar(cobranca, 'taxa'), eventos_processados: await apagar(cobranca, 'evento_processado'),
      usuarios: (await acesso.query('DELETE FROM usuario WHERE cooperativa_id = $1', [cooperativa])).rowCount,
      cooperativas: (await acesso.query('DELETE FROM cooperativa WHERE id = $1', [cooperativa])).rowCount,
    };
    await cobranca.query('COMMIT');
    await producao.query('COMMIT');
    await acesso.query('COMMIT');
    console.log(`Apagado da cooperativa "${cooperativa}": ${JSON.stringify(feito)}`);
  } catch (erro) {
    await producao.query('ROLLBACK').catch(() => {});
    await cobranca.query('ROLLBACK').catch(() => {});
    await acesso.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally {
    await producao.end();
    await cobranca.end();
    await acesso.end();
  }
}

main().catch(erro => { console.error(`ERRO: ${erro.message}`); process.exit(2); });
