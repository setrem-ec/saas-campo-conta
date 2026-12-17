# Dívidas declaradas — CampoConta

O que as revisões de 09/12/2026 acharam e o dono do produto decidiu **não corrigir antes da Etapa 4**, mais o que as revisões das correções acharam depois. Cada linha diz o que é, o que se vê de fora, por que ficou e quando volta. Dívida declarada é decisão com data, não esquecimento: é o mesmo raciocínio do ADR 010, agora numa tabela que muda de estado.

Estas revisões leram o sistema depois do painel com segredo (ADR 016), da outbox com política por linha (ADR 015) e da exclusão por cooperativa (ADR 017):
- a revisão cega da especificação;
- um parecer de arquitetura;
- uma verificação de segurança com TruffleHog, Semgrep e `npm audit`, que achou 0 segredos e 0 vulnerabilidades.

O que é de segurança também está resumido em `seguranca-enc15.md`.

**O plano de 09/12/2026, substituído em 14/12/2026 pela situação abaixo:** a turma entrega a Etapa 4 em 14/12/2026 e roda este repositório. Toda correção abaixo muda um comportamento que algum roteiro ou teste usa. A regra daquela semana era não mudar o que a turma roda, e as correções voltariam depois de 17/12/2026, uma por PR, com teste.

**Situação em 14/12/2026:** as correções ficaram prontas antes do prazo, em branches, e entraram na `main` em 14/12/2026, por decisão do dono do produto. As datas de fechamento abaixo são as do código, não as da `main`. São seis PRs, e não um por dívida, porque várias mexem nos mesmos arquivos.

| Situação | Dívidas |
|---|---|
| Fechadas | D1 a D7, D9, D10, D12 a D15 |
| Abertas | D8, D11, D16 a D26 |

Das abertas, dez (D16 a D25) são novas: saíram das revisões das próprias correções, em 12 e 13/12/2026, ou de uma decisão do dono do produto (D18).

## Segurança

Todas as dívidas desta seção valem para a bancada, onde as portas só escutam em `127.0.0.1`. Fora dela, o sistema não deve ser publicado como está (veja o aviso sobre os segredos em `seguranca-enc15.md`, seção 2).

| # | O que é | Visto de fora | Por que ficou | Quando volta |
|---|---|---|---|---|
| D1 | O painel aceita troca de chave pedida por uma página de outro site | Com o navegador já autenticado no painel, uma página de outro endereço consegue desligar uma defesa do laboratório | O painel só escuta na própria máquina e só muda chave de laboratório; o isolamento entre cooperativas continua no banco (ADR 002) | **Fechada** em 12/12/2026: o painel responde 403 à troca que traz a origem de outro endereço. Sem origem, como no `curl`, a troca vale (`testes/painel.test.js`) |
| D2 | A tela e o painel não mandam cabeçalhos de segurança (política de conteúdo, proibição de quadro) | A tela pode ser aberta dentro de um quadro de outro site | Bancada local, sem dado de terceiro na tela | **Fechada** em 12/12/2026: a tela só carrega arquivo do próprio endereço, e nem ela nem o painel abrem num quadro (`testes/login.test.js` e `testes/painel.test.js`) |
| D3 | Um token válido pode trazer uma cooperativa que não existe | A resposta é uma lista vazia, não uma recusa | Só acontece com o segredo do JWT na mão (seção 2 de `seguranca-enc15.md`) | **Fechada** em 13/12/2026: token de cooperativa que o gateway não conhece recebe 401 em toda rota (`testes/login.test.js`) |
| D4 | O painel aceita o segredo sem o usuário `operador` | O segredo sozinho entra | O segredo é o que protege; o nome do usuário é convenção do ADR 016 | **Fechada** em 12/12/2026: o painel e as rotas `/lab` conferem usuário e segredo juntos (`testes/painel.test.js` e `testes/interno.test.js`) |
| D5 | O login não limita tentativas nem registra a tentativa que falha | Senhas erradas seguidas recebem 401, sem espera, e o log não mostra a tentativa | O limite era parte do achado P3, planejado para depois da disciplina | **Fechada** em 13/12/2026: depois de 5 senhas erradas seguidas, o usuário espera 1 minuto e recebe 429 (`testes/login.test.js`), e cada login recusado gera uma linha no log, sem o texto digitado. O log não tem teste automático: é conferido à mão (`plano-de-testes.md`, "O que este plano não cobre"). O que a espera não resolve está no ADR 014 |

## Exclusão por cooperativa (ADR 017)

| # | O que é | Visto de fora | Por que ficou | Quando volta |
|---|---|---|---|---|
| D6 | O comando para uma cooperativa que não existe responde "Apagado" com zeros | Um erro de digitação no identificador parece sucesso | A contagem zerada está na saída, e nada de outra cooperativa é tocado | **Fechada** em 12/12/2026: o comando recusa antes de pedir a confirmação quando não há dado da cooperativa em nenhum dos dois bancos (`testes/exclusao.test.js`) |
| D7 | O papel `operador_exclusao`, usado à mão, pode apagar eventos processados de todas as cooperativas | Pelo comando, não: ele apaga só os eventos da cooperativa pedida | A tabela `evento_processado` não tinha a cooperativa na linha. Na bancada, esse papel tem a mesma senha do superusuário | **Fechada** em 12/12/2026: a tabela tem a cooperativa na linha e política por linha (`testes/papeis.test.js`). O banco da cobrança mudou: quem atualiza roda `docker compose down -v` |
| D8 | Um evento da cooperativa que ainda está na fila quando o comando roda pode virar taxa entre o commit da cobrança e o da produção | Sobra uma taxa da cooperativa apagada. Rodar o comando de novo apaga a taxa e, desde 12/12/2026, também o registro em `evento_processado` | Só acontece com evento pendente da cooperativa naquela janela: uma entrega registrada depois do fim do contrato, ou o relay voltando de uma parada justo nesse momento | Se a exclusão virar rotina automática |
| D9 | A pergunta do comando diz "nome da cooperativa", e o que confere é o identificador (`burica`, sem acento) | Quem digitar `Buricá`, como aparece na tela, é recusado e nada é apagado | O identificador cumpre a decisão (ADR 017). Trocar a palavra muda a mensagem de recusa, que o teste da exclusão confere | **Fechada** em 12/12/2026: a pergunta e a recusa dizem "identificador" |
| D16 | Se o comando falhar depois de apagar na cobrança e antes de apagar na produção, a saída mostra só a mensagem do banco | O operador não fica sabendo que a exclusão parou pela metade | Rodar de novo termina o trabalho (ADR 017), e o teste prova que o comando aceita a sobra. Achado da revisão de 12/12/2026 | Quando o comando mudar de novo: dizer o que já foi apagado e mandar rodar outra vez |
| D17 | A cobrança reconhece o evento repetido só pelo número, sem olhar a cooperativa | Nada, hoje: dois eventos de cooperativas diferentes com o mesmo número teriam o segundo ignorado | O número vem de uma sequência só, no banco da produção, e não se repete. Achado da revisão de 12/12/2026 | Se a produção deixar de ter uma sequência única |

## Eventos e operação

| # | O que é | Visto de fora | Por que ficou | Quando volta |
|---|---|---|---|---|
| D10 | Um evento fora do contrato, se um dia entrar na outbox, para a entrega de todos os eventos que vêm depois dele, de todas as cooperativas | As taxas deixam de aparecer para todas | Latente: hoje só a produção grava evento, e o teste de contrato confere os campos | **Fechada** em 13/12/2026: o evento recusado é separado, com data e motivo, e os outros seguem (ADR 018, `testes/evento-recusado.test.js`). O banco da produção mudou: quem atualiza roda `docker compose down -v` |
| D11 | Quem atualiza o repositório sem `docker compose down -v` fica com o banco antigo, sem o papel do relay (ADR 015) | As taxas não aparecem, e o log da produção diz `cobranca indisponivel (password authentication failed for user "app_relay")` | O SQL do banco só roda quando o banco é criado. O sintoma e a saída estão no `README.md`, em "Se der errado" | Não volta: é como o Compose funciona |
| D18 | O evento recusado não tem reenvio | A entrega dele fica sem taxa. O `/fila` do painel mostra quantos são e por quê, e mais nada | Decisão do dono do produto (13/12/2026): por enquanto, basta ficar guardado e visível. Hoje a produção não grava evento fora do contrato | Se um evento recusado aparecer de verdade, ou quando houver quem opere o sistema |
| D19 | Um evento dentro do contrato que o banco da cobrança não consegue gravar ainda para a fila de todas as cooperativas | As taxas deixam de aparecer para todas, e o log da produção repete `cobranca respondeu 500`, com o motivo | A cobrança não sabe dizer se a falha do banco é do evento ou do banco, e separar na dúvida perderia taxa numa queda. Exemplo: um peso a partir de 2 bilhões de kg, cuja taxa não cabe na coluna do valor. Pela porta do produto, só com uma cota desse tamanho; a maior dos dados de exemplo é de 12.000 kg | Se aparecer um caso real: pôr o limite no contrato do evento |
| D21 | Cada login recusado grava uma linha, e o log do gateway não tem tamanho máximo | Quem não tem token faz o log crescer, pedindo login sem parar | Na bancada, a porta só escuta na própria máquina. Achado da revisão de 13/12/2026 | Num deploy: limite de tamanho do log, com descarte do mais antigo |
| D23 | Com a assinatura recusada, a linha do log da produção começa com `cobranca indisponivel`, como numa queda | O motivo certo vem entre parênteses (`cobranca respondeu 401: assinatura ausente ou invalida`), mas o começo da linha sugere outra causa | O `README.md` usa esse começo de linha para reconhecer o banco antigo. Achado da revisão de 13/12/2026 | Quando o log do relay mudar de novo |
| D24 | Com o banco da produção fora do ar, o `/fila` do painel responde 200, com uma mensagem de erro no lugar da contagem | Um programa que lê só o código da resposta acha que está tudo bem | Já era assim antes do ADR 018. Achado da revisão de 13/12/2026 | Quando o painel mudar de novo: responder 503 |
| D25 | Quando o banco da cobrança não aceita um valor, o log da produção repete a mensagem do banco, que pode trazer o valor (por exemplo, o peso) | O valor aparece no log, sem o associado e sem a cooperativa | Desde 13/12/2026, o motivo da falha vai ao log, para o caso da assinatura recusada. É da mesma família da lacuna da mensagem de banco em `lgpd.md`. Achado da revisão desse dia | Junto com essa lacuna |
| D26 | O login confere a senha com `scrypt` no conjunto de threads do Node (4 por padrão), o mesmo que resolve nomes de rede. Centenas de logins por segundo, com nomes que não existem, podem atrasar as outras rotas | Sem token, qualquer um chama o login; antes do ADR 019 a comparação não custava nada. A bancada só escuta na própria máquina | Achado da revisão do PR 9, em 17/12/2026 | Num deploy: limite de logins simultâneos por origem, ou `UV_THREADPOOL_SIZE` maior |

## Testes que faltam

| # | O que é | Por que ficou | Quando volta |
|---|---|---|---|
| D12 | A recusa com data inválida e o limite exato de 30 dias da exclusão não têm teste; o teste usa 10 e 40 dias | O comportamento foi conferido no aceite; falta o teste que o prenda | **Fechada** em 12/12/2026: `testes/exclusao.test.js` confere 29 e 30 dias, data que não existe e data em outro formato |
| D13 | Nenhum teste manda à cobrança um evento fora do contrato, assinado. Se a cobrança deixasse de conferir o contrato, nada ficaria vermelho | O teste de contrato confere a regra, não o uso dela pela rota | **Fechada** em 12/12/2026: `testes/interno.test.js` manda dois eventos assinados fora do contrato, e nenhum vira taxa |
| D14 | As permissões dos papéis do banco (relay, produção, exclusão) não têm teste próprio | A suíte prova o efeito pela porta do gateway e pelo comando | **Fechada** em 12/12/2026: `testes/papeis.test.js` confere o que cada papel pode e o que não pode |
| D20 | Quatro promessas do login não têm teste automático: o que vai ao log, e o que nunca vai; a troca dos dois números pela configuração; o corpo sem tamanho declarado; e cinco senhas erradas *durante* a espera não a renovarem | As quatro estão cumpridas no código. O log e a configuração foram conferidos à mão em 13/12/2026, porque não se veem pela porta do gateway. Achado da revisão desse dia | Quando o login mudar de novo |
| D22 | Nenhum teste automático separa a queda da cobrança e a assinatura recusada (401) do evento com defeito. Se o relay passasse a separar eventos bons nesses dois casos, a suíte continuaria verde | O teste provoca a mesma espera com um erro do banco da cobrança. Os dois casos foram conferidos à mão em 13/12/2026: exigem parar o serviço ou trocar o segredo no meio da suíte. Achado da revisão desse dia | Quando o relay mudar de novo |

## Registro

| # | O que é | Por que ficou | Quando volta |
|---|---|---|---|
| D15 | O gateway repassa o segredo de operador às rotas `/lab` no cabeçalho. O ADR 013 descartou segredo no cabeçalho entre serviços | É o pedido de uma pessoa repassado, não uma chamada entre serviços. O ADR 016 registra isso desde 10/12/2026 | Fechada no registro; a troca por assinatura fica para quando o painel sair da bancada |

**Histórico:** 10/12/2026: criado, com as decisões do dono do produto sobre as revisões de 09/12/2026. No mesmo dia, o prazo da Etapa 4 passou de 13/12 para 14/12/2026. 12/12/2026: D12, D13 e D14 fechadas, só com testes; D1, D2 e D4 fechadas, com correção no gateway e em `comum/util.js`; D6, D7 e D9 fechadas, com mudança no banco da cobrança, e a D8 ficou menor. Entraram a D16 e a D17, da revisão desse dia. 13/12/2026: D3 e D5 fechadas, com correção no gateway; D10 fechada, com mudança no banco da produção. Entraram a D18, por decisão do dono do produto, a D19 e, das revisões desse dia, a D20 a D25. 14/12/2026: as mudanças de 12 e 13/12 foram juntadas e testadas em conjunto; nasceu a tabela de situação.
