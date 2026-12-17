// JWT (JSON Web Token) assinado com HS256, feito so com node:crypto, sem biblioteca (ADR 014).
// Sao tres partes em base64url separadas por ponto: cabecalho.claims.assinatura.
// O conteudo NAO e cifrado: qualquer um le os claims (a tela mostra isso). O que a
// assinatura garante e que ninguem os alterou sem o segredo.
const crypto = require('crypto');

const EMISSOR = 'campoconta-gateway';
const json64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
const assinatura = (dados, segredo) => crypto.createHmac('sha256', segredo).update(dados).digest('base64url');

function assinar({ sub, tenant, papel }, segredo, validadeS) {
  const agora = Math.floor(Date.now() / 1000);
  const dados = json64({ alg: 'HS256', typ: 'JWT' }) + '.' +
    json64({ sub, tenant, papel, iat: agora, exp: agora + validadeS, iss: EMISSOR });
  return dados + '.' + assinatura(dados, segredo);
}

// Devolve os claims, ou null. A assinatura vem primeiro: nada do token e lido antes dela.
function verificar(token, segredo) {
  const [cabecalho, corpo, recebida] = token.split('.');
  if (!recebida) return null;  // menos de tres partes, ou sem assinatura
  const esperada = Buffer.from(assinatura(cabecalho + '.' + corpo, segredo));
  const obtida = Buffer.from(recebida);
  // timingSafeEqual: compara sem vazar, pelo tempo, quantos caracteres bateram.
  if (esperada.length !== obtida.length || !crypto.timingSafeEqual(esperada, obtida)) return null;
  try {
    const { alg } = JSON.parse(Buffer.from(cabecalho, 'base64url'));
    const claims = JSON.parse(Buffer.from(corpo, 'base64url'));
    const agora = Math.floor(Date.now() / 1000);
    const valido = alg === 'HS256' && claims.iss === EMISSOR && typeof claims.exp === 'number' && claims.exp > agora
      && typeof claims.tenant === 'string' && typeof claims.sub === 'string';
    return valido ? claims : null;
  } catch { return null; }  // parte que nao e JSON, ou e null
}

module.exports = { assinar, verificar };
