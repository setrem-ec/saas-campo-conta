// Os quatro segredos não têm valor padrão: o Compose recusa subir sem eles, e o exemplo.env traz os
// de bancada (docs/seguranca-enc15.md, seção 2). Sem isto, quem publicasse o sistema sem trocar nada
// usaria segredos que estão neste repositório público.
//
// O teste só pede ao Compose para ler o compose.yaml ("config"): não sobe nem muda nada.
// Dentro do Compose (serviço ferramentas) não há docker, e o teste é pulado.
//
// Como rodar:
//   node --test testes/segredos.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');
const SEGREDOS = ['SEGREDO_EVENTOS', 'SEGREDO_GATEWAY', 'SEGREDO_OPERADOR', 'JWT_SEGREDO'];
const DENTRO = Boolean(process.env.PRODUCAO_URL);

// Lê o compose.yaml só com as variáveis do arquivo pedido: as do terminal e as do .env não contam.
function configurar(arquivoEnv) {
  const env = { ...process.env };
  for (const nome of SEGREDOS) delete env[nome];
  const r = spawnSync('docker', ['compose', '--env-file', arquivoEnv, 'config', '--format', 'json'],
    { cwd: RAIZ, env, encoding: 'utf8', timeout: 30000 });
  return { codigo: r.status, saida: r.stdout || '', erro: r.stderr || '' };
}

test('os segredos não têm valor padrão', { skip: DENTRO && 'dentro do Compose não há docker' }, async (t) => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'campoconta-'));
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const arquivo = path.join(pasta, 'teste.env');

  for (const falta of SEGREDOS) {
    await t.test(`sem ${falta}, ou com ele vazio, o Compose recusa e diz o que fazer`, () => {
      const outros = SEGREDOS.filter(nome => nome !== falta).map(nome => `${nome}=qualquer\n`).join('');
      for (const linha of ['', `${falta}=\n`]) {
        fs.writeFileSync(arquivo, outros + linha);
        const r = configurar(arquivo);
        assert.notEqual(r.codigo, 0, 'o Compose aceitou subir sem o segredo');
        assert.match(r.erro, new RegExp(falta));
        assert.match(r.erro, /exemplo\.env/);
      }
    });
  }

  await t.test('com o exemplo.env, cada serviço recebe os segredos de bancada', () => {
    const r = configurar(path.join(RAIZ, 'exemplo.env'));
    assert.equal(r.codigo, 0, r.erro);
    const { producao, cobranca, gateway } = JSON.parse(r.saida).services;
    for (const servico of [producao, cobranca]) {
      assert.equal(servico.environment.SEGREDO_EVENTOS, 'bancada-eventos');
      assert.equal(servico.environment.SEGREDO_GATEWAY, 'bancada-gateway');
      assert.equal(servico.environment.SEGREDO_OPERADOR, 'bancada-operador');
    }
    assert.equal(gateway.environment.SEGREDO_GATEWAY, 'bancada-gateway');
    assert.equal(gateway.environment.SEGREDO_OPERADOR, 'bancada-operador');
    assert.equal(gateway.environment.JWT_SEGREDO, 'bancada-jwt');
  });
});
