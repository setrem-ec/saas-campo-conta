# ADR 014 — Login próprio com JWT, e a tela servida pelo gateway

**Status:** aceito em 03/12/2026 · implementado no mesmo dia · escrito no dia da decisão

## Contexto

Até 03/12/2026, o CampoConta só se usava por `curl`, com 2 tokens fixos, um por cooperativa, sem prazo. Quem assiste à demo vê texto em JSON. Uma tela simples existia numa cópia de outubro, fora deste repositório, com um login que tinha 3 defeitos: a senha viajava no endereço, o usuário `constructor` sem senha era aceito, e um token com a parte `null` derrubava o gateway.

## Decisão

O gateway troca usuário e senha por um JWT assinado por ele, com o tenant dentro e prazo de 1 hora (`POST /login`), e serve uma tela de três arquivos em `/`.

- O usuário e a senha vão só no corpo. O que vier no endereço é ignorado, porque endereço fica em histórico e em log.
- A assinatura é HMAC-SHA256, com o segredo `JWT_SEGREDO`, de variável de ambiente. Sem ele, o gateway não sobe. O valor `bancada-jwt` é de bancada.
- O token da tela vive na memória da página. Recarregar pede login de novo.
- Os tokens fixos `tok-alvorada` e `tok-burica` continuam valendo, para os comandos da demo e dos experimentos.
- O painel do laboratório (8081) fica fora da tela: não faz parte do produto.
- Desde 12/12/2026, a tela vai com política de conteúdo: só carrega arquivo do próprio endereço e não abre dentro de outro site (dívida D2). Por isso, estilo e script ficam em arquivo, nunca escritos no HTML.

## Alternativas descartadas

- **Provedor de identidade** (Keycloak, Auth0, Cognito). É o certo num produto real. Para duas cooperativas de exemplo, acrescenta um serviço, uma conta e uma operação que a bancada não precisa. Fica como achado P3.
- **Biblioteca de JWT.** Evita escrever código de segurança. Descartada porque a bancada mostra como o token funciona, em 35 linhas. **Num produto real, use a biblioteca.**
- **Tela em framework, em projeto separado.** Pede compilação, outra porta e CORS. Descartada pelo tamanho.
- **Guardar o token no navegador** (`localStorage`). Sobrevive ao recarregar, e qualquer script na página o lê. Descartada.

## Consequências

- **Melhora:** o isolamento se vê lado a lado: cada coluna faz o próprio login e só mostra o que é dela.
- **Melhora:** existe um token com prazo e tenant dentro. O teste `testes/login.test.js` confere que token alterado, vencido ou sem assinatura recebe 401.
- **Piora:** o P3 **continua aberto**. As senhas estão em texto no código, não há troca de senha, limite de tentativas nem cancelamento de token antes do prazo.
- **Piora:** `POST /login` lê até 1.000 bytes de quem não tem token. Um corpo enviado devagar prende a conexão até o Node desistir, em 5 minutos.
- **Piora:** os tokens fixos continuam sendo um atalho sem prazo.
- **Piora:** a tela consulta o gateway a cada 2 segundos, por coluna, e ocupa uma vaga do limite da cooperativa (ADR 012). Feche a tela antes de rodar a suíte.
- **Piora:** o que a tela mostra não tem teste automático; a suíte só confere que os três arquivos abrem e os cabeçalhos deles. Foi conferida no navegador em 03/12/2026 e em 12/12/2026.
