# Dívidas declaradas — CampoConta

O que as revisões de 09/12/2026 acharam e o dono do produto decidiu **não corrigir antes da Etapa 4**. Cada linha diz o que é, o que se vê de fora, por que ficou e quando volta. Dívida declarada é decisão com data, não esquecimento: é o mesmo raciocínio do ADR 010, agora numa tabela que muda de estado.

Estas revisões leram o sistema depois do painel com segredo (ADR 016), da outbox com política por linha (ADR 015) e da exclusão por cooperativa (ADR 017):
- a revisão cega da especificação;
- um parecer de arquitetura;
- uma verificação de segurança com TruffleHog, Semgrep e `npm audit`, que achou 0 segredos e 0 vulnerabilidades.

O que é de segurança também está resumido em `seguranca-enc15.md`.

**Por que nada disto foi corrigido agora:** a turma entrega a Etapa 4 em 14/12/2026 e roda este repositório. Toda correção abaixo muda um comportamento que algum roteiro ou teste usa. A regra para esta semana é não mudar o que a turma roda. As correções voltam depois de 17/12/2026, uma por PR, com teste.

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
| D6 | O comando para uma cooperativa que não existe responde "Apagado" com zeros | Um erro de digitação no identificador parece sucesso | A contagem zerada está na saída, e nada de outra cooperativa é tocado | Depois de 17/12: recusar cooperativa desconhecida |
| D7 | O papel `operador_exclusao`, usado à mão, pode apagar eventos processados de todas as cooperativas | Pelo comando, não: ele apaga só os eventos da cooperativa pedida | A tabela `evento_processado` não tem cooperativa na linha. Na bancada, esse papel tem a mesma senha do superusuário | Quando a tabela ganhar a cooperativa da linha |
| D8 | Um evento da cooperativa que ainda está na fila quando o comando roda pode virar taxa entre o commit da cobrança e o da produção | Sobra uma taxa da cooperativa apagada. Rodar o comando de novo apaga a taxa, mas deixa um registro órfão em `evento_processado` | Só acontece com evento pendente da cooperativa naquela janela: uma entrega registrada depois do fim do contrato, ou o relay voltando de uma parada justo nesse momento | Se a exclusão virar rotina automática |
| D9 | A pergunta do comando diz "nome da cooperativa", e o que confere é o identificador (`burica`, sem acento) | Quem digitar `Buricá`, como aparece na tela, é recusado e nada é apagado | O identificador cumpre a decisão (ADR 017). Trocar a palavra muda a mensagem de recusa, que o teste da exclusão confere | Depois de 17/12: trocar a palavra na pergunta e no teste |

## Eventos e operação

| # | O que é | Visto de fora | Por que ficou | Quando volta |
|---|---|---|---|---|
| D10 | Um evento fora do contrato, se um dia entrar na outbox, para a entrega de todos os eventos que vêm depois dele, de todas as cooperativas | As taxas deixam de aparecer para todas | Latente: hoje só a produção grava evento, e o teste de contrato confere os campos | Depois de 17/12: separar o evento recusado e seguir com os outros |
| D11 | Quem atualiza o repositório sem `docker compose down -v` fica com o banco antigo, sem o papel do relay (ADR 015) | As taxas não aparecem, e o log da produção diz `cobranca indisponivel (password authentication failed for user "app_relay")` | O SQL do banco só roda quando o banco é criado. O sintoma e a saída estão no `README.md`, em "Se der errado" | Não volta: é como o Compose funciona |
| D21 | Cada login recusado grava uma linha, e o log do gateway não tem tamanho máximo | Quem não tem token faz o log crescer, pedindo login sem parar | Na bancada, a porta só escuta na própria máquina. Achado da revisão de 13/12/2026 | Num deploy: limite de tamanho do log, com descarte do mais antigo |

## Testes que faltam

| # | O que é | Por que ficou | Quando volta |
|---|---|---|---|
| D12 | A recusa com data inválida e o limite exato de 30 dias da exclusão não têm teste; o teste usa 10 e 40 dias | O comportamento foi conferido no aceite; falta o teste que o prenda | **Fechada** em 12/12/2026: `testes/exclusao.test.js` confere 29 e 30 dias, data que não existe e data em outro formato |
| D13 | Nenhum teste manda à cobrança um evento fora do contrato, assinado. Se a cobrança deixasse de conferir o contrato, nada ficaria vermelho | O teste de contrato confere a regra, não o uso dela pela rota | **Fechada** em 12/12/2026: `testes/interno.test.js` manda dois eventos assinados fora do contrato, e nenhum vira taxa |
| D14 | As permissões dos papéis do banco (relay, produção, exclusão) não têm teste próprio | A suíte prova o efeito pela porta do gateway e pelo comando | **Fechada** em 12/12/2026: `testes/papeis.test.js` confere o que cada papel pode e o que não pode |
| D20 | Quatro promessas do login não têm teste automático: o que vai ao log, e o que nunca vai; a troca dos dois números pela configuração; o corpo sem tamanho declarado; e cinco senhas erradas *durante* a espera não a renovarem | As quatro estão cumpridas no código. O log e a configuração foram conferidos à mão em 13/12/2026, porque não se veem pela porta do gateway. Achado da revisão desse dia | Quando o login mudar de novo |

## Registro

| # | O que é | Por que ficou | Quando volta |
|---|---|---|---|
| D15 | O gateway repassa o segredo de operador às rotas `/lab` no cabeçalho. O ADR 013 descartou segredo no cabeçalho entre serviços | É o pedido de uma pessoa repassado, não uma chamada entre serviços. O ADR 016 registra isso desde 10/12/2026 | Fechada no registro; a troca por assinatura fica para quando o painel sair da bancada |

**Histórico:** 10/12/2026: criado, com as decisões do dono do produto sobre as revisões de 09/12/2026. No mesmo dia, o prazo da Etapa 4 passou de 13/12 para 14/12/2026. 12/12/2026: D12, D13 e D14 fechadas, só com testes; D1, D2 e D4 fechadas, com correção no gateway e em `comum/util.js`. 13/12/2026: D3 e D5 fechadas, com correção no gateway. Entraram a D20 e a D21, da revisão desse dia; os números D16 a D19 são de outras mudanças.
