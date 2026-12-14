# ADR 014 — Login próprio com JWT, e a tela servida pelo gateway

**Status:** aceito em 03/12/2026 · implementado no mesmo dia · escrito no dia da decisão

## Contexto

Até 03/12/2026, o CampoConta só se usava por `curl`, com 2 tokens fixos, um por cooperativa, sem prazo. Quem assiste à demo vê texto em JSON. Uma tela simples existia numa cópia de outubro, fora deste repositório, com um login que tinha 3 defeitos: a senha viajava no endereço, o usuário `constructor` sem senha era aceito, e um token com a parte `null` derrubava o gateway.

## Decisão

O gateway troca usuário e senha por um JWT assinado por ele, com o tenant dentro e prazo de 1 hora (`POST /login`), e serve uma tela de três arquivos em `/`.

- O usuário e a senha vão só no corpo. O que vier no endereço é ignorado, porque endereço fica em histórico e em log.
- A assinatura é HMAC-SHA256, com o segredo `JWT_SEGREDO`, de variável de ambiente. Sem ele, o gateway não sobe. O valor `bancada-jwt`, do `exemplo.env`, é de bancada.
- O token da tela vive na memória da página. Recarregar pede login de novo.
- Os tokens fixos `tok-alvorada` e `tok-burica` continuam valendo, para os comandos da demo e dos experimentos.
- O painel do laboratório (8081) fica fora da tela: não faz parte do produto.
- Desde 12/12/2026, a tela vai com política de conteúdo: só carrega arquivo do próprio endereço e não abre dentro de outro site (dívida D2). Por isso, estilo e script ficam em arquivo, nunca escritos no HTML.
- Desde 13/12/2026, o gateway só aceita token de cooperativa que conhece: assinado, no prazo e do emissor certo, mas para outra cooperativa, recebe 401 (dívida D3).
- Desde 13/12/2026, depois de 5 senhas erradas seguidas do mesmo usuário, o login dele espera 1 minuto (dívida D5). O quinto erro ainda recebe 401. Da tentativa seguinte em diante, a resposta é 429, com os segundos que faltam no corpo e em `Retry-After`, e nem a senha certa entra. Tentar durante a espera não a aumenta. O acerto zera a conta.
- Os dois números são configuração, no `compose.yaml`: `LOGIN_ERROS_MAXIMO` (5) e `LOGIN_ESPERA_S` (60). Em produção, a espera é de 15 minutos: `LOGIN_ESPERA_S=900`. Valor inválido cai no padrão. A espera curta é da bancada, para a demo não parar.
- Desde 13/12/2026, cada login recusado gera uma linha no log do gateway. O nome do usuário só aparece se ele existe no cadastro; senão, a linha diz `desconhecido`. O texto digitado nunca vai ao log, porque pode trazer quebra de linha ou a própria senha.

## Alternativas descartadas

- **Provedor de identidade** (Keycloak, Auth0, Cognito). É o certo num produto real. Para duas cooperativas de exemplo, acrescenta um serviço, uma conta e uma operação que a bancada não precisa. Fica como achado P3.
- **Biblioteca de JWT.** Evita escrever código de segurança. Descartada porque a bancada mostra como o token funciona, em 35 linhas. **Num produto real, use a biblioteca.**
- **Tela em framework, em projeto separado.** Pede compilação, outra porta e CORS. Descartada pelo tamanho.
- **Guardar o token no navegador** (`localStorage`). Sobrevive ao recarregar, e qualquer script na página o lê. Descartada.

## Consequências

- **Melhora:** o isolamento se vê lado a lado: cada coluna faz o próprio login e só mostra o que é dela.
- **Melhora:** existe um token com prazo e tenant dentro. O teste `testes/login.test.js` confere que token alterado, vencido ou sem assinatura recebe 401.
- **Piora:** o P3 **continua aberto**. As senhas estão em texto no código, não há troca de senha nem cancelamento de token antes do prazo.
- **Melhora:** adivinhar a senha ficou lento, e a tentativa recusada fica registrada. No padrão, são no máximo 5 tentativas por minuto em cada usuário; com 15 minutos de espera, 20 por hora.
- **Piora:** a espera não impede travar alguém de propósito. Quem sabe o nome do usuário erra a senha 5 vezes e o deixa de fora, na bancada e em produção. Resolver isso é papel do provedor de identidade (P3).
- **Piora:** a conta de erros vive na memória do gateway. Reiniciar o gateway zera a conta e a espera, e dois gateways contariam separado.
- **Piora:** a diferença entre 401 e 429 mostra que o usuário existe: nome fora do cadastro recebe 401 sempre.
- **Piora:** `POST /login` lê até 1.000 bytes de quem não tem token. Um corpo enviado devagar prende a conexão até o Node desistir, em 5 minutos.
- **Piora:** os tokens fixos continuam sendo um atalho sem prazo.
- **Piora:** a tela consulta o gateway a cada 2 segundos, por coluna, e ocupa uma vaga do limite da cooperativa (ADR 012). Feche a tela antes de rodar a suíte.
- **Piora:** o que a tela mostra não tem teste automático; a suíte só confere que os três arquivos abrem e os cabeçalhos deles. Foi conferida no navegador em 03/12/2026 e em 12/12/2026.

**Histórico:** 12/12/2026: cabeçalhos de segurança da tela (D2). 13/12/2026: recusa de cooperativa que não existe (D3), limite de senha errada e registro da tentativa recusada (D5), com os números decididos pelo professor. 14/12/2026: o `JWT_SEGREDO` perdeu o valor padrão no `compose.yaml` (ADR 009).
