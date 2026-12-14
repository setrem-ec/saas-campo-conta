// Apoio dos testes que conferem o que o banco guarda (outbox.test.js e exclusao.test.js).
// Não é teste: só faz a consulta.
//
// Da sua máquina (e no pipeline), a consulta roda pelo psql de dentro do contêiner do banco,
// com "docker compose exec": os bancos não publicam porta (ADR 009).
// Dentro do Compose (serviço ferramentas, com PRODUCAO_URL definido), usa o driver pg da imagem.
const { execFileSync } = require('node:child_process');

const DENTRO = Boolean(process.env.PRODUCAO_URL);

// Roda um comando SQL no banco ("producao" ou "cobranca"), com o papel pedido, e devolve
// a primeira coluna da primeira linha, como texto. "tenant" vira o app.tenant da sessão,
// que é o que a política por linha consulta. Uma instrução só por chamada.
async function consultar(banco, sql, { papel = 'postgres', tenant } = {}) {
  const opcoes = tenant ? `-c app.tenant=${tenant}` : '';
  if (DENTRO) {
    const { Client } = require('pg');
    const cliente = new Client({ host: banco + '-db', database: banco, user: papel, password: 'lab', options: opcoes || undefined });
    await cliente.connect();
    try {
      const linha = (await cliente.query(sql)).rows[0];
      if (!linha) return '';
      const valor = Object.values(linha)[0];
      if (typeof valor === 'boolean') return valor ? 't' : 'f';  // como o psql escreve
      return typeof valor === 'object' && valor !== null ? JSON.stringify(valor) : String(valor);  // json vem como objeto do pg
    } finally {
      await cliente.end();
    }
  }
  const ambiente = opcoes ? ['-e', 'PGOPTIONS=' + opcoes] : [];
  return execFileSync('docker',
    ['compose', 'exec', '-T', ...ambiente, banco + '-db', 'psql', '-U', papel, '-d', banco, '-tAq', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

module.exports = { consultar, DENTRO };
