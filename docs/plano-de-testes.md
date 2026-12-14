# Plano de testes — CampoConta

**Entregável que exemplifica:** o plano de testes em três colunas do Encontro 12 e os itens 3.1 e 3.2 da Etapa 3.

> **Isto não é o seu PI.** É o exemplo público do CampoConta, material de aula. Use o **formato**: o que cada teste prova, de que tipo é e se já existe. Os testes do seu produto são seus.

**Escrito em 12/11/2026, atualizado em 24/11/2026** (Etapa 3: autorização, robustez, carga e segurança no pipeline), **em 06/12/2026** (regra da taxa e contrato do evento), **em 07/12/2026** (painel com segredo de operador, outbox com política por linha e exclusão por cooperativa), **em 12/12/2026** (entrega que vira taxa, evento assinado fora do contrato, papéis do banco e limites da exclusão), **em 13/12/2026** (limite de senha errada, cooperativa que não existe e evento recusado) **e em 14/12/2026** (segredos sem valor padrão). Vale para o tronco deste repositório.

## O retrato de hoje, sem enfeite

- **A pirâmide tem os três andares, e ainda é fina.** Unidade: 9 testes da cota, 11 da taxa e 9 do contrato do evento. Integração: 2 testes com uma defesa desligada de propósito, o da política por linha da outbox e o da exclusão por cooperativa. Ponta a ponta: a entrega que vira taxa, o isolamento e a fila do gateway.
- **Os testes de integração entram pelo gateway.** Desligam uma defesa pelas chaves de laboratório, em vez de subir um serviço sozinho. Dizem qual defesa segurou, não em que linha está o defeito.
- **Pela rubrica da Etapa 3:** o teste de isolamento e a suíte no pipeline estão no nível Satisfatório ("automatizado, cobre o cenário principal"; "unidade + integração a cada push"). O nível acima pede teste de contrato: o do evento `EntregaRegistrada` existe desde 06/12/2026.

## Os tipos de teste, em uma linha cada

| Tipo | O que testa | Precisa do sistema no ar? |
|---|---|---|
| **Unidade** | Uma regra sozinha, sem banco e sem rede | Não |
| **Integração** | Um serviço com algo real: o banco, outro serviço | Em parte |
| **Ponta a ponta** | O fluxo inteiro, pelo gateway, como quem usa o produto | Sim |
| **Contrato** | Só o acordo entre dois serviços: os campos que um envia e o outro usa | Não |

Fora da pirâmide ficam os testes que não conferem regra de negócio: **segurança**, **robustez** e **carga**.

## O plano

| Tipo | Teste | O que prova | Estado | Nasce por TDD? |
|---|---|---|---|---|
| Unidade | Cota no limite exato | Até o limite passa; 1 kg a mais é recusado, e a cota não muda | **Existe:** `producao/testes/cota.test.js` | Não: a regra já funciona |
| Unidade | Cota com peso inválido | Zero, negativo, fração e texto são recusados, e a cota não muda | **Existe:** o mesmo arquivo | Não |
| Unidade | Regra da taxa | R$ 0,05 por kg, sem mínimo (decisão do dono do produto, 03/12/2026): 1 kg paga 5 centavos, a conta é exata em centavos inteiros (defeito C12) e peso inválido não vira taxa | **Existe:** `cobranca/testes/taxa.test.js` (06/12). O teste de integração do evento repetido confere também o valor de 1 kg | **Sim:** `5f6bd59` (red) e `fc64b74` (green) |
| Integração | Política por linha do banco | Sem o filtro do código, a lista não traz linha de outra cooperativa. **Isolamento** | **Existe:** `testes/integracao.test.js` | Não |
| Integração | Política por linha da outbox (defeito C7, ADR 015) | A produção, com a cooperativa da vez, não vê o evento da outra, e sem cooperativa não vê nenhum; o relay, com papel próprio, lê todos, e a entrega vira taxa. **Isolamento** | **Existe:** `testes/outbox.test.js` (07/12) | **Sim:** `1c1d846` (red) e `49d2b81` (green) |
| Integração | Exclusão por cooperativa (`lgpd.md`) | Antes de 30 dias do encerramento (conferido em 29), com data inválida, com cooperativa sem dado ou sem o identificador confirmado, o comando de operador recusa e nada é apagado; com os dois, apaga cotas, entregas, eventos e taxas da cooperativa nos dois bancos, e as outras ficam intactas | **Existe:** `testes/exclusao.test.js` (07/12), com uma cooperativa só de teste | **Sim:** `4e25ca3` (red) e `2058839` (green); cooperativa sem dado, `2e432e6` (red) e `1530c00` (green) |
| Integração | Evento repetido | O mesmo evento, entregue duas vezes, gera uma taxa só. Sem a idempotência, o teste falha (conferido em 13/11/2026) | **Existe:** o mesmo arquivo | Não |
| Integração | Evento recusado (dívida D10, ADR 018) | Com um evento fora do contrato na frente, a entrega seguinte de cada cooperativa vira taxa; o recusado fica guardado, com data e motivo, e aparece no painel; um erro do banco da cobrança não separa evento nenhum. **Isolamento** | **Existe:** `testes/evento-recusado.test.js` (13/12) | **Sim:** `1a72a6b`, `6e9c37e` e `2f90c05` (red); `e903409`, `65d1882` e `02351a1` (green) |
| Ponta a ponta | Isolamento na leitura de entregas | A Buricá não vê a entrega da Alvorada, pela busca nem pela lista; e o inverso. **Isolamento** | **Existe:** `testes/isolamento.test.js` | Não |
| Ponta a ponta | Fila do gateway | O pedido acima do limite espera e é atendido; com a fila cheia, recebe 429 com `Retry-After`; a fila cheia de uma cooperativa não segura a outra | **Existe:** `testes/fila.test.js`. Enche só a faixa pesada | Não |
| Ponta a ponta | Entrega vira taxa | Com login, a entrega de 1 kg sobe a cota, vira uma taxa de R$ 0,05 em até 15 s e aparece no relatório; a outra cooperativa não a vê. **Isolamento** | **Existe:** `testes/entrega-vira-taxa.test.js` (12/12) | Não: o fluxo já funcionava |
| Contrato | Evento `EntregaRegistrada` | Tem os campos que a cobrança usa; um campo renomeado quebra o teste; sem um deles, a cobrança recusa o evento e diz qual falta | **Existe:** `cobranca/testes/contrato-evento.test.js` (06/12). Com `kg` renomeado para `peso` na produção, ficou vermelho (conferido à mão em 06/12/2026) | **Sim:** `0f89416` (red) e `d1c05c4` (green) |
| Segurança | Token ausente ou inválido | Toda rota do produto responde 401 | **Existe:** `testes/authz.test.js` (24/11) | Não: o gateway já recusava |
| Segurança | Login e JWT (ADR 014) | Senha errada ou no endereço é recusada; token alterado, vencido, sem assinatura ou com parte `null` recebe 401; duas cooperativas com login não se veem. **Isolamento** | **Existe:** `testes/login.test.js` (03/12) | **Sim:** commits `red: login` e `green: login` |
| Segurança | Cabeçalho de tenant forjado | Um `x-tenant-id` do cliente não troca o tenant em `/eu`, `/cotas` e `/relatorio`. **Isolamento** | **Existe:** o mesmo arquivo | Não |
| Segurança | Segredos e dependências | Nenhum segredo no histórico (TruffleHog), nenhuma vulnerabilidade alta (`npm audit`) | **Existe:** dois passos do pipeline, antes dos testes (24/11) | Não se aplica |
| Segurança | Segredos sem valor padrão (aviso da revisão de 09/12) | Sem qualquer um dos quatro segredos, ou com ele vazio, o Compose recusa e diz o que fazer; com o `exemplo.env`, cada serviço recebe o valor de bancada | **Existe:** `testes/segredos.test.js` (14/12). Só lê a configuração, sem subir nada | **Sim:** `52bfeb4` (red) e `b36e47f` (green) |
| Segurança | Chamada interna sem assinatura (defeitos C1 e C6) | Evento forjado ou alterado, e `x-tenant-id` sem assinatura, recebem 401 | **Existe:** `testes/interno.test.js` (29/11) | **Sim:** `3559d74` e `0e6b6ef` (red), `224088d` e `95971e8` (green) |
| Segurança | Evento assinado, mas fora do contrato (dívida D13) | A rota da cobrança confere o contrato depois da assinatura: evento de outro tipo, com associado vazio ou que nem é JSON recebe 422 e não vira taxa; falha do banco continua 500 | **Existe:** `testes/interno.test.js` (12/12; o código 422, em 13/12) | A recusa, não: já existia. O 422, **sim:** `3a1dbb1` e `2a75c19` (red); `44d5958` e `c8a4359` (green) |
| Segurança | Permissões dos papéis do banco (dívida D14; ADRs 002, 015 e 017) | O relay, a produção, a cobrança e a exclusão fazem só o que precisam, nenhum ignora a política por linha, e o evento processado de uma cooperativa não é alcançado em nome de outra (dívida D7) | **Existe:** `testes/papeis.test.js` (12/12) | Não: as permissões já estavam certas. **Sim** para o evento processado: `adc9257` (red) e `af2cf8d` (green) |
| Segurança | Painel e rotas `/lab` sem o segredo de operador (achado P1) | Sem o segredo, ou com o errado, o painel e as rotas `/lab` respondem 401, e a chave não muda; o painel manda o pedido de senha ao navegador | **Existe:** `testes/painel.test.js` e `testes/interno.test.js` (07/12) | **Sim:** `2f6e7c0` (red) e `a74c5e5` (green) |
| Segurança | Painel e tela: pedido de outro site, usuário do painel e cabeçalhos (dívidas D1, D2 e D4) | A troca pedida por outro site recebe 403, e a chave não muda; sem `Origin`, vale; o segredo com outro usuário recebe 401; a tela e o painel mandam a política de conteúdo | **Existe:** `testes/painel.test.js`, `testes/interno.test.js` e `testes/login.test.js` (12/12) | **Sim:** `e98819a`, `19ed392` e `b2c339f` (red); `35f26ae`, `a3cd502` e `386fb00` (green) |
| Segurança | Token de cooperativa que não existe (dívida D3) | Com assinatura, prazo e emissor certos, o token recebe 401 em toda rota que pede token | **Existe:** `testes/login.test.js` (13/12) | **Sim:** `6114e9a` (red) e `6b8e856` (green) |
| Segurança | Limite de senha errada (dívida D5) | Depois de 5 erros seguidos, nem a senha certa entra por 1 minuto, e a resposta diz quanto falta; tentar não aumenta a espera; o acerto zera a conta; um usuário não trava o outro; usuário fora do cadastro continua em 401 | **Existe:** o mesmo arquivo (13/12). Espera 1 minuto de verdade | **Sim:** `3735b26` e `14ceca3` (red); `9e6353b` e `7f8b5cf` (green) |
| Robustez | Endereço malformado (defeito C2, achado S1) | O gateway responde 400 e continua no ar | **Existe:** `testes/robustez.test.js` | **Sim:** `ac2762e` (red, pipeline vermelho) e `c72b2ad` (green) |
| Robustez | Nome herdado do JavaScript (achado S6, defeito C17) | `Bearer constructor` recebe 401 e o gateway continua no ar; a chave `constructor` recebe 400 no painel e nas rotas `/lab` | **Existe:** o mesmo arquivo e `testes/interno.test.js` (03/12) | **Sim:** `c62ebcf` (red, pipeline vermelho) e `97c0743` (green) |
| Robustez | Corpo cortado no meio, por dentro da rede (achado S7) | Produção e cobrança continuam no ar | **Existe:** `testes/interno.test.js` (03/12) | **Sim:** `fb40a26` (red, pipeline vermelho) e `5c0dc3e` (green) |
| Carga | k6 em `/cotas` e em `/relatorio-pesado` | O p95 e a taxa de erro contra o limiar | À mão: capacidade em 12/11 (`evidencias/capacidade-2026-11-12.md`), metas do SLO em 24/11 (`carga-enc14.md`) | Não se aplica |

Os defeitos C1, C2, C6 e C17 estão em `adr/010-defeitos-conhecidos-nao-corrigidos-agora.md`.

## Onde entra o isolamento

Em dois lugares, de propósito. O teste de ponta a ponta confere o que quem usa o produto enxerga. O de integração confere sozinha a segunda camada, a política por linha do banco (ADR 002).

Os dois são necessários. Em 12/11/2026, com o filtro do código removido, o teste de ponta a ponta continuou verde: o banco segurou, e o teste não tinha como dizer que uma camada tinha caído. O de integração, de 13/11, confere o banco sozinho. O código sozinho ainda não tem teste: falta uma chave que desligue a política do banco. O registro está em `evidencias/pipeline-vermelho-2026-11-12.md`.

## O que é TDD aqui, e o que não é

TDD é escrever o teste antes do código, vê-lo falhar e só então fazê-lo passar. Só serve para o que ainda não existe ou está quebrado.

- **É TDD:** a regra da taxa e o contrato do evento, cujo teste nasceu antes do código (06/12/2026); e os defeitos C1, C2, C6 e C17 e os achados S6 e S7, em que o teste nasceu vermelho. Veja os commits `red:` e `green:` no histórico.
- **Não é TDD:** os testes da cota, do isolamento, do evento repetido, da entrega que vira taxa e dos papéis do banco. Nascem passando, porque o código já funciona, e servem para travar o comportamento.

Teste que nunca falhou não provou que consegue falhar. O de isolamento provou à parte, numa branch que quebra o isolamento. Os de 12/12/2026 provaram numa cópia descartável: as defesas saíram uma por vez (o prazo, a data, o contrato, a regra da taxa, o relay e uma amostra das permissões), e o teste de cada uma ficou vermelho.

## O plano e o pipeline

O plano diz **o quê**: que testes existem e o que cada um prova. O pipeline diz **quando**: a cada push (ADR 011).

A ordem segue o custo: segredos no histórico, dependências auditadas, unidade, e só então o produto sobe para a integração e a ponta a ponta. Se a unidade falha, não vale subir o resto.

## O que este plano não cobre

- **Teste manual.** Os seis experimentos (`aula/enc11/experimentos.md`) conferem o que ainda não tem teste.
- **O log do login e os números na configuração.** A linha do login recusado e a troca de `LOGIN_ERROS_MAXIMO` e `LOGIN_ESPERA_S` não se veem pela porta do gateway. São conferidas à mão, com `docker compose logs gateway` e com a variável trocada antes do `up`.
- **O evento com assinatura recusada (401) e a cobrança fora do ar.** Nos dois casos, o relay espera e não separa nada. O teste automático provoca a mesma espera com um erro do banco da cobrança; os dois casos são conferidos à mão, trocando o segredo e parando o serviço (experimento 4). As linhas do log também.
- **Quanto do código os testes exercitam.** A cobertura não é medida.
- **O produto redesenhado.** Este plano é do sistema que roda hoje.
