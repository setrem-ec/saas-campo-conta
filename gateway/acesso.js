// Banco de acesso (ADR 019): quem pode entrar, e com que papel. So o gateway conecta aqui.
// O token diz QUEM e; este banco diz se ainda pode e o que pode: a conferencia vale a cada pedido.
const crypto = require('crypto');
const { Pool } = require('pg');

// Timeouts: um banco que trava sem recusar a conexao nao pode pendurar o gateway; o pedido recebe 503.
const conexao = { host: process.env.ACESSO_DB_HOST, database: 'acesso', password: 'lab', connectionTimeoutMillis: 2000, query_timeout: 3000 };
const leitor = new Pool({ ...conexao, user: 'app_acesso_leitor', max: 10 });  // login e conferencia de cada pedido
// Conexao ociosa que cai emite 'error'; sem ouvinte, o processo morre. O proximo pedido tenta de novo e recebe 503.
leitor.on('error', () => {});

const scrypt = (senha, sal) => new Promise((ok, falha) => crypto.scrypt(senha, sal, 64, (e, chave) => e ? falha(e) : ok(chave)));
const SAL_FALSO = Buffer.alloc(16);
const HASH_FALSO = Buffer.alloc(64);

// A situacao do usuario e da cooperativa dele, do banco, agora. undefined: o usuario nao existe.
async function buscarUsuario(login) {
  const { rows } = await leitor.query(
    `SELECT u.login, u.cooperativa_id AS tenant, u.papel, u.sal, u.hash, u.provisoria, u.ativo, c.ativa AS cooperativa_ativa
       FROM usuario u JOIN cooperativa c ON c.id = u.cooperativa_id WHERE u.login = $1`, [login]);
  return rows[0];
}

async function cooperativaAtiva(tenant) {
  return (await leitor.query('SELECT ativa FROM cooperativa WHERE id = $1', [tenant])).rows[0]?.ativa === true;
}

// Para um login que nao existe, faz a mesma conta: o tempo da resposta nao conta quem existe.
async function senhaConfere(usuario, senha) {
  const calculado = await scrypt(String(senha), usuario ? Buffer.from(usuario.sal, 'hex') : SAL_FALSO);
  const guardado = usuario ? Buffer.from(usuario.hash, 'hex') : HASH_FALSO;
  return crypto.timingSafeEqual(calculado, guardado) && Boolean(usuario);
}

module.exports = { buscarUsuario, cooperativaAtiva, senhaConfere };
