// Banco de acesso (ADR 019): quem pode entrar, e com que papel. So o gateway conecta aqui.
// O token diz QUEM e; este banco diz se ainda pode e o que pode: a conferencia vale a cada pedido.
const crypto = require('crypto');
const { Pool } = require('pg');

// Timeouts: um banco que trava sem recusar a conexao nao pode pendurar o gateway; o pedido recebe 503.
const conexao = { host: process.env.ACESSO_DB_HOST, database: 'acesso', password: 'lab', connectionTimeoutMillis: 2000, query_timeout: 3000 };
const leitor = new Pool({ ...conexao, user: 'app_acesso_leitor', max: 10 });  // login e conferencia de cada pedido
// Conexao ociosa que cai emite 'error'; sem ouvinte, o processo morre. O proximo pedido tenta de novo e recebe 503.
leitor.on('error', () => {});

const escritor = new Pool({ ...conexao, user: 'app_acesso_escritor', max: 4 });  // rotas do gestor: a politica por linha vale
const operador = new Pool({ ...conexao, user: 'app_acesso_operador', max: 2 });  // rotas da porta 8081
for (const p of [escritor, operador]) p.on('error', () => {});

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

async function guardar(senha) {
  const sal = crypto.randomBytes(16);
  return { sal: sal.toString('hex'), hash: (await scrypt(senha, sal)).toString('hex') };
}

const senhaProvisoria = () => crypto.randomBytes(12).toString('base64url');  // 16 caracteres; aparece uma vez, na resposta

async function listarCooperativas() {
  return (await leitor.query('SELECT id, nome, ativa FROM cooperativa ORDER BY id')).rows;
}

// Abre a cooperativa e o primeiro gestor, juntos. Devolve o login e a senha provisoria, ou null se o identificador ja existe.
async function abrirCooperativa({ id, nome, gestor }) {
  const login = `${gestor}@${id}`;
  const provisoria = senhaProvisoria();
  const { sal, hash } = await guardar(provisoria);
  const c = await operador.connect();
  try {
    await c.query('BEGIN');
    const nova = await c.query('INSERT INTO cooperativa (id, nome) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, nome]);
    if (!nova.rowCount) { await c.query('ROLLBACK'); return null; }
    await c.query("INSERT INTO usuario (login, cooperativa_id, papel, sal, hash, provisoria) VALUES ($1, $2, 'gestor', $3, $4, true)", [login, id, sal, hash]);
    await c.query('COMMIT');
    return { login, senha_provisoria: provisoria };
  } catch (erro) {
    await c.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally { c.release(); }
}

// Troca a senha de quem chama, com a cooperativa dele na sessao: a politica por linha nao deixa mexer em outra.
async function trocarSenha(login, tenant, nova) {
  const { sal, hash } = await guardar(nova);
  const c = await escritor.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.tenant', $1, true)", [tenant]);
    await c.query('UPDATE usuario SET sal = $2, hash = $3, provisoria = false WHERE login = $1', [login, sal, hash]);
    await c.query('COMMIT');
  } catch (erro) {
    await c.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally { c.release(); }
}

module.exports = { buscarUsuario, cooperativaAtiva, senhaConfere, listarCooperativas, abrirCooperativa, trocarSenha };
