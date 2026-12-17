// GATEWAY: a unica porta do produto (8080). Serve a tela (/) e o login (/login, ADR 014).
// Para todo o resto, faz quatro coisas, nesta ordem:
//   1. descobre QUEM esta chamando (JWT ou token de bancada -> tenant)
//   2. aplica o limite POR TENANT, em duas faixas (o excedente espera numa fila, com teto)
//   3. encaminha ao servico dono da rota, com o tenant num cabecalho
//   4. compoe o relatorio que precisa de dois servicos
// A porta 8081 e o painel do laboratorio (chaves dos experimentos).
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { log, lerUrl, lerEntrada, responder, chamar, assinar, operadorConfere, exigirSegredo } = require('../comum/util');
const jwt = require('./jwt');
const acesso = require('./acesso');

const S = 'gateway';
const PRODUCAO = process.env.PRODUCAO_URL;
const COBRANCA = process.env.COBRANCA_URL;
const SEGREDO_GATEWAY = exigirSegredo('SEGREDO_GATEWAY');  // assina o tenant que vai aos servicos
const JWT_SEGREDO = exigirSegredo('JWT_SEGREDO');          // assina o token de quem fez login
const JWT_VALIDADE_S = 3600;

// Login (ADR 014): usuario e senha -> JWT com o tenant dentro. Usuarios e cooperativas moram no banco de
// acesso (ADR 019), com a senha em scrypt. O que importa aqui e ONDE o tenant nasce: no gateway.

// Tokens fixos de bancada: continuam valendo para os comandos dos experimentos e da demo.
const TOKENS = {
  'tok-alvorada': { tenant: 'alvorada', usuario: 'ana' },
  'tok-burica':   { tenant: 'burica',   usuario: 'beto' },
};

// So o gestor escreve no cadastro. O token fixo tem sempre o papel de balanceiro (ADR 019): so consulta e registra entrega.
const exigeGestor = (metodo, caminho) => /^\/usuarios(\/|$)/.test(caminho) ||
  (['POST', 'PUT'].includes(metodo) && (caminho === '/associados' || /^\/(associados|cotas)\//.test(caminho)));

// A tela abre sem token; os dados que ela mostra, nao. So estes tres arquivos sao servidos.
const ESTATICOS = {
  '/':           ['index.html', 'text/html; charset=utf-8'],
  '/app.js':     ['app.js', 'text/javascript; charset=utf-8'],
  '/estilo.css': ['estilo.css', 'text/css; charset=utf-8'],
};

// Cabecalhos de seguranca (divida D2). A tela so carrega arquivo do proprio endereco e nao abre num
// quadro de outro site. O painel so devolve dados: nada carrega.
const CABECALHOS_TELA = {
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
};
const POLITICA_PAINEL = "default-src 'none'; frame-ancestors 'none'";

// Rota -> servico dono. E a "descoberta de servico" na forma mais simples:
// o gateway conhece os servicos pelo NOME (producao, cobranca), nao pelo endereco.
const ROTAS = [
  { prefixo: '/associados',       destino: PRODUCAO, nome: 'producao' },
  { prefixo: '/cotas',            destino: PRODUCAO, nome: 'producao' },
  { prefixo: '/entregas',         destino: PRODUCAO, nome: 'producao' },
  { prefixo: '/relatorio-pesado', destino: PRODUCAO, nome: 'producao' },
  { prefixo: '/taxas',            destino: COBRANCA, nome: 'cobranca' },
];

// Limite por tenant com fila (ADR 012). Cada tenant tem DUAS faixas, cada uma com seu
// teto de requisicoes em andamento e sua fila:
//   - geral:  as rotas rapidas. O teto e alto.
//   - pesada: as rotas que seguram uma conexao do banco por muito tempo. O teto e baixo,
//             menor que o pool da producao, para um tenant nao tirar o banco do outro.
// A requisicao excedente ESPERA na fila da faixa. So recebe 429 se a fila estiver cheia
// ou se a espera passar de ESPERA_MAXIMA_MS. Os padroes vem da medicao citada no ADR 012.
// Numero invalido na variavel de ambiente (vazio, texto, negativo) cai no padrao.
const inteiro = (nome, padrao, minimo = 0) => {
  const texto = (process.env[nome] || '').trim();
  const n = Number(texto);
  return texto !== '' && Number.isInteger(n) && n >= minimo ? n : padrao;
};
const ROTAS_PESADAS = (process.env.ROTAS_PESADAS || '/relatorio-pesado').split(',').map(r => r.trim()).filter(Boolean);
const FAIXAS = {
  geral:  { max: inteiro('MAX_SIMULTANEAS', 40, 1), fila: inteiro('FILA_MAXIMA', 80) },
  pesada: { max: inteiro('MAX_PESADAS', 8, 1),      fila: inteiro('FILA_PESADAS', 64) },
};
const ESPERA_MAXIMA_MS = inteiro('ESPERA_MAXIMA_MS', 5000);

// Limite de senha errada, por usuario do cadastro (divida D5): depois de LOGIN_ERROS_MAXIMO erros
// seguidos, nem a senha certa entra por LOGIN_ESPERA_S. Vive na memoria: reiniciar o gateway zera.
const LOGIN_ERROS_MAXIMO = inteiro('LOGIN_ERROS_MAXIMO', 5, 1);
const LOGIN_ESPERA_S = inteiro('LOGIN_ESPERA_S', 60, 1);
const tentativas = new Map();  // login -> { erros, livre_em, em_curso }, criado na primeira tentativa

const emAndamento = {};  // "tenant faixa" -> requisicoes em andamento
const filas = {};        // "tenant faixa" -> pedidos esperando vaga, do mais antigo para o mais novo
const chaves = { 'limite-tenant': 'on' };

const faixaDe = caminho => ROTAS_PESADAS.some(p => caminho === p || caminho.startsWith(p + '/')) ? 'pesada' : 'geral';

// Devolve 'vaga' quando o pedido pode seguir, ou o motivo da recusa.
function pedirVaga(tenant, faixa, res) {
  const chave = tenant + ' ' + faixa;
  if (chaves['limite-tenant'] !== 'on' || (emAndamento[chave] || 0) < FAIXAS[faixa].max) {
    emAndamento[chave] = (emAndamento[chave] || 0) + 1;
    return Promise.resolve('vaga');
  }
  const fila = filas[chave] || (filas[chave] = []);
  if (fila.length >= FAIXAS[faixa].fila) return Promise.resolve('fila cheia');
  return new Promise(resolver => {
    const espera = { resolver };
    const sair = motivo => {
      const posicao = fila.indexOf(espera);
      if (posicao === -1) return;  // ja recebeu a vaga
      fila.splice(posicao, 1);
      clearTimeout(espera.prazo);
      resolver(motivo);
    };
    espera.prazo = setTimeout(() => sair('espera esgotada'), ESPERA_MAXIMA_MS);
    res.once('close', () => sair('cliente desistiu'));
    fila.push(espera);
  });
}

// Quem termina passa a vaga ao mais antigo da fila; sem fila, a vaga volta a faixa do tenant.
function devolverVaga(tenant, faixa) {
  const chave = tenant + ' ' + faixa;
  // Acima do teto (pedidos aceitos com a chave limite-tenant desligada): a vaga some, ninguem herda.
  if (emAndamento[chave] > FAIXAS[faixa].max) { emAndamento[chave]--; return; }
  const proximo = (filas[chave] || []).shift();
  if (!proximo) { emAndamento[chave]--; return; }
  clearTimeout(proximo.prazo);
  proximo.resolver('vaga');
}

// Devolve quem chama e o que pode; undefined se o token nao vale (401); { recusa } se vale mas o banco nega (403).
// O banco diz a cada pedido: o usuario e a cooperativa seguem ativos? Com que papel? Sem o banco, lanca (503).
async function identificar(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (token.split('.').length === 3) {
    const claims = jwt.verificar(token, JWT_SEGREDO);
    if (!claims) return undefined;
    const usuario = await acesso.buscarUsuario(claims.sub);
    if (!usuario || usuario.tenant !== claims.tenant) return undefined;  // cooperativa que o gateway nao conhece (divida D3)
    if (!usuario.ativo || !usuario.cooperativa_ativa) return { recusa: 'acesso desativado' };
    return { tenant: usuario.tenant, usuario: usuario.login, papel: usuario.papel, provisoria: usuario.provisoria };
  }
  // hasOwn: so vale o que esta escrito no mapa. Sem ele, "constructor" passaria por token (achado S6).
  if (!Object.hasOwn(TOKENS, token)) return undefined;
  if (!await acesso.cooperativaAtiva(TOKENS[token].tenant)) return { recusa: 'cooperativa desativada' };
  return { ...TOKENS[token], papel: 'balanceiro', fixo: true };
}

function contarErro(conta) {
  if (++conta.erros >= LOGIN_ERROS_MAXIMO) Object.assign(conta, { erros: 0, livre_em: Date.now() + LOGIN_ESPERA_S * 1000 });
}

// POST /senha: quem chama troca a propria senha. A atual errada conta como erro de login (mesmo limite).
async function trocarSenha(req, res, quem) {
  if (quem.fixo) return responder(res, 403, { erro: 'o token fixo nao troca senha' });
  if (!(Number(req.headers['content-length']) <= 1000)) return responder(res, 413, { erro: 'corpo ausente ou grande demais' });
  let pedido = null;
  try { pedido = JSON.parse((await lerEntrada(req)).bruto); } catch { /* 401 abaixo */ }
  const { atual, nova } = pedido || {};
  const usuario = await acesso.buscarUsuario(quem.usuario);
  if (!tentativas.has(quem.usuario)) tentativas.set(quem.usuario, { erros: 0, livre_em: 0, em_curso: 0 });
  const conta = tentativas.get(quem.usuario);
  const lotado = conta.erros + conta.em_curso >= LOGIN_ERROS_MAXIMO;
  const espere_s = lotado && conta.livre_em <= Date.now() ? LOGIN_ESPERA_S : Math.ceil((conta.livre_em - Date.now()) / 1000);
  if (espere_s > 0) {
    res.setHeader('Retry-After', String(espere_s));
    return responder(res, 429, { erro: `muitas senhas erradas seguidas: tente de novo em ${espere_s} s`, espere_s });
  }
  conta.em_curso++;
  let confere = false;
  try { confere = typeof atual === 'string' && await acesso.senhaConfere(usuario, atual); } finally { conta.em_curso--; }
  if (!confere) {
    contarErro(conta);
    log(S, `TROCA DE SENHA RECUSADA usuario=${quem.usuario} (senha atual errada)`);
    return responder(res, 401, { erro: 'senha atual errada' });
  }
  conta.erros = 0;
  if (typeof nova !== 'string' || nova.length < 10 || nova.length > 200) return responder(res, 422, { erro: 'a senha nova precisa ter de 10 a 200 caracteres' });
  if (nova === atual) return responder(res, 422, { erro: 'a senha nova precisa ser diferente da atual' });
  await acesso.trocarSenha(quem.usuario, quem.tenant, nova);
  log(S, `SENHA TROCADA usuario=${quem.usuario}`);
  responder(res, 200, { ok: true });
}

// A senha so vale no corpo: endereco fica em historico e em log. Por isso o login le o corpo
// bruto, e nao "dados", que mistura os parametros do endereco.
async function login(req, res) {
  // Rota aberta a quem nao tem token: corpo sem tamanho declarado, ou grande, nem e lido.
  if (!(Number(req.headers['content-length']) <= 1000)) {
    log(S, 'LOGIN RECUSADO usuario=desconhecido (corpo ausente ou grande demais)');
    return responder(res, 413, { erro: 'corpo ausente ou grande demais' });
  }
  let pedido = null;
  try { pedido = JSON.parse((await lerEntrada(req)).bruto); } catch { /* corpo invalido ou cortado: 401 abaixo */ }
  const { usuario, senha } = pedido || {};
  const cadastrado = typeof usuario === 'string' ? await acesso.buscarUsuario(usuario) : undefined;
  const existe = Boolean(cadastrado);
  if (existe && !tentativas.has(usuario)) tentativas.set(usuario, { erros: 0, livre_em: 0, em_curso: 0 });
  const conta = existe ? tentativas.get(usuario) : { erros: 0, livre_em: 0, em_curso: 0 };
  // Tentativas ainda em conta (scrypt em andamento) contam como erros: sem isso, um lote de pedidos simultaneos
  // passaria todo pelo teste antes de o primeiro erro ser contado.
  const lotado = conta.erros + conta.em_curso >= LOGIN_ERROS_MAXIMO;
  const espere_s = lotado && conta.livre_em <= Date.now() ? LOGIN_ESPERA_S : Math.ceil((conta.livre_em - Date.now()) / 1000);
  if (espere_s > 0) {
    log(S, `LOGIN RECUSADO usuario=${usuario} (espera de ${espere_s} s)`);
    res.setHeader('Retry-After', String(espere_s));
    return responder(res, 429, { erro: `muitas senhas erradas seguidas: tente de novo em ${espere_s} s`, espere_s });
  }
  conta.em_curso++;
  let confere = false;
  try { confere = typeof senha === 'string' && await acesso.senhaConfere(cadastrado, senha); } finally { conta.em_curso--; }
  if (!confere) {
    contarErro(conta);
    // O texto digitado nao vai ao log: pode trazer quebra de linha, ou a senha no campo errado (divida D5).
    log(S, `LOGIN RECUSADO usuario=${existe ? usuario : 'desconhecido'}`);
    return responder(res, 401, { erro: 'usuario ou senha invalidos' });
  }
  conta.erros = 0;  // so erros seguidos contam
  if (!cadastrado.ativo || !cadastrado.cooperativa_ativa) {
    log(S, `LOGIN RECUSADO usuario=${usuario} (acesso desativado)`);
    return responder(res, 403, { erro: 'acesso desativado' });
  }
  const { tenant } = cadastrado;
  log(S, `LOGIN usuario=${usuario} tenant=${tenant}`);
  responder(res, 200, { token: jwt.assinar({ sub: usuario, tenant }, JWT_SEGREDO, JWT_VALIDADE_S), expira_em_s: JWT_VALIDADE_S, papel: cadastrado.papel, provisoria: cadastrado.provisoria });
}

// Sem o banco de acesso, ninguem entra nem registra (ADR 019): e o preco de a desativacao valer na hora.
function semAcesso(res, erro) {
  log(S, `ACESSO INDISPONIVEL: ${erro.message}`);
  if (!res.headersSent) responder(res, 503, { erro: 'banco de acesso indisponivel' });
}

// Usuarios da cooperativa (so o gestor; o papel ja foi conferido). Tudo escopado pela cooperativa de quem chama:
// usuario de outra cooperativa recebe o mesmo 404 de usuario que nao existe.
const LOGIN_NOVO = /^[a-z0-9][a-z0-9-]{0,29}$/;
const booleano = v => v === true || v === 'true' ? true : v === false || v === 'false' ? false : undefined;

async function rotasUsuarios(req, res, quem, caminho) {
  const { dados } = await lerEntrada(req);
  const partes = caminho.split('/').map(decodeURIComponent);  // ['', 'usuarios', login?, acao?]
  if (partes.length === 2 && req.method === 'GET') return responder(res, 200, { usuarios: await acesso.listarUsuarios(quem.tenant) });
  if (partes.length === 2 && req.method === 'POST') {
    if (typeof dados.nome !== 'string' || !LOGIN_NOVO.test(dados.nome)) return responder(res, 422, { erro: 'nome: de 1 a 30 letras minusculas, numeros ou hifen' });
    if (!['gestor', 'balanceiro'].includes(dados.papel)) return responder(res, 422, { erro: 'papel: gestor ou balanceiro' });
    const novo = await acesso.criarUsuario(quem.tenant, dados.nome, dados.papel);
    if (!novo) return responder(res, 409, { erro: 'ja existe usuario com este nome nesta cooperativa' });
    log(S, `USUARIO ${novo.login} criado por ${quem.usuario}`);  // a senha provisoria nunca vai ao log
    return responder(res, 201, novo);
  }
  const [, , login, acao] = partes;
  if (partes.length === 4 && req.method === 'POST' && acao === 'senha') {
    const nova = await acesso.novaProvisoria(quem.tenant, login);
    if (!nova) return responder(res, 404, { erro: 'usuario nao encontrado nesta cooperativa' });
    log(S, `SENHA PROVISORIA NOVA para ${login}, pedida por ${quem.usuario}`);
    return responder(res, 200, nova);
  }
  if (partes.length === 4 && req.method === 'POST' && acao === 'situacao') {
    const ativo = booleano(dados.ativo);
    if (ativo === undefined) return responder(res, 422, { erro: 'ativo: true ou false' });
    const r = await acesso.mudarSituacao(quem.tenant, login, ativo);
    if (r === 'nao existe aqui') return responder(res, 404, { erro: 'usuario nao encontrado nesta cooperativa' });
    if (r === 'ultimo gestor') return responder(res, 422, { erro: 'e o ultimo gestor ativo da cooperativa' });
    log(S, `USUARIO ${login} ${ativo ? 'reativado' : 'desativado'} por ${quem.usuario}`);
    return responder(res, 200, { login, ativo });
  }
  responder(res, 404, { erro: 'rota desconhecida' });
}

function servirTela(res, [arquivo, tipo]) {
  fs.readFile(path.join(__dirname, 'public', arquivo), (erro, conteudo) => {
    if (erro) return responder(res, 404, { erro: 'tela nao encontrada' });
    res.writeHead(200, { 'Content-Type': tipo, 'Cache-Control': 'no-store', ...CABECALHOS_TELA });
    res.end(conteudo);
  });
}

// Relatorio "producao x cobranca": nao existe JOIN entre dois bancos. O gateway chama
// os dois servicos e junta as respostas (composicao de API). Cada chamada tem timeout
// de 2 s e plano B: se a cobranca nao responder, o relatorio sai parcial, nao trava.
async function relatorio(quem, cabecalhos) {
  const [cotas, taxas] = await Promise.allSettled([
    chamar(PRODUCAO + '/cotas', { cabecalhos, timeoutMs: 2000 }),
    chamar(COBRANCA + '/taxas', { cabecalhos, timeoutMs: 2000 }),
  ]);
  const ok = r => r.status === 'fulfilled' && r.value.status === 200;
  return {
    tenant: quem.tenant,
    producao: ok(cotas) ? cotas.value.corpo.cotas : 'INDISPONIVEL',
    cobranca: ok(taxas) ? { total: taxas.value.corpo.total, taxas: taxas.value.corpo.taxas } : 'INDISPONIVEL (relatorio parcial)',
  };
}

http.createServer(async (req, res) => {
  const inicio = Date.now();
  const url = lerUrl(req);
  if (!url) return responder(res, 400, { erro: 'endereco invalido' });
  const caminho = url.pathname;
  if (caminho === '/saude') return responder(res, 200, { gateway: 'ok' });

  if (req.method === 'GET' && Object.hasOwn(ESTATICOS, caminho)) return servirTela(res, ESTATICOS[caminho]);
  if (req.method === 'POST' && caminho === '/login') return login(req, res).catch(erro => semAcesso(res, erro));

  let quem;
  try { quem = await identificar(req); } catch (erro) { return semAcesso(res, erro); }
  if (!quem) return responder(res, 401, { erro: 'token ausente ou invalido' });
  if (quem.recusa) return responder(res, 403, { erro: quem.recusa });
  // Quem entrou com a senha provisoria so consegue trocar a senha.
  const ehTroca = req.method === 'POST' && caminho === '/senha';
  if (quem.provisoria && !ehTroca) return responder(res, 403, { erro: 'troque a senha provisoria antes de usar o sistema: POST /senha com { atual, nova }' });
  if (ehTroca) return trocarSenha(req, res, quem).catch(erro => semAcesso(res, erro));
  const { tenant } = quem;
  if (exigeGestor(req.method, caminho) && quem.papel !== 'gestor') {
    log(S, `tenant=${tenant} usuario=${quem.usuario} ${req.method} ${caminho} RECUSADO (papel ${quem.papel || 'nenhum'})`);
    return responder(res, 403, { erro: 'esta rota exige o papel gestor' });
  }
  const rid = crypto.randomBytes(3).toString('hex');
  res.setHeader('x-request-id', rid);  // o mesmo req= dos logs; a tela mostra

  const faixa = faixaDe(caminho);
  const vaga = await pedirVaga(tenant, faixa, res);
  if (vaga === 'cliente desistiu') return;
  if (vaga !== 'vaga') {
    log(S, `req=${rid} tenant=${tenant} faixa=${faixa} RECUSADO (${vaga}) apos ${Date.now() - inicio} ms`);
    res.setHeader('Retry-After', '1');  // em segundos: quando vale tentar de novo
    return responder(res, 429, {
      erro: `limite do tenant ${tenant}, faixa ${faixa}: ${vaga} (teto de ${FAIXAS[faixa].max} requisicoes em andamento)`,
      esperou_ms: Date.now() - inicio,
    });
  }

  // O cabecalho x-tenant-id que o cliente mandar e DESCARTADO: quem define o tenant e o token.
  // A assinatura prova aos servicos que foi o gateway quem escreveu o tenant (ADR 013).
  const cabecalhos = {
    'x-tenant-id': tenant, 'x-assinatura': assinar(SEGREDO_GATEWAY, tenant),
    'x-usuario': quem.usuario, 'x-request-id': rid,
  };
  try {
    if (caminho === '/eu') return responder(res, 200, { tenant: quem.tenant, usuario: quem.usuario });
    if (caminho === '/relatorio') {
      const r = await relatorio(quem, cabecalhos);
      log(S, `req=${rid} tenant=${tenant} GET /relatorio (composicao) ${Date.now() - inicio} ms`);
      return responder(res, 200, { ...r, total_ms: Date.now() - inicio });
    }
    if (/^\/usuarios(\/|$)/.test(caminho)) return await rotasUsuarios(req, res, quem, caminho);
    const rota = ROTAS.find(r => caminho === r.prefixo || caminho.startsWith(r.prefixo + '/'));
    if (!rota) return responder(res, 404, { erro: 'rota desconhecida' });

    const { dados } = await lerEntrada(req);
    const temCorpo = req.method !== 'GET' && Object.keys(dados).length > 0;
    log(S, `req=${rid} tenant=${tenant} ${req.method} ${caminho} -> ${rota.nome}`);
    const r = await chamar(rota.destino + caminho, {
      metodo: req.method, cabecalhos, corpo: temCorpo ? dados : undefined, timeoutMs: 10000,
    });
    responder(res, r.status, r.corpo);
  } catch (erro) {
    log(S, `req=${rid} tenant=${tenant} FALHA ${erro.name}: servico nao respondeu`);
    responder(res, 503, { erro: 'servico indisponivel', total_ms: Date.now() - inicio });
  } finally {
    devolverVaga(tenant, faixa);
  }
}).listen(8080, () => log(S, 'produto na porta 8080'));

// ---------------- Painel do laboratorio (8081) ----------------
// Pede o segredo de operador (achado P1): curl.exe -u operador:<segredo>. O navegador pede a senha.
// GET  /chaves               -> estado de todas as chaves
// POST /chaves/<nome>/<on|off>
// GET  /fila                 -> eventos da outbox ainda nao entregues e, se houver, os recusados, por motivo
// GET  /cooperativas         -> as cooperativas abertas
// POST /cooperativas         -> { id, nome, gestor }: abre a cooperativa e devolve o login e a senha provisoria do gestor (uma vez)
// GET  /limite               -> limite por tenant e por faixa: configuracao, pedidos em andamento e na fila
const DONO = { 'limite-tenant': null, 'filtro-app': PRODUCAO, 'relay-duplica': PRODUCAO, 'idempotencia': COBRANCA };
const SEGREDO_OPERADOR = exigirSegredo('SEGREDO_OPERADOR');
// O painel repassa o segredo as rotas /lab da producao e da cobranca, que tambem o pedem.
const OPERADOR = { authorization: 'Basic ' + Buffer.from('operador:' + SEGREDO_OPERADOR).toString('base64') };
// O navegador manda a senha guardada ate num pedido feito por pagina de outro site; o Origin diz de
// que pagina o pedido saiu. Sem Origin e o curl: segue (divida D1).
const deOutroSite = req => req.headers.origin !== undefined && req.headers.origin !== 'http://' + req.headers.host;

const ID_COOPERATIVA = /^[a-z][a-z0-9-]{2,29}$/;
const LOGIN_GESTOR = /^[a-z0-9][a-z0-9-]{0,29}$/;

async function abrirCooperativa(req, res) {
  const { dados } = await lerEntrada(req);
  const { id, nome, gestor } = dados;
  if (typeof id !== 'string' || !ID_COOPERATIVA.test(id)) return responder(res, 422, { erro: 'id: de 3 a 30 letras minusculas, numeros ou hifen, comecando por letra' });
  if (typeof nome !== 'string' || nome.trim().length < 1 || nome.length > 100) return responder(res, 422, { erro: 'nome: de 1 a 100 caracteres' });
  if (typeof gestor !== 'string' || !LOGIN_GESTOR.test(gestor)) return responder(res, 422, { erro: 'gestor: de 1 a 30 letras minusculas, numeros ou hifen' });
  const aberta = await acesso.abrirCooperativa({ id, nome, gestor });
  if (!aberta) return responder(res, 409, { erro: 'ja existe cooperativa com este id' });
  log(S, `COOPERATIVA ${id} aberta, primeiro gestor ${aberta.login}`);  // a senha provisoria nunca vai ao log
  responder(res, 201, { id, nome, ...aberta });
}

http.createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', POLITICA_PAINEL);
  const url = lerUrl(req);
  if (!url) return responder(res, 400, { erro: 'endereco invalido' });
  if (!operadorConfere(req, res, SEGREDO_OPERADOR)) return;
  if (req.method !== 'GET' && deOutroSite(req)) return responder(res, 403, { erro: 'troca pedida por outro site' });
  const caminho = url.pathname;
  try {
    if (caminho === '/fila') {
      const r = await chamar(PRODUCAO + '/interno/fila');
      return responder(res, 200, r.corpo);
    }
    if (caminho === '/limite') {
      const tenants = {};
      const faixas = {};
      for (const [faixa, { max, fila }] of Object.entries(FAIXAS)) faixas[faixa] = { max_simultaneas: max, fila_maxima: fila };
      faixas.pesada.rotas = ROTAS_PESADAS;
      for (const { tenant } of Object.values(TOKENS)) {
        tenants[tenant] = {};
        for (const faixa of Object.keys(FAIXAS)) {
          const chave = tenant + ' ' + faixa;
          tenants[tenant][faixa] = { em_andamento: emAndamento[chave] || 0, na_fila: (filas[chave] || []).length };
        }
      }
      return responder(res, 200, { espera_maxima_ms: ESPERA_MAXIMA_MS, faixas, tenants });
    }
    if (caminho === '/chaves' && req.method === 'GET') {
      const estado = { ...chaves };
      for (const [nome, url] of [['producao', PRODUCAO], ['cobranca', COBRANCA]]) {
        try { Object.assign(estado, (await chamar(url + '/lab', { cabecalhos: OPERADOR })).corpo); } catch { estado[nome] = 'FORA DO AR'; }
      }
      return responder(res, 200, estado);
    }
    if (caminho.startsWith('/chaves/') && req.method === 'POST') {
      const [, , nome, valor] = caminho.split('/');
      if (!Object.hasOwn(DONO, nome) || !['on', 'off'].includes(valor)) return responder(res, 400, { erro: 'use /chaves/<nome>/<on|off>', chaves: Object.keys(DONO) });
      if (DONO[nome] === null) { chaves[nome] = valor; log(S, `CHAVE ${nome} = ${valor}`); return responder(res, 200, { [nome]: valor }); }
      const r = await chamar(`${DONO[nome]}/lab/${nome}/${valor}`, { metodo: 'POST', cabecalhos: OPERADOR });
      return responder(res, r.status, { [nome]: r.corpo[nome] });
    }
    if (caminho === '/cooperativas' && req.method === 'GET') return responder(res, 200, { cooperativas: await acesso.listarCooperativas() });
    if (caminho === '/cooperativas' && req.method === 'POST') return await abrirCooperativa(req, res);
    let m;
    if ((m = caminho.match(/^\/cooperativas\/([^/]+)\/situacao$/)) && req.method === 'POST') {
      const ativa = booleano((await lerEntrada(req)).dados.ativa);
      if (ativa === undefined) return responder(res, 422, { erro: 'ativa: true ou false' });
      if (!await acesso.situacaoDaCooperativa(decodeURIComponent(m[1]), ativa)) return responder(res, 404, { erro: 'cooperativa nao existe' });
      log(S, `COOPERATIVA ${decodeURIComponent(m[1])} ${ativa ? 'reativada' : 'desativada'}`);
      return responder(res, 200, { id: decodeURIComponent(m[1]), ativa });
    }
    if ((m = caminho.match(/^\/cooperativas\/([^/]+)\/gestores\/([^/]+)\/senha$/)) && req.method === 'POST') {
      const nova = await acesso.novaProvisoriaDoGestor(decodeURIComponent(m[1]), decodeURIComponent(m[2]));
      if (!nova) return responder(res, 404, { erro: 'cooperativa ou gestor nao existe' });
      log(S, `SENHA PROVISORIA NOVA para o gestor ${nova.login}`);  // a senha nunca vai ao log
      return responder(res, 200, nova);
    }
    responder(res, 404, { erro: 'painel: use /chaves, /fila, /limite ou /cooperativas' });
  } catch (erro) {
    responder(res, 503, { erro: 'servico dono da chave esta fora do ar' });
  }
}).listen(8081, () => log(S, 'painel do laboratorio na porta 8081'));
