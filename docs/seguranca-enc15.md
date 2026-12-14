# Verificação de segurança — CampoConta

Entregável 3.5 da Etapa 3, no formato do roteiro de 19/11. Verificado em 24/11/2026, do commit `ac2762e` ao `0b69966`. Atualizado em 29/11/2026 com a correção do achado P2, em 03/12/2026 com o S6, o S7 e as rotas do login e da tela, em 10/12/2026 com a revisão de 09/12 (seção 6), em 12 e 13/12/2026 com a correção das cinco dívidas dela, e em 14/12/2026 com a dos segredos sem valor padrão. O "15" no nome vem da pasta do encontro, como o roteiro pede.

**Resumo:** 8 achados corrigidos (S1 a S5; P2, em 29/11/2026; S6 e S7, em 03/12/2026), 1 corrigido em parte (P1, em 07/12/2026), 1 planejado (P3) e 4 falsos positivos explicados.

## 1. Acesso por tenant

Execução vermelha do pipeline, com o teste do achado S1 antes do conserto: <https://github.com/setrem-ec/saas-campo-conta/actions/runs/45483735230> (commit `ac2762e`, 24/11/2026). Depois do conserto, verde: <https://github.com/setrem-ec/saas-campo-conta/actions/runs/45483904413> (commit `0b69966`).

| Rota | Exige identidade? | De onde vem o tenant? | Filtra por tenant? | Qual teste cobre? |
|------|-------------------|-----------------------|--------------------|-------------------|
| `GET /saude` | não, de propósito: só diz que o gateway está no ar | não tem tenant | não tem dado de tenant | `testes/robustez.test.js` |
| `POST /login` | não: é onde ela nasce | do usuário, no mapa do gateway | devolve o token do próprio tenant | `testes/login.test.js` |
| `GET /`, `/app.js`, `/estilo.css` (a tela) | não, de propósito: são três arquivos sem dado | não tem tenant | não tem dado de tenant | `login.test.js` |
| `GET /eu` | sim | do token | devolve só quem chamou | `testes/authz.test.js` |
| `GET /cotas` | sim | do token; o `x-tenant-id` do cliente é descartado | sim: `WHERE` no código e política por linha no banco (ADR 002) | `authz.test.js`, `fila.test.js` |
| `GET /entregas` | sim | do token | sim, nas duas camadas | `isolamento.test.js`, nos dois sentidos |
| `GET /entregas/<id>` | sim | do token | sim: `WHERE id = $1 AND tenant_id = $2` e a política por linha; o vizinho recebe 404 | `isolamento.test.js`, `integracao.test.js` |
| `POST /entregas` | sim | do token | grava com o tenant do token | `isolamento.test.js`, `integracao.test.js` |
| `GET /relatorio-pesado` | sim | do token | sim | `authz.test.js`, `fila.test.js` |
| `GET /taxas` | sim | do token | sim, nas duas camadas | `authz.test.js`, `integracao.test.js` |
| `GET /relatorio` (composição no gateway) | sim | do token | cada parte vem do serviço dono, já filtrada | `authz.test.js` |
| Painel do laboratório (porta 8081): `/chaves`, `/fila`, `/limite` | sim, desde 07/12: segredo de operador (achado **P1**) | não tem tenant | não | `testes/painel.test.js` |
| `POST /eventos`, e as rotas de tenant chamadas por dentro da rede | sim, desde 29/11: assinatura (ADR 013) | do cabeçalho ou do evento, assinados | sim | `interno.test.js` |
| Rotas internas `/lab`, sem porta publicada | sim, desde 07/12: segredo de operador, que o painel repassa | não tem tenant | não tem dado de tenant | `interno.test.js` |
| Rota interna `/interno/fila`, sem porta publicada | **não**: devolve só quantos eventos esperam e, se houver recusados, quantos são e o motivo, sem cooperativa e sem conteúdo (ADR 018) | não tem tenant | não tem dado de tenant | nenhum: resto do achado **P1** |

As linhas com "não" na identidade viraram achado planejado. Em 07/12/2026, sobra uma: a `/interno/fila`.

## 2. Segredos

**Comandos**, na raiz do repositório, em 24/11/2026:

```
git grep -n -i -E "senha|password|secret|api_key|token" -- ":!*.md" ":!testes/*"
git grep -n -E "postgres://|mysql://"
git check-ignore .env
```

O pipeline também varre o histórico inteiro com o TruffleHog a cada push, sem testar a chave no provedor (passo "Segredos no histórico"). Em 24/11: 0 segredos.

| Achado | Tratamento |
|---|---|
| **S5.** `git check-ignore .env` não imprimia nada: sem o `.env` no `.gitignore`, um `.env` com segredo de verdade iria para o commit | **corrigido**, commit `2405398` |
| Senha `lab` em `compose.yaml`, `producao/init.sql`, `cobranca/init.sql` e nos dois `server.js`; segredos `bancada-gateway` e `bancada-eventos` no `compose.yaml` (no `exemplo.env`, desde 14/12/2026) e em `testes/interno.test.js` (29/11); senha `lab` dos usuários `ana` e `beto` em `gateway/server.js` e na tela, e segredo `bancada-jwt` no `compose.yaml` (no `exemplo.env`, desde 14/12/2026) e em `testes/login.test.js` (03/12) | **falso positivo:** valores de bancada, ditos no próprio arquivo; os bancos não publicam porta (ADR 009). Num deploy, vêm de variável de ambiente |
| Tokens `tok-alvorada` e `tok-burica` em `gateway/server.js` e em `ferramentas/` | **falso positivo como segredo:** tokens fixos de bancada, ditos no comentário do gateway. A autenticação real é o achado **P3** |
| Segredo `bancada-operador` no `compose.yaml` (no `exemplo.env`, desde 14/12/2026), na documentação e nos testes que usam o painel (07/12) | **falso positivo:** valor de bancada, como os outros `bancada-*`. Num deploy, vem de variável de ambiente |
| `git grep` de `postgres://` e `mysql://` | nenhuma linha |

Nenhum segredo de verdade foi commitado; nada precisou ser trocado no provedor.

**Corrigido em 14/12/2026: os segredos não têm mais valor padrão.** A revisão de 09/12/2026 apontou que o `compose.yaml` entregava um valor de bancada para os quatro segredos (`JWT_SEGREDO`, `SEGREDO_GATEWAY`, `SEGREDO_EVENTOS` e `SEGREDO_OPERADOR`). O serviço que sobe sem segredo para na hora (`exigirSegredo`, em `comum/util.js`), mas, com o valor padrão, essa defesa nunca disparava. Agora o Compose recusa subir sem qualquer um dos quatro, com teste antes: `52bfeb4` (red) e `b36e47f` (green). Os valores vêm do `.env`, que fica fora do git.

**O que a correção não resolve.** Os valores do `exemplo.env` são de bancada e estão neste repositório público. Quem copiar o arquivo e publicar o sistema com ele volta ao problema de antes: qualquer pessoa monta um token de qualquer cooperativa. A recusa obriga a escolher os segredos; não confere se a escolha foi boa. Num deploy, gere quatro valores novos, um diferente do outro.

## 3. Dependências

**Comando:** `npm audit` (e `npm audit --audit-level=high` no pipeline, a cada push).

**Resumo:** 0 críticas, 0 altas, 0 moderadas, em 14 pacotes do `package-lock.json`: o `pg` 8.23.1 e as dependências dele.

| Achado | Tratamento |
|---|---|
| **S4.** Não havia manifesto de dependências: o `pg` só aparecia no `Dockerfile`, sem versão travada (`npm install pg@8`). Não havia o que auditar, e cada imagem nova podia trazer outra versão | **corrigido**, commit `200fab9`: `package.json` e `package-lock.json` com o `pg` 8.23.1, `npm ci` no `Dockerfile` e o audit no pipeline |
| **S2.** O pipeline usava `actions/checkout@v4` e `actions/setup-node@v4`. Uma tag pode ser movida para outro código: é o ataque de cadeia de suprimento do caso npm/Shai-Hulud (Semgrep: `github-actions-mutable-action-tag`) | **corrigido**, commit `f5eb325`: as duas actions travadas pelo hash do commit (v4.4.0), e a imagem do TruffleHog pelo digest |

## 4. O que mais a verificação achou

O Semgrep (regras `p/default`) e um teste de robustez acharam outros problemas:

| Achado | Tratamento |
|---|---|
| **S1.** Um pedido para `//`, **sem token**, derrubava o gateway: o `new URL` lançava fora do `try`, e nada subia o processo de volta. Uma linha de `curl` tirava o produto do ar para todas as cooperativas | **corrigido** com teste antes: `ac2762e` (red, pipeline vermelho) e `c72b2ad` (green). `lerUrl` responde 400 nos três serviços |
| **S6** (03/12/2026, achado na leitura do código). Um pedido com `Authorization: Bearer constructor`, **sem token válido**, derrubava o gateway. Todo objeto do JavaScript já nasce com esse nome, e a busca `TOKENS[token]` o achava. O tenant saía vazio, e a assinatura do ADR 013 lançava fora do `try`. O defeito S1 voltou por outro caminho, em 29/11, junto com a correção do P2 | **corrigido** com teste antes: `c62ebcf` (red, [pipeline vermelho](https://github.com/setrem-ec/saas-campo-conta/actions/runs/47152904488)) e `97c0743` (green). `Object.hasOwn` só aceita o token escrito no mapa |
| **S7** (03/12/2026, achado pela revisão do PR do S6). Um pedido que prometia 50 bytes de corpo e fechava a conexão no meio derrubava a produção e a cobrança: a leitura do corpo lançava fora do `try`. Só quem já estava dentro da rede alcançava as duas portas, e não precisava de assinatura | **corrigido** com teste antes: `fb40a26` (red, [pipeline vermelho](https://github.com/setrem-ec/saas-campo-conta/actions/runs/47153965524)) e `5c0dc3e` (green). O serviço responde 400 e continua no ar. No gateway, a leitura do corpo já ficava dentro do `try` |
| **S3.** `lerEntrada` copiava o corpo JSON com `Object.assign`: um corpo `{"__proto__": {...}}` trocava o protótipo do objeto de entrada (Semgrep: `insecure-object-assign`) | **corrigido**, commit `f5eb325`: cópia campo a campo, sem `__proto__` |
| `http.createServer` sem TLS, em 7 lugares: os três serviços, o painel e três em `aula/enc10/` (Semgrep: `using-http-server`) | **falso positivo aqui:** o produto só escuta em `127.0.0.1` (ADR 009), e, num deploy, o TLS termina no balanceador do provedor. `aula/enc10/` é material de aula, fora do produto |

## 5. Planejados

| Achado | Prazo e responsável |
|---|---|
| **P1, corrigido em parte em 07/12/2026.** O painel do laboratório (8081) e as rotas `/lab` e `/interno/fila` mudavam ou mostravam o estado do laboratório sem pedir identidade. Na bancada, nada disso sai da máquina | **corrigido** com teste antes: `2f6e7c0` (red) e `a74c5e5` (green). O painel e as rotas `/lab` pedem o segredo de operador (`SEGREDO_OPERADOR`, no cabeçalho `Authorization` Basic: `curl.exe -u operador:<segredo>`), com valor de bancada, como os segredos do ADR 013. **Fica aberta** a `/interno/fila`, que só devolve quantos eventos esperam ou foram recusados, e por quê, e não publica porta. Responsável: o dono do produto |
| **P2, corrigido em 29/11/2026.** Produção e cobrança confiavam no `x-tenant-id` e no tenant escrito no evento, viesse de quem viesse (defeitos C1 e C6 do ADR 010) | **corrigido** com teste antes: `3559d74` e `224088d` (evento), `0e6b6ef` e `95971e8` (tenant). Assinatura HMAC (ADR 013), com os limites escritos lá |
| **P3.** A autenticação é de bancada: tokens fixos e usuários com senha em texto, no código do gateway. O JWT do ADR 014 tem prazo, mas quem o emite é o próprio gateway. Desde 13/12/2026, há limite de senha errada (dívida D5); faltam o provedor, a troca de senha e o cancelamento de token | Trocar por JWT de um provedor de identidade. Fica para depois da disciplina, registrado aqui e no comentário do gateway. Responsável: o dono do produto |

## 6. Revisão de 09/12/2026

Depois do login (ADR 014), do painel com segredo (ADR 016), da outbox com política por linha (ADR 015) e da exclusão por cooperativa (ADR 017), o sistema passou por uma nova revisão de segurança:
- **Ferramentas:** TruffleHog no histórico, com 0 segredos. `npm audit`, com 0 vulnerabilidades em 14 pacotes. Semgrep, com 8 alertas e nenhum achado: os 7 `using-http-server` da seção 4 e um `node-postgres-sqli` em `testes/banco.js`, que é SQL do próprio teste, sem entrada de quem usa o sistema.
- **Token forjado:** o gateway recusou o token com a cooperativa trocada, sem assinatura (`alg: none`), assinado com outro segredo, vencido e de outro emissor.
- **Achados:** um aviso e cinco dívidas, todos baixos na bancada.
  - O aviso é o do valor padrão dos segredos (seção 2), corrigido em 14/12/2026.
  - As cinco dívidas (D1 a D5) estão em `dividas.md`, com o motivo de cada uma e o prazo: depois de 17/12/2026, ou junto com o P3. Em 12/12/2026, a D1, a D2 e a D4 foram corrigidas com teste antes; em 13/12/2026, a D3 e a D5, também com teste antes.

**Resumo de 10/12/2026:** aos 8 corrigidos, 1 em parte, 1 planejado e 4 falsos positivos de cima, somam-se 1 aviso e 5 dívidas declaradas. **Em 13/12/2026,** as 5 dívidas estão corrigidas. As revisões das correções declararam dívidas novas, todas baixas na bancada; as que tocam segurança são a D21 (o log do login cresce sem limite) e a D25 (a mensagem do banco no log), em `dividas.md`.

## Ligação com a LGPD

O art. 46 da LGPD manda o operador adotar medidas técnicas de segurança contra acesso não autorizado aos dados pessoais. No CampoConta, são o código do associado, o peso entregue e a taxa (`lgpd.md`). Três medidas desta verificação os protegem:
- **A autorização rota a rota:** o tenant vem só do token, e o teste prova isso a cada push.
- **O conserto do S1:** fecha uma falha de disponibilidade que qualquer pessoa, sem login, explorava com uma linha.
- **A varredura de segredos e a auditoria de dependências no pipeline:** barram a senha vazada e o pacote comprometido.

O que falta está planejado para depois da disciplina ou segue em aberto: o achado P3, o resto do P1 (`/interno/fila`), as lacunas de `lgpd.md` e as dívidas de `dividas.md`.
