-- Banco do contexto PRODUCAO. So o servico "producao" conecta aqui.
-- O servico usa o papel app_producao, que NAO e dono das tabelas: por isso a
-- politica de isolamento (RLS) vale para ele. O relay da outbox usa o papel
-- app_relay, o unico que le os eventos de todas as cooperativas (ADR 015).

CREATE ROLE app_producao LOGIN PASSWORD 'lab';
CREATE ROLE app_relay LOGIN PASSWORD 'lab';
-- Exclusao por cooperativa (ferramentas/excluir-cooperativa.js, lgpd.md): le e apaga, nada mais.
-- A politica por linha vale para ele: so apaga a cooperativa da vez.
CREATE ROLE operador_exclusao LOGIN PASSWORD 'lab';

CREATE TABLE cota (
  id          serial PRIMARY KEY,
  tenant_id   text NOT NULL,
  associado   text NOT NULL,
  safra       text NOT NULL,
  limite_kg   integer NOT NULL,
  entregue_kg integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, associado, safra)
);

-- O nome do associado vive so aqui: nao vai ao evento, a cobranca nem a log (especificacao do cadastro).
CREATE TABLE associado (
  tenant_id text NOT NULL,
  codigo    text NOT NULL,
  nome      text NOT NULL,
  PRIMARY KEY (tenant_id, codigo)
);

CREATE TABLE entrega (
  id            serial PRIMARY KEY,
  tenant_id     text NOT NULL,
  associado     text NOT NULL,
  safra         text NOT NULL,
  kg            integer NOT NULL,
  registrada_em timestamptz NOT NULL DEFAULT now()
);

-- Outbox: o evento e gravado NA MESMA TRANSACAO da entrega. Um processo a parte
-- (o relay, dentro do servico producao) le daqui e entrega para a cobranca.
-- O evento que a cobranca recusa fica aqui, com data e motivo, e nao segura os outros (ADR 018).
CREATE TABLE outbox (
  id         bigserial PRIMARY KEY,
  tipo       text NOT NULL,
  tenant_id  text NOT NULL,
  payload    jsonb NOT NULL,
  criado_em  timestamptz NOT NULL DEFAULT now(),
  enviado_em timestamptz,
  recusado_em   timestamptz,
  motivo_recusa text,
  CHECK ((recusado_em IS NULL) = (motivo_recusa IS NULL))  -- recusa sempre tem motivo
);

-- Segunda camada de isolamento: mesmo que o codigo esqueca o WHERE tenant_id,
-- o banco so devolve linhas do tenant da transacao (app.tenant).
ALTER TABLE associado ENABLE ROW LEVEL SECURITY;
ALTER TABLE cota    ENABLE ROW LEVEL SECURITY;
ALTER TABLE entrega ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox  ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON associado
  USING (tenant_id = current_setting('app.tenant', true))
  WITH CHECK (tenant_id = current_setting('app.tenant', true));
CREATE POLICY isolamento ON cota
  USING (tenant_id = current_setting('app.tenant', true))
  WITH CHECK (tenant_id = current_setting('app.tenant', true));
CREATE POLICY isolamento ON entrega
  USING (tenant_id = current_setting('app.tenant', true))
  WITH CHECK (tenant_id = current_setting('app.tenant', true));
CREATE POLICY isolamento ON outbox
  USING (tenant_id = current_setting('app.tenant', true))
  WITH CHECK (tenant_id = current_setting('app.tenant', true));
-- O relay entrega os eventos de todas as cooperativas, em ordem: esta politica e so dele.
CREATE POLICY relay ON outbox TO app_relay USING (true);

GRANT SELECT, INSERT, UPDATE ON associado, cota, entrega TO app_producao;
GRANT SELECT, INSERT ON outbox TO app_producao;
GRANT SELECT, UPDATE (enviado_em, recusado_em, motivo_recusa) ON outbox TO app_relay;  -- le e marca como enviado ou recusado; nada mais
GRANT SELECT, DELETE ON associado, cota, entrega, outbox TO operador_exclusao;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO app_producao;

-- Dados de exemplo: duas cooperativas (os dois tenants).
INSERT INTO associado (tenant_id, codigo, nome) VALUES
  ('alvorada', 'A-017', 'Associado A-017'),
  ('alvorada', 'A-023', 'Associado A-023'),
  ('burica',   'B-101', 'Associado B-101'),
  ('burica',   'B-102', 'Associado B-102');

INSERT INTO cota (tenant_id, associado, safra, limite_kg, entregue_kg) VALUES
  ('alvorada', 'A-017', '2026', 10000, 1200),
  ('alvorada', 'A-023', '2026',  6000,    0),
  ('burica',   'B-101', '2026',  8000,  900),
  ('burica',   'B-102', '2026', 12000,    0);

INSERT INTO entrega (tenant_id, associado, safra, kg) VALUES
  ('alvorada', 'A-017', '2026', 1200),
  ('burica',   'B-101', '2026',  900);
