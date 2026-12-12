# ADR 002 — Tenancy: pool por padrão, com isolamento em duas camadas; schema ou banco próprio como plano à parte

**Status:** aceito · pool decidido no código em 10/10/2026; plano à parte para clientes maiores decidido em 15/10/2026, ao registrar este ADR

## Contexto

O produto atende cooperativas agrícolas, a maioria de porte parecido, com poucos milhares de entregas por safra cada. Hoje são 2 tenants; o plano é chegar a dezenas. Algumas cooperativas grandes podem exigir, por contrato, que os dados delas fiquem separados das demais. Dado comercial e dado de associado de uma cooperativa não podem aparecer para outra (ver `../lgpd.md`). A equipe que mantém o produto é pequena e não tem tempo para operar um banco por cliente.

**O que cada termo quer dizer aqui.** No pool, todas as cooperativas dividem as mesmas tabelas, e toda tabela com dado de tenant tem a coluna `tenant_id`. A política por linha (RLS) só devolve as linhas do tenant declarado no início de cada transação. No plano à parte (modelo híbrido), o cliente paga o custo de operar; hoje nenhum cliente está nele.

## Decisão

Pool por padrão, com isolamento em duas camadas (filtro por tenant no código **e** política de segurança por linha no banco); schema ou banco próprio fica como plano pago à parte, ainda não implementado.

## Alternativas descartadas

| Modelo | Por que perdeu aqui |
|---|---|
| **Silo para todos** (um banco por tenant) | Isolamento mais forte, mas cada cooperativa nova é um banco a criar, migrar e fazer cópia de segurança. Com dezenas de tenants pequenos, o custo de operar passa do valor do contrato. **Fica como opção paga para os grandes** |
| **Schema por tenant para todos** | Meio-termo, mas cada mudança de tabela vira N migrações e a consulta precisa trocar de schema a cada pedido. Não compensa para tenants deste tamanho. **Também cabe no plano à parte** |
| **Pool só com o filtro no código** | Basta um `WHERE` esquecido para vazar. É o que o experimento 2 mostra |

## Consequências

- **Melhora:** um banco por serviço atende todos os tenants; cooperativa nova não exige infraestrutura nova. Para vazar é preciso errar duas vezes: o experimento 2 desliga o filtro e o banco segura, e só vaza quando as duas camadas caem.
- **Melhora:** o serviço conecta com um papel (`app_producao`, `app_cobranca`) que não é dono das tabelas, então a política vale para ele.
- **Piora:** tenants dividem as mesmas conexões, e um tenant pesado atrasa os outros (vizinho barulhento). Tratado no ADR 008.
- **Piora:** a tabela `outbox` guarda dado de tenant e não tem política por linha (defeito C7, ADR 010).
- **Melhora:** o plano à parte transforma isolamento em produto: quem precisa de mais paga pelo custo de operar, e o preço do pool continua baixo para os demais (liga com o encontro de precificação).
- **Piora:** o modelo híbrido exige que o serviço descubra **onde** os dados de cada tenant moram antes de consultar (uma tabela "tenant → conexão"). Hoje o código conecta sempre no mesmo banco. Quando o primeiro cliente contratar o plano à parte, isso vira trabalho e um ADR próprio.
- **Piora:** com dois modelos convivendo, toda mudança de tabela precisa ser aplicada no pool e em cada schema ou banco dedicado.

## Gatilho de revisão

**Se passar de 120 cooperativas por 3 meses, reabrir a decisão do banco.** Com 120, o banco do pool sai da configuração A e vai para a B (custo fixo de R$ 907 a mais por mês, com o banco em HA, `../custo-por-tenant.md`), e o vizinho barulhento passa a dividir as mesmas conexões com três vezes mais clientes. Como conferir: contar os tenants ativos no fim de cada mês. Hoje eles estão na lista `TOKENS` de `gateway/server.js`, e são 2. A ação é escrever um ADR novo, que compare o pool na configuração B com o schema por tenant para os maiores. O ADR novo pode manter esta decisão.

**Histórico:** 12/12/2026: a `evento_processado` ganhou `tenant_id` e política por linha; até essa data, guardava só o identificador do evento. 07/12/2026: o C7 foi corrigido (ADR 015); a `outbox` tem a política por linha, e a linha "Piora" sobre ela vale até essa data. 26/11/2026: o degrau passou a R$ 907, com o banco em HA. 25/11/2026: o degrau do banco passou de R$ 398 para R$ 457, com o câmbio de 25/11. 24/11/2026: entrou o gatilho de revisão (Etapa 3). 12/11/2026: a Decisão passou a caber em uma frase, e o detalhe desceu para o Contexto; saiu a afirmação de que toda linha tem `tenant_id` (a `evento_processado` não tem); a referência ao encontro de precificação perdeu o número.
