-- Banco de ACESSO (ADR 019): cooperativas e usuarios. So o gateway conecta aqui.
-- A senha nunca fica em texto: o banco guarda o resultado do scrypt (N=16384, r=8, p=1, 64 bytes) e um sal por usuario, em hexadecimal.
-- Tres papeis, como no ADR 015: o leitor serve ao login e a cada pedido e alcanca todas as cooperativas; o escritor
-- (rotas do gestor) obedece a politica por linha; o do operador abre e desativa cooperativa (porta 8081).

CREATE ROLE app_acesso_leitor LOGIN PASSWORD 'lab';
CREATE ROLE app_acesso_escritor LOGIN PASSWORD 'lab';
CREATE ROLE app_acesso_operador LOGIN PASSWORD 'lab';
-- Exclusao por cooperativa (ferramentas/excluir-cooperativa.js, ADR 017): le e apaga, nada mais. A politica por linha vale para ele.
CREATE ROLE operador_exclusao LOGIN PASSWORD 'lab';

CREATE TABLE cooperativa (
  id    text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{2,29}$'),
  nome  text NOT NULL CHECK (length(nome) BETWEEN 1 AND 100),
  ativa boolean NOT NULL DEFAULT true
);

CREATE TABLE usuario (
  login          text PRIMARY KEY,
  cooperativa_id text NOT NULL REFERENCES cooperativa (id),
  papel          text NOT NULL CHECK (papel IN ('gestor', 'balanceiro')),
  sal            text NOT NULL,
  hash           text NOT NULL,
  provisoria     boolean NOT NULL DEFAULT false,
  ativo          boolean NOT NULL DEFAULT true
);

ALTER TABLE usuario ENABLE ROW LEVEL SECURITY;
CREATE POLICY escritor ON usuario TO app_acesso_escritor
  USING (cooperativa_id = current_setting('app.tenant', true))
  WITH CHECK (cooperativa_id = current_setting('app.tenant', true));
CREATE POLICY leitor ON usuario TO app_acesso_leitor USING (true);
-- O operador so cria o primeiro gestor, com senha provisoria. Nao le usuario, nao troca hash nem papel de ninguem (ADR 019).
CREATE POLICY operador_insere ON usuario FOR INSERT TO app_acesso_operador WITH CHECK (papel = 'gestor' AND provisoria);
-- ... e da senha provisoria nova ao gestor que a perdeu: so gestor, e a senha que ele recebe e sempre provisoria.
CREATE POLICY operador_le ON usuario FOR SELECT TO app_acesso_operador USING (papel = 'gestor');
CREATE POLICY operador_atualiza ON usuario FOR UPDATE TO app_acesso_operador USING (papel = 'gestor') WITH CHECK (papel = 'gestor' AND provisoria);

CREATE POLICY exclusao ON usuario TO operador_exclusao USING (cooperativa_id = current_setting('app.tenant', true));

GRANT SELECT ON cooperativa, usuario TO app_acesso_leitor;
GRANT SELECT, DELETE ON cooperativa, usuario TO operador_exclusao;
GRANT SELECT ON cooperativa TO app_acesso_escritor;
GRANT SELECT, INSERT, UPDATE (papel, sal, hash, provisoria, ativo) ON usuario TO app_acesso_escritor;
GRANT SELECT, INSERT, UPDATE (nome, ativa) ON cooperativa TO app_acesso_operador;
GRANT INSERT ON usuario TO app_acesso_operador;
GRANT SELECT (login, cooperativa_id, papel), UPDATE (sal, hash, provisoria) ON usuario TO app_acesso_operador;

-- Dados de exemplo (senha de bancada: lab). Quem le este arquivo conhece as senhas: troque-as antes de publicar o sistema.
INSERT INTO cooperativa (id, nome) VALUES ('alvorada', 'Alvorada'), ('burica', 'Burica');
INSERT INTO usuario (login, cooperativa_id, papel, sal, hash) VALUES
  ('ana', 'alvorada', 'gestor', '5893a12cb8897cd4d7560a918794824c', '1f326e3a673eeef54df53d43ee62ce42e3ee434971f13c5008240fa53aa7cd9bd35e1ba72b5a2e49cc11d0996ad6b6482603bf9ccc4d125a7c35faee41e035d3'),
  ('beto', 'burica', 'gestor', '60969d3fa4815aafd4dd937f3afd6cc6', '2fd179db6c19853335b0fbeaab828e6755a1a9161d3593ae4661257300b26e75b9e3c0922b92d0a6d8b5b291b27466f57f03f4a4c65ace4fc262e12af825ce5e'),
  ('carla', 'alvorada', 'balanceiro', '1ec697b7c1eba14d4f452b99ae61a7b1', '1fed27d78192123dfec7c0431bd68d6441e4c8c942d6e1c2bf7615a2b439fe080b105259a20222ddee6840bcb66f5c97fa454ac7175b140e98743eb1692590a6');
