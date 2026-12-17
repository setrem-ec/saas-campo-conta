// O que cada papel do banco pode fazer (init.sql dos dois serviços; ADRs 002, 015 e 017).
// Os outros testes provam o efeito pela porta do gateway. Este prova a permissão: se um GRANT a
// mais entrar no init.sql, nada quebra para quem usa o produto, e só este teste fica vermelho.
//
// Como rodar, com o sistema no ar (docker compose up -d --build --wait):
//   node --test --test-concurrency=1
// O teste consulta os bancos com cada papel (testes/banco.js).
//
// Efeito de cada execução: nenhum. Toda escrita daqui leva "WHERE false": o banco confere a
// permissão antes de procurar linha, e nenhuma linha muda nem se a permissão existir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { consultar } = require('./banco');

const COTA = "INSERT INTO cota (tenant_id, associado, safra, limite_kg) SELECT 'alvorada', 'X', '2026', 1 WHERE false";
const ASSOCIADO = "INSERT INTO associado (tenant_id, codigo, nome) SELECT 'alvorada', 'X', 'X' WHERE false";
const ENTREGA = "INSERT INTO entrega (tenant_id, associado, safra, kg) SELECT 'alvorada', 'X', '2026', 1 WHERE false";
const EVENTO = "INSERT INTO outbox (tipo, tenant_id, payload) SELECT 'X', 'alvorada', '{}' WHERE false";
const TAXA = "INSERT INTO taxa (tenant_id, entrega_id, associado, kg, valor) SELECT 'alvorada', 1, 'X', 1, 1 WHERE false";
const PROCESSADO = "INSERT INTO evento_processado (evento_id, tenant_id) SELECT 1, 'alvorada' WHERE false";

// "pode" é o controle: sem ele, um papel que nem conecta passaria por bem protegido.
const PAPEIS = [
  {
    banco: 'producao', papel: 'app_relay', quem: 'o relay',
    pode: ['SELECT count(*) FROM outbox', 'UPDATE outbox SET enviado_em = now() WHERE false',
      "UPDATE outbox SET recusado_em = now(), motivo_recusa = 'X' WHERE false"],
    naoPode: [
      'SELECT count(*) FROM cota', 'SELECT count(*) FROM entrega', 'SELECT count(*) FROM associado', COTA, ENTREGA, EVENTO,
      'UPDATE cota SET entregue_kg = 0 WHERE false', 'UPDATE entrega SET kg = 1 WHERE false',
      'DELETE FROM cota WHERE false', 'DELETE FROM entrega WHERE false',
      "UPDATE outbox SET payload = '{}' WHERE false", "UPDATE outbox SET tenant_id = 'burica' WHERE false",
      "UPDATE outbox SET tipo = 'X' WHERE false", 'UPDATE outbox SET criado_em = now() WHERE false',
      'DELETE FROM outbox WHERE false',
    ],
  },
  {
    banco: 'producao', papel: 'app_producao', quem: 'a produção',
    pode: ['UPDATE cota SET entregue_kg = 0 WHERE false', ENTREGA, EVENTO, ASSOCIADO, 'UPDATE associado SET nome = \'X\' WHERE false'],
    naoPode: [
      'DELETE FROM associado WHERE false', 'DELETE FROM cota WHERE false', 'DELETE FROM entrega WHERE false', 'DELETE FROM outbox WHERE false',
      'UPDATE outbox SET enviado_em = now() WHERE false', "UPDATE outbox SET recusado_em = now(), motivo_recusa = 'X' WHERE false",
    ],
  },
  {
    banco: 'cobranca', papel: 'app_cobranca', quem: 'a cobrança',
    pode: [TAXA, PROCESSADO],
    naoPode: [
      'UPDATE taxa SET valor = 0 WHERE false', 'DELETE FROM taxa WHERE false',
      'UPDATE evento_processado SET processado_em = now() WHERE false', 'DELETE FROM evento_processado WHERE false',
    ],
  },
  {
    banco: 'producao', papel: 'operador_exclusao', quem: 'a exclusão, no banco da produção,',
    pode: ['DELETE FROM associado WHERE false', 'DELETE FROM cota WHERE false', 'DELETE FROM entrega WHERE false', 'DELETE FROM outbox WHERE false'],
    naoPode: [
      ASSOCIADO, 'UPDATE associado SET nome = \'X\' WHERE false', COTA, ENTREGA, EVENTO, 'UPDATE cota SET limite_kg = 1 WHERE false',
      'UPDATE entrega SET kg = 1 WHERE false', 'UPDATE outbox SET enviado_em = now() WHERE false',
    ],
  },
  {
    banco: 'cobranca', papel: 'operador_exclusao', quem: 'a exclusão, no banco da cobrança,',
    pode: ['DELETE FROM taxa WHERE false', 'DELETE FROM evento_processado WHERE false'],
    naoPode: [
      TAXA, PROCESSADO, 'UPDATE taxa SET valor = 0 WHERE false',
      'UPDATE evento_processado SET processado_em = now() WHERE false',
    ],
  },
  {
    banco: 'acesso', papel: 'operador_exclusao', quem: 'a exclusão, no banco de acesso,',
    pode: ['DELETE FROM usuario WHERE false', 'DELETE FROM cooperativa WHERE false', 'SELECT count(*) FROM usuario'],
    naoPode: [
      "INSERT INTO usuario (login, cooperativa_id, papel, sal, hash) SELECT 'x', 'alvorada', 'gestor', 'x', 'x' WHERE false",
      "INSERT INTO cooperativa (id, nome) SELECT 'xxx', 'X' WHERE false", 'UPDATE cooperativa SET ativa = false WHERE false', 'UPDATE usuario SET ativo = false WHERE false',
    ],
  },
  {
    banco: 'acesso', papel: 'app_acesso_leitor', quem: 'o leitor do acesso',
    pode: ['SELECT count(*) FROM usuario', 'SELECT count(*) FROM cooperativa'],
    naoPode: [
      "INSERT INTO cooperativa (id, nome) SELECT 'xxx', 'X' WHERE false", 'UPDATE cooperativa SET ativa = false WHERE false',
      "INSERT INTO usuario (login, cooperativa_id, papel, sal, hash) SELECT 'x', 'alvorada', 'gestor', 'x', 'x' WHERE false",
      'UPDATE usuario SET ativo = false WHERE false', 'DELETE FROM usuario WHERE false', 'DELETE FROM cooperativa WHERE false',
    ],
  },
  {
    banco: 'acesso', papel: 'app_acesso_escritor', quem: 'o escritor do acesso',
    pode: ['UPDATE usuario SET ativo = true WHERE false', "INSERT INTO usuario (login, cooperativa_id, papel, sal, hash) SELECT 'x', 'alvorada', 'gestor', 'x', 'x' WHERE false"],
    naoPode: [
      'UPDATE cooperativa SET ativa = false WHERE false', "INSERT INTO cooperativa (id, nome) SELECT 'xxx', 'X' WHERE false",
      "UPDATE usuario SET cooperativa_id = 'burica' WHERE false", "UPDATE usuario SET login = 'x' WHERE false",
      'DELETE FROM usuario WHERE false', 'DELETE FROM cooperativa WHERE false',
    ],
  },
  {
    banco: 'acesso', papel: 'app_acesso_operador', quem: 'o operador do acesso',
    pode: ['UPDATE cooperativa SET ativa = true WHERE false', "INSERT INTO cooperativa (id, nome) SELECT 'xxx', 'X' WHERE false"],
    naoPode: ['DELETE FROM usuario WHERE false', 'DELETE FROM cooperativa WHERE false', "UPDATE usuario SET papel = 'gestor' WHERE false", "UPDATE usuario SET cooperativa_id = 'burica' WHERE false"],
  },
];

test('permissões dos papéis do banco', async (t) => {
  for (const { banco, papel, quem, pode, naoPode } of PAPEIS) {
    await t.test(`${quem} faz o que precisa`, async () => {
      for (const sql of pode) await assert.doesNotReject(consultar(banco, sql, { papel }), `${papel} devia poder: ${sql}`);
    });

    await t.test(`${quem} não faz nada além disso`, async () => {
      for (const sql of naoPode) {
        await assert.rejects(consultar(banco, sql, { papel }), /permission denied/, `${papel} não devia poder: ${sql}`);
      }
      // TRUNCATE ignora a política por linha e não aceita WHERE: aqui se pergunta pela permissão, sem executar.
      assert.equal(await consultar(banco, 'SELECT count(*) FROM pg_tables WHERE schemaname = \'public\' ' +
        `AND has_table_privilege('${papel}', format('%I.%I', schemaname, tablename), 'TRUNCATE')`), '0', `${papel} não devia poder TRUNCATE`);
    });
  }

  // Superusuário, quem tem BYPASSRLS e o dono da tabela ignoram a política por linha, e nenhum GRANT mostra isso.
  for (const [banco, papeis] of [['producao', 3], ['cobranca', 2], ['acesso', 4]]) {
    await t.test(`no banco ${banco}, nenhum papel do sistema ignora a política por linha`, async () => {
      const doSistema = "rolname IN ('app_producao', 'app_relay', 'app_cobranca', 'operador_exclusao', 'app_acesso_leitor', 'app_acesso_escritor', 'app_acesso_operador')";
      assert.equal(await consultar(banco, `SELECT count(*) FROM pg_roles WHERE ${doSistema}`), String(papeis));
      assert.equal(await consultar(banco, `SELECT count(*) FROM pg_roles WHERE ${doSistema} AND (rolsuper OR rolbypassrls)`), '0');
      assert.equal(await consultar(banco, `SELECT count(*) FROM pg_tables JOIN pg_roles ON rolname = tableowner WHERE ${doSistema}`), '0',
        'um papel do sistema é dono de tabela');
    });
  }
});

// A política por linha da evento_processado (dívida D7): sem ela, o papel da exclusão, usado à mão,
// apagaria os eventos processados de todas as cooperativas.
test('evento processado: cada papel só alcança os da cooperativa da vez', async (t) => {
  const DOIS = 'evento_id IN (987654330, 987654331)';
  t.after(() => consultar('cobranca', `DELETE FROM evento_processado WHERE ${DOIS}`));
  await consultar('cobranca', "INSERT INTO evento_processado (evento_id, tenant_id) VALUES (987654330, 'alvorada'), (987654331, 'burica')");
  const ver = opcoes => consultar('cobranca', `SELECT count(*) FROM evento_processado WHERE ${DOIS}`, opcoes);
  const apagar = opcoes => consultar('cobranca', `WITH a AS (DELETE FROM evento_processado WHERE ${DOIS} RETURNING 1) SELECT count(*) FROM a`, opcoes);

  for (const papel of ['app_cobranca', 'operador_exclusao']) {
    await t.test(`${papel} vê só o da cooperativa da vez, e nenhum sem cooperativa`, async () => {
      assert.equal(await ver({ papel, tenant: 'burica' }), '1');
      assert.equal(await ver({ papel }), '0');
    });
  }
  await t.test('a cobrança não grava evento em nome de outra cooperativa', async () => {
    await assert.rejects(consultar('cobranca', "INSERT INTO evento_processado (evento_id, tenant_id) VALUES (987654331, 'alvorada')",
      { papel: 'app_cobranca', tenant: 'burica' }), /row-level security/);
  });
  await t.test('a exclusão apaga só o da cooperativa da vez', async () => {
    assert.equal(await apagar({ papel: 'operador_exclusao' }), '0');
    assert.equal(await apagar({ papel: 'operador_exclusao', tenant: 'burica' }), '1');
    assert.equal(await ver(), '1', 'o evento da Alvorada sumiu');
  });
});
