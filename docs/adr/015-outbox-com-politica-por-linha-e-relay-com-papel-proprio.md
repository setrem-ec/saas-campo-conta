# ADR 015 — A outbox tem política por linha, e o relay tem papel próprio no banco

**Status:** aceito em 07/12/2026 · implementado no mesmo dia · escrito no dia da decisão

## Contexto

Cada evento `EntregaRegistrada` da tabela `outbox` guarda o código do associado, a safra e o peso entregue (`../lgpd.md`). A `cota` e a `entrega` têm política por linha desde o começo (ADR 002). A `outbox` não tinha: qualquer consulta do serviço de produção lia os eventos de todas as cooperativas. É o defeito C7 do ADR 010, lacuna do `../lgpd.md` desde a Etapa 1.

A política, sozinha, parava a cobrança. O relay lê os eventos pendentes de todas as cooperativas, em ordem, sem dizer ao banco qual é a cooperativa da vez. Com a política da `cota` aplicada à `outbox`, ele leria zero eventos, e nenhuma entrega viraria taxa.

## Decisão

A `outbox` ganha a mesma política por linha da `cota` e da `entrega`, e o relay conecta ao banco com um papel próprio, `app_relay`, o único que lê a `outbox` inteira.

| Papel | O que faz na `outbox` | O que vê |
|---|---|---|
| `app_producao` (as requisições) | grava o evento, na transação da entrega | só a cooperativa da vez (`app.tenant`) |
| `app_relay` (o relay) | lê os pendentes e marca `enviado_em`; desde 13/12/2026, também a recusa (`recusado_em` e `motivo_recusa`, ADR 018) | todas as cooperativas |

O `app_relay` não lê nem grava `cota` e `entrega`, e na `outbox` só pode mudar a coluna `enviado_em` e, desde 13/12/2026, as duas da recusa; o conteúdo do evento, nunca. O `app_producao` perdeu o `UPDATE` na `outbox`, que só o relay usava. A rota interna `/interno/fila`, que conta os eventos pendentes e os recusados para o painel, também usa a conexão do relay.

**Como conferir,** com o sistema no ar: `node --test testes/outbox.test.js`. O teste registra uma entrega da Alvorada e consulta a `outbox` com cada papel.

## Alternativas descartadas

- **O relay com o papel da produção, abrindo uma transação por cooperativa.** Não pede papel novo. Mas o relay teria de saber quais cooperativas existem, e a ordem dos eventos deixaria de ser uma só. Descartada.
- **Papel com `BYPASSRLS`.** Uma linha de SQL. Mas ignora a política em todas as tabelas do banco, não só na `outbox`. Descartada: o papel próprio, com uma política só para ele, dá ao relay só o que ele usa.
- **Apagar o código e o peso do evento depois do envio.** Reduz o que fica guardado. Não cria a política que a lacuna pedia, e a linha continua legível até o envio. Fica como melhoria possível, sem decisão.

## Consequências

- **Melhora:** um `SELECT` esquecido sem `WHERE` na `outbox`, no código da produção, devolve só a cooperativa da vez, como na `cota` e na `entrega`.
- **Melhora:** o relay tem só a permissão que usa. Um defeito nele não grava `cota` nem `entrega`.
- **Piora:** um papel a mais no banco, com senha de bancada (`lab`), e um pool de conexão com outro usuário. Quem ler `producao/server.js` precisa saber que o relay não é o `app_producao`.
- **Piora:** o relay continua lendo o evento de todas as cooperativas. Um defeito que fizesse o relay mandar evento para fora leva dado de todas.
- **Piora:** a política não vale para o `postgres`, o superusuário da bancada. Ele continua vendo tudo, como nos experimentos da aula.

**Histórico:** 13/12/2026: o papel do relay ganhou a permissão de marcar o evento recusado (ADR 018).
