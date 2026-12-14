// Utilitarios compartilhados pelos tres servicos: log, leitura de requisicao,
// resposta JSON, chamada HTTP com TIMEOUT (nenhuma chamada entre servicos sai sem limite)
// e assinatura das chamadas internas (ADR 013).
const crypto = require('crypto');

function log(servico, msg) {
  const hora = new Date().toISOString().slice(11, 23);
  console.log(`${hora} [${servico}] ${msg}`);
}

// Endereco malformado (ex.: "//") faz o new URL lancar. Aqui vira null, e quem chamou
// responde 400: uma excecao fora do try derrubaria o processo, e nada o sobe de volta
// (achado S1 de docs/seguranca-enc15.md).
function lerUrl(req) {
  try { return new URL(req.url, 'http://x'); } catch { return null; }
}

// Aceita parametros na URL (?kg=400) ou corpo JSON. A URL existe para o curl do
// PowerShell, que estraga aspas de JSON. Endereco malformado: caminho null.
// "bruto" e o corpo como chegou: e sobre ele que se confere a assinatura de um evento.
async function lerEntrada(req) {
  const url = lerUrl(req);
  if (!url) return { caminho: null, dados: {}, bruto: '' };
  const dados = Object.fromEntries(url.searchParams);
  let corpo = '';
  for await (const pedaco of req) corpo += pedaco;
  if (corpo.trim()) {
    // Copia campo a campo, sem "__proto__": com Object.assign, um corpo {"__proto__": {...}}
    // trocaria o prototipo de "dados" (achado S3 de docs/seguranca-enc15.md).
    try {
      for (const [chave, valor] of Object.entries(JSON.parse(corpo)))
        if (chave !== '__proto__') dados[chave] = valor;
    } catch { /* corpo nao-JSON (ou JSON que nao e objeto): ignora */ }
  }
  return { caminho: url.pathname, dados, bruto: corpo };
}

function responder(res, status, objeto) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(objeto) + '\n');
}

// Chamada a outro servico. Estourou timeoutMs, desiste e lanca erro: quem chamou decide o plano B.
async function chamar(url, { metodo = 'GET', cabecalhos = {}, corpo, timeoutMs = 2000 } = {}) {
  const resposta = await fetch(url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...cabecalhos },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem corpo */ }
  return { status: resposta.status, corpo: json };
}

// Assinatura HMAC-SHA256 de uma chamada interna (ADR 013). O segredo nao viaja: quem recebe
// refaz a conta com a sua copia e compara. Comparacao em tempo constante.
function assinar(segredo, texto) {
  return crypto.createHmac('sha256', segredo).update(texto).digest('hex');
}

function assinaturaConfere(segredo, texto, assinatura) {
  const esperada = Buffer.from(assinar(segredo, texto));
  const recebida = Buffer.from(String(assinatura || ''));
  return recebida.length === esperada.length && crypto.timingSafeEqual(recebida, esperada);
}

// Painel do laboratorio e rotas /lab (achado P1): o operador manda o segredo como senha do
// cabecalho Authorization Basic, com o usuario "operador". E o que "curl.exe -u operador:<segredo>"
// manda, e o que o navegador manda depois de pedir a senha. Sem o segredo, 401 e o pedido de senha.
function operadorConfere(req, res, segredo) {
  const [tipo, valor] = String(req.headers.authorization || '').split(' ');
  // Compara usuario e segredo juntos: o segredo certo com outro usuario nao entra (divida D4).
  const recebida = Buffer.from(/^Basic$/i.test(tipo) ? String(valor || '') : '', 'base64');
  const esperada = Buffer.from('operador:' + segredo);
  if (recebida.length === esperada.length && crypto.timingSafeEqual(recebida, esperada)) return true;
  res.setHeader('WWW-Authenticate', 'Basic realm="painel do laboratorio", charset="UTF-8"');
  responder(res, 401, { erro: 'falta o segredo de operador: curl.exe -u operador:<segredo>' });
  return false;
}

// Segredo que falta derruba o servico na partida: melhor nao subir do que aceitar qualquer um.
function exigirSegredo(nome) {
  if (!process.env[nome]) throw new Error(`falta a variavel de ambiente ${nome} (veja o compose.yaml)`);
  return process.env[nome];
}

const dormir = ms => new Promise(r => setTimeout(r, ms));

module.exports = { log, lerUrl, lerEntrada, responder, chamar, dormir, assinar, assinaturaConfere, operadorConfere, exigirSegredo };
