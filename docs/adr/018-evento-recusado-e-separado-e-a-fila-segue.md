# ADR 018 — O evento que a Cobrança recusa é separado, com data e motivo, e a fila segue

**Status:** aceito em 13/12/2026 · implementado no mesmo dia · escrito no dia da decisão

## Contexto

O relay entrega os eventos em ordem e só passa ao seguinte depois da confirmação (ADR 004). Até 13/12/2026, a Cobrança respondia 500 a um evento fora do contrato, o mesmo código de uma queda. O relay não tinha como separar um caso do outro: tentava o mesmo evento para sempre, e as taxas paravam para **todas** as cooperativas. É a dívida D10. O caso era latente, porque só a Produção grava evento, mas um erro de programação nela bastaria.

Nem toda falha na entrega é culpa do evento:

| O que aconteceu | Resposta | Tentar de novo resolve? |
|---|---|---|
| Evento fora do contrato | 422 | Não: o evento é o mesmo |
| Assinatura recusada | 401 | Sim, depois de corrigir o segredo. O erro é de configuração |
| Erro do banco da Cobrança | 500 | Sim, quando o banco voltar |
| Cobrança fora do ar ou lenta | nenhuma | Sim, quando ela voltar |
| Qualquer outra resposta | a que vier | Não se sabe: o relay espera |

## Decisão

A Cobrança responde **422** ao evento assinado que está fora do contrato, e o relay **separa** esse evento na própria `outbox`: anota a data (`recusado_em`) e o motivo (`motivo_recusa`) e segue com o próximo. Em qualquer outra falha, o relay espera e tenta de novo, como antes.

- O evento separado continua guardado, com o conteúdo intacto. O papel `app_relay` ganhou a permissão de gravar só essas duas colunas.
- O painel mostra a recusa em `/fila`, com a quantidade e o motivo: `{"pendentes":0,"recusados":1,"motivos":{"evento fora do contrato: payload.kg":1}}`. Sem recusa, a resposta é a de antes, `{"pendentes":0}`. O evento recusado não conta como pendente.
- O log da Produção ganha uma linha por recusa, com o número do evento, a cooperativa e o motivo.
- O motivo diz qual campo está errado, nunca o valor dele.

Aparecer no painel e no log, e não ter reenvio por enquanto, são decisões do dono do produto (13/12/2026).

**Como conferir,** com o sistema no ar: `node --test testes/evento-recusado.test.js`. O teste grava um evento sem o peso, da Alvorada, e confere que a entrega seguinte de cada cooperativa vira taxa.

## Alternativas descartadas

- **Desistir depois de N tentativas.** Não pede código novo na resposta. Mas uma queda longa da Cobrança gastaria as N tentativas, e eventos bons seriam separados: receita perdida. Descartada.
- **Tabela própria para os recusados** (a fila morta dos brokers). Separa bem os dois assuntos. Mas pede mais uma tabela com política por linha, e mover o evento pede ao relay a permissão de apagar, que ele não tem (ADR 015). Descartada: duas colunas bastam.
- **Apagar o evento recusado.** A fila anda, e a entrega fica sem taxa, sem deixar rastro. Descartada.
- **Conferir o contrato só na Produção, antes de gravar.** Evitaria o evento errado na origem. Mas quem define o que aceita é a Cobrança, e a conferência dela continua necessária. Descartada como substituta.

## Consequências

- **Melhora:** um evento ruim de uma cooperativa não para mais a taxa das outras.
- **Melhora:** a recusa fica visível, com motivo. Antes, o sintoma era a taxa que não aparecia.
- **Piora:** a entrega do evento recusado fica **sem taxa** até alguém agir, e não há reenvio: é a dívida D18 de `../dividas.md`. A história 11 da especificação ("nenhuma entrega fique sem taxa") passa a depender de alguém olhar o `/fila`.
- **Piora:** a ordem dos eventos deixa de ser garantida quando há recusa: os seguintes passam na frente do separado. Hoje, cada evento gera uma taxa independente, e a ordem não importa.
- **Piora:** um evento dentro do contrato que o banco da Cobrança não consiga gravar ainda para a fila, porque a resposta é 500: é a dívida D19.
- **Piora:** o banco da Produção mudou. Quem atualiza roda `docker compose down -v`.
