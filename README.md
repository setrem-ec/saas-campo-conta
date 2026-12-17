# CampoConta de referência — um SaaS multi-tenant em três serviços

**Arquitetura de Software SAAS (8512) · EC7 · SETREM 2026-2**

- **O que é:** o exemplo da disciplina, em funcionamento. Duas cooperativas (os tenants) usam o mesmo sistema, feito de três serviços que conversam.
- **O que fazer:** subir e conferir (seção "Antes do encontro"). Os seis experimentos do Encontro 11 estão em `aula/enc11/experimentos.md`, e o registro em `aula/enc11/registro-enc11.md`. Ler o código fica para depois dos experimentos.
- **Pré-requisito:** Docker Desktop aberto, `git` e internet na primeira subida. Sem Docker? Siga o encontro com o `aula/enc11/registro-enc11.md`.

> **Isto não é o seu PI.** O CampoConta é material de aula. Copiar este código ou esta divisão de serviços para a Etapa 2 é avaliado como cópia. Use-o para entender; a decisão do seu produto é sua.

## Antes do encontro

No Windows, use `curl.exe` (com `.exe`). No macOS e no Linux, `curl`.

Crie uma pasta da disciplina, para este repositório, o do seu PI e as demos (no macOS e no Linux: `mkdir -p ~/saas-lab && cd ~/saas-lab`):

```powershell
mkdir $HOME\saas-lab ; cd $HOME\saas-lab
git clone https://github.com/setrem-ec/saas-campo-conta.git
cd saas-campo-conta
Copy-Item exemplo.env .env
docker compose up -d --build
curl.exe -H "Authorization: Bearer tok-alvorada" http://localhost:8080/eu
```

No macOS e no Linux, a cópia é `cp exemplo.env .env`. Ela se faz uma vez só: o `.env` guarda os segredos de bancada e fica fora do git.

Deu certo se voltar `{"tenant":"alvorada","usuario":"ana"}`. A primeira subida baixa imagens e leva alguns minutos; as seguintes, cerca de 10 segundos.

Pare aqui. O resto é no encontro, com `aula/enc11/experimentos.md`: quem roda antes perde a previsão, que é o que ensina. Para a Etapa 4, siga para `docs/demo.md`.

**Já mexeu no sistema?** Comece com `docker compose down -v`. Os números de `aula/enc11/experimentos.md` (entrega 1 da Alvorada, entrega 2 da Buricá) valem para os dados de exemplo.

## O que está em cada pasta

| Pasta | O que é |
|---|---|
| `gateway/`, `producao/`, `cobranca/`, `comum/` | O produto: um diretório por serviço e o código comum aos três |
| `compose.yaml`, `Dockerfile` | O ambiente que sobe tudo |
| `ferramentas/` | Scripts do laboratório, fora do produto, e o comando de operador que exclui os dados de uma cooperativa (`docs/lgpd.md`) |
| `aula/` | Material dos encontros, fora do produto |
| `testes/` | A suíte com o sistema no ar. Os testes de unidade ficam em `producao/testes/` e `cobranca/testes/` |
| `.github/workflows/` | O pipeline: roda a suíte a cada push, numa máquina limpa; as execuções ficam na aba **Actions** |
| `docs/` | Visão, C4, mapa de contextos, ADRs, LGPD, SLO, carga, segurança, custo, demo e uso de IA: o exemplo das quatro Etapas. Comece por `docs/README.md` |

## O desenho

```
                 você (curl)
                      │  Authorization: Bearer tok-alvorada
                      ▼
              ┌───────────────┐   8080 = produto
              │    gateway    │   8081 = painel do laboratório
              └───┬───────┬───┘
     x-tenant-id  │       │  x-tenant-id
                  ▼       ▼
          ┌──────────┐   ┌──────────┐
          │ producao │──▶│ cobranca │    evento EntregaRegistrada
          └────┬─────┘   └────┬─────┘
               ▼              ▼
          producao-db    cobranca-db     um banco por serviço
```

| Peça | O que faz | Arquivo para ler |
|---|---|---|
| **gateway** | Porta única: troca o token pelo tenant, limita os pedidos por tenant, encaminha e monta o relatório que junta dois serviços | `gateway/server.js` |
| **producao** (core) | Registra a entrega contra a cota; grava entrega e evento na mesma transação | `producao/server.js`, `producao/cota.js`, `producao/evento.js` |
| **cobranca** | Recebe o evento e gera a taxa (R$ 0,05 por kg, sem mínimo, com a conta em centavos); ignora evento repetido | `cobranca/server.js`, `cobranca/taxa.js`, `cobranca/evento.js` |
| **bancos** | Tabelas, trava de isolamento por tenant e dados de exemplo | `producao/init.sql`, `cobranca/init.sql` |

São cerca de 890 linhas, com comentários e SQL, sem contar os testes e a tela: dá para ler tudo em pouco mais de uma hora.

## Termos que você vai ver aqui

- **Gateway:** o único serviço visível de fora. Descobre quem chama e repassa o pedido ao serviço certo.
- **Token (`Bearer`):** a credencial do cabeçalho `Authorization`. Aqui é um texto fixo (`tok-alvorada`) ou o JWT que o login devolve (ADR 014); num produto real, um JWT de um provedor de identidade.
- **`x-tenant-id`:** o cabeçalho com que o gateway diz aos serviços de qual tenant é o pedido. Se o cliente o mandar, o gateway descarta: quem define o tenant é o token. O gateway assina o cabeçalho, e os serviços recusam o que vier sem assinatura (ADR 013).
- **RLS (Row-Level Security):** regra **dentro do banco** que só devolve as linhas do tenant da vez, mesmo que o código peça todas.
- **Evento, outbox e relay:** ao gravar uma entrega, a produção anota um aviso (o evento) na tabela `outbox`. Um laço, o relay, lê a tabela e entrega cada aviso à cobrança. É a fila do caso SafraLog, feita com uma tabela em vez de um broker de mensagens.

## Tenants, rotas e logs

| Tenant | Token | Associados com cota |
|---|---|---|
| Cooperativa Alvorada | `tok-alvorada` | A-017, A-023 |
| Cooperativa Buricá | `tok-burica` | B-101, B-102 |

Os dados de exemplo trazem a entrega 1 (Alvorada) e a entrega 2 (Buricá).

| Rota (porta 8080) | Quem atende |
|---|---|
| `GET /eu` | gateway |
| `GET /cotas` · `GET /entregas` · `GET /entregas/<id>` · `POST /entregas` | producao |
| `GET /taxas` | cobranca |
| `GET /relatorio` | gateway, que junta producao e cobranca (não existe `JOIN` entre dois bancos) |
| `GET /relatorio-pesado` | producao, lento de propósito (0,5 s), para a aula |

Para ver um pedido atravessar os serviços, deixe um segundo terminal com:

```powershell
docker compose logs -f gateway producao cobranca
```

## A tela

Com o sistema no ar, abra `http://localhost:8080`. Cada coluna é uma cooperativa, com o próprio login:

| Cooperativa | Usuário | Senha |
|---|---|---|
| Alvorada | `ana` | `lab` |
| Buricá | `beto` | `lab` |

Papéis: `ana` e `beto` são gestores (cadastram associados e cotas). `carla`, da Alvorada, é balanceira (senha `lab`): consulta e registra entrega, e recebe 403 ao cadastrar. Os tokens fixos `tok-alvorada` e `tok-burica` também só consultam e registram entrega.

**Abrir uma cooperativa nova** (sem editar arquivo e sem recriar o banco), com o segredo de operador, na porta 8081:

```
curl.exe -u operador:bancada-operador -X POST "http://localhost:8081/cooperativas?id=pioneira&nome=Pioneira&gestor=maria"
```

A resposta traz o login (`maria@pioneira`) e a **senha provisória, que aparece só essa vez**. Quem entra com ela só consegue trocá-la: `POST /senha` com `atual` e `nova` (10 caracteres ou mais). Depois, o gestor cadastra associados, cotas e (no PR 11) usuários.

Registre uma entrega numa coluna e peça o número dela na outra: a resposta é "não encontrada".

- **A tela não é item de nenhuma Etapa.** O seu PI não perde nota por não ter uma.
- **Feche a tela antes de rodar os testes:** ela consulta o gateway a cada 2 segundos.
- **O botão "Entrar" não responde?** A extensão de senhas do navegador pode ter aberto uma barra por cima. Feche a barra.

## O painel do laboratório (porta 8081)

Chaves que desligam uma defesa, para você ver o que ela evita. Não fazem parte do produto. O painel pede o segredo de operador, com o valor de bancada do `exemplo.env` (`SEGREDO_OPERADOR`). Mudar: `curl.exe -u operador:bancada-operador -X POST http://localhost:8081/chaves/<nome>/<on ou off>`. Ver: `curl.exe -u operador:bancada-operador http://localhost:8081/chaves`.

No navegador, `http://localhost:8081/chaves` abre uma janela de senha: usuário `operador`, senha `bancada-operador`.

| Chave | Padrão | Ao inverter |
|---|---|---|
| `filtro-app` | on | off: `/cotas` e `/entregas` deixam de filtrar pelo tenant. É o experimento 2 |
| `relay-duplica` | off | on: cada evento chega à cobrança **duas vezes**, como se o relay caísse no meio do envio |
| `idempotencia` | on | off: a cobrança não confere se já processou o evento. Só tem efeito com `relay-duplica` on: a taxa da entrega nova aparece em dobro em `/taxas` |
| `limite-tenant` | on | off: o gateway não limita mais os pedidos de cada tenant, e ninguém espera na fila. Usado em aula com `ferramentas/inundar.js` |

`curl.exe -u operador:bancada-operador http://localhost:8081/fila` mostra os eventos que esperam entrega e, se houver, quantos a cobrança recusou e por quê (ADR 018). `curl.exe -u operador:bancada-operador http://localhost:8081/limite` mostra, por tenant, o teto e a fila das duas faixas, e os pedidos em andamento e esperando.

### Os números do limite

Cada cooperativa tem um teto de pedidos em andamento. O excedente espera numa fila e só recebe 429 se a fila encher ou a espera passar do teto (ADR 012). Os números são variáveis de ambiente, com padrão no `compose.yaml`:

| Variável | Padrão | O que é |
|---|---|---|
| `MAX_SIMULTANEAS` | 40 | Pedidos em andamento por tenant, nas rotas comuns |
| `FILA_MAXIMA` | 80 | Lugares na fila das rotas comuns |
| `MAX_PESADAS` | 8 | Pedidos em andamento por tenant, nas rotas pesadas |
| `FILA_PESADAS` | 64 | Lugares na fila das rotas pesadas |
| `ROTAS_PESADAS` | `/relatorio-pesado` | Rotas pesadas, separadas por vírgula |
| `ESPERA_MAXIMA_MS` | 5000 | Espera máxima na fila, em milissegundos |
| `POOL_MAX` | 20 | Conexões de banco da produção |
| `LOGIN_ERROS_MAXIMO` | 5 | Senhas erradas seguidas, por usuário, antes da espera (ADR 014) |
| `LOGIN_ESPERA_S` | 60 | Espera depois delas, em segundos. Em produção, 900 (15 minutos) |

Para testar outro número sem editar, no PowerShell: `$env:MAX_PESADAS = "2"; docker compose up -d`. Os números dependem uns dos outros: leia o ADR 012 antes de mudar o padrão.

## O que ficou de fora, de propósito

- **Login de verdade.** O login é de bancada, com senha em texto no código (ADR 014).
- **Broker de mensagens.** A fila é a tabela `outbox`, porque há um produtor e um consumidor. Quando trocar por um broker é decisão de arquitetura (`aula/enc11/o-que-e-microsservico.md`); operar um broker gerenciado é assunto de Cloud Computing.
- **Os contextos Associados e Relatórios** do mapa do Encontro 08. Dois serviços de domínio bastam para mostrar a conversa.
- **A suíte completa.** Falta, por exemplo, o teste do filtro do código sozinho, com a política do banco desligada (`docs/plano-de-testes.md`).
- **Kubernetes.** O Compose é só a bancada.
- **Segredos de verdade.** Os quatro segredos (`JWT_SEGREDO`, `SEGREDO_GATEWAY`, `SEGREDO_EVENTOS`, `SEGREDO_OPERADOR`) não têm valor padrão: sem o `.env`, o Compose recusa subir (desde 14/12/2026). Os do `exemplo.env` são de bancada e estão neste repositório público. **Não publique o sistema com eles:** com o segredo do JWT conhecido, qualquer pessoa monta um token de qualquer cooperativa. Num deploy, ponha quatro valores novos no `.env`. Detalhe em `docs/seguranca-enc15.md`, seção 2.

O que as revisões de dezembro de 2026 acharam, o que já foi corrigido e o que ficou para depois, com o motivo de cada item, está em `docs/dividas.md`.

Para ver a recusa sem rodar a suíte, com o sistema no ar (três respostas `401`):

```powershell
docker compose run --rm ferramentas node forjar.js
```

## Demo com as duas cooperativas

O roteiro da demo da Etapa 4 é o `docs/demo.md`: onze comandos, do sistema zerado ao isolamento nos dois sentidos. Na defesa, a demo tem 3 minutos.

## Rodar os testes

A suíte tem dois andares.

**Unidade:** a regra da cota, a regra da taxa e o contrato do evento entre produção e cobrança, sem banco e sem rede. Não precisa do sistema no ar e leva 1 segundo. O esperado é `pass 29`.

```powershell
node --test "producao/testes/*.test.js" "cobranca/testes/*.test.js"
```

**Com o sistema no ar:** quatorze arquivos, um por pergunta. O esperado é `pass 203`, em cerca de 2 minutos e meio: o teste do login espera 1 minuto de verdade.

| Arquivo | Confere que |
|---|---|
| entrega vira taxa | o fluxo inteiro funciona: login, entrega, cota, taxa e relatório |
| isolamento | uma cooperativa não vê a entrega da outra |
| integração | cada defesa segura sozinha: a política do banco sem o filtro do código; a cobrança com o mesmo evento duas vezes |
| fila | o pedido acima do limite espera em vez de falhar |
| autorização | toda rota recusa pedido sem token válido, e o cabeçalho de tenant forjado não muda o tenant |
| login | o login só aceita a senha certa, no corpo, e o token forjado recebe 401; depois de 5 senhas erradas seguidas, o usuário espera 1 minuto; a tela traz os cabeçalhos de segurança (ADR 014) |
| robustez | o endereço malformado recebe 400, o token `constructor` recebe 401, e o gateway continua no ar |
| interno | quem está dentro da rede, sem assinatura, não lê nem grava (ADR 013), sem o segredo de operador não muda as rotas `/lab`, e um corpo cortado não derruba o serviço; e o evento assinado, mas fora do contrato, recebe 422 e não vira taxa |
| painel | o painel do laboratório recusa quem não manda o usuário e o segredo de operador, e a troca pedida por outro site |
| outbox | a produção vê só os eventos da cooperativa da vez, e o relay, com papel próprio, lê todos (ADR 015) |
| evento recusado | o evento que a cobrança recusa fica guardado, com motivo, aparece no painel e não para a taxa de nenhuma cooperativa (ADR 018) |
| exclusão | o comando de operador recusa antes de 30 dias, com data inválida, com cooperativa sem dado e sem confirmação, e apaga só a cooperativa pedida (`docs/lgpd.md`) |
| papéis | cada papel do banco faz só o que precisa, e só alcança o evento processado da cooperativa da vez (ADRs 002, 015 e 017) |
| segredos | o Compose recusa subir sem qualquer um dos quatro segredos, e diz o que fazer |

```powershell
node --test --test-concurrency=1 "testes/*.test.js"
```

O `--test-concurrency=1` roda um arquivo por vez. Sem ele, um arquivo enche a fila que o outro está medindo.

Sem o Node 22? Rode por dentro do Compose, só com o Docker:

```powershell
docker compose run --rm -v "./testes:/app/testes:ro" -w /app/testes ferramentas node --test --test-concurrency=1
```

Por dentro do Compose não há Docker, e o arquivo `segredos` é pulado: o esperado é `pass 197` e `skipped 1`.

Cada execução registra dez entregas de 1 kg e as taxas delas; `docker compose down -v` volta aos dados de exemplo.

A decisão do pipeline está em `docs/adr/011-a-suite-roda-a-cada-push.md`; o que tem teste e o que falta, em `docs/plano-de-testes.md`.

## Desligar e zerar

```powershell
docker compose down        # desliga e mantém os dados
docker compose down -v     # desliga e volta aos dados de exemplo
```

## Se der errado

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| `error during connect` ou `connection refused` no docker | Docker Desktop fechado | Abrir, esperar ficar verde, repetir |
| `required variable ... is missing a value: falta no .env`, em qualquer comando do Compose | Falta o `.env`, obrigatório desde 14/12/2026, ou falta nele o segredo que a mensagem diz. Aparece também em quem já tinha o repositório e atualizou | Se não há `.env` na raiz do repositório: `Copy-Item exemplo.env .env` (macOS e Linux: `cp exemplo.env .env`), uma vez, e repetir o comando. Se já há, acrescentar só a linha que falta: copiar por cima apaga os segredos que estão nele |
| A primeira subida falha no meio | Sem internet, ou rede que bloqueia downloads | Repetir o `up`, ou tentar em outra rede |
| `port is already allocated`, `Ports are not available` ou `Only one usage of each socket address` | Outro programa usa a 8080 ou a 8081 | Em `compose.yaml`, trocar `127.0.0.1:8080:8080` por `127.0.0.1:9080:8080` (só o número do meio), rodar `docker compose up -d` e usar 9080 em todos os comandos, inclusive os de `aula/enc11/experimentos.md`. Para a 8081, o mesmo com `127.0.0.1:9081:8081` |
| `curl: (2) no URL specified` | `$A` ou `$B` não existe neste terminal (terminal novo começa sem elas) | Colar de novo as linhas `$A = ...` e `$B = ...` do início de `aula/enc11/experimentos.md` ou do `docs/demo.md` |
| `{"erro":"token ausente ou invalido"}` | Faltou o cabeçalho, ou o token está errado | Copiar o comando inteiro; os tokens não têm acento |
| `{"erro":"falta o segredo de operador..."}`, na 8081 | Faltou `-u operador:bancada-operador` no comando do painel (desde 07/12/2026) | Copiar o comando inteiro, de `aula/enc11/experimentos.md` ou desta página |
| Conexão recusada (`Failed to connect` ou `Connection refused`) | O gateway parou (`docker compose ps` não mostra o `gateway`). Até 24/11/2026, um endereço com duas barras no fim, como `http://localhost:8080//`, derrubava o gateway; hoje recebe 400 (`docs/seguranca-enc15.md`, achado S1). De 29/11 até a correção de 03/12/2026, o token `constructor` também derrubava; hoje recebe 401 (achado S6) | `docker compose up -d gateway` e repetir |
| `{"erro":"servico indisponivel"}` | Um serviço caiu | `docker compose ps` e `docker compose up -d` |
| Mudei um `.js` e nada mudou | O serviço não recarrega sozinho | `docker compose restart <servico>` |
| Mudei um `init.sql` e nada mudou | O SQL só roda quando o banco é criado | `docker compose down -v` e subir de novo |
| Depois de atualizar o repositório, a entrega grava, mas a taxa nunca aparece, e o log da produção repete `cobranca indisponivel (password authentication failed for user "app_relay")` | O banco foi criado com uma versão anterior à atualização de 09/12/2026 (PR #16), sem o papel do relay (ADR 015). O defeito não está na cobrança | `docker compose down -v` e subir de novo (`docs/dividas.md`, D11) |
| O mesmo sintoma, com `cobranca respondeu 500` no log da produção e `column "tenant_id" of relation "evento_processado" does not exist` no da cobrança | O banco foi criado antes de a `evento_processado` ganhar a cooperativa na linha (12/12/2026) | `docker compose down -v` e subir de novo |
| O mesmo sintoma, com `cobranca indisponivel (column "recusado_em" does not exist)` no log da produção | O banco foi criado antes de a `outbox` ganhar a marca do evento recusado (13/12/2026, ADR 018) | `docker compose down -v` e subir de novo |
| Uma entrega ficou sem taxa, e as outras não | A cobrança recusou o evento dela. O `/fila` do painel diz quantos são e o motivo, e o log da produção diz qual evento | Não há reenvio (`docs/dividas.md`, D18). O evento segue guardado na `outbox` |
