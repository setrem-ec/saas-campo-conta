# ADR 016 — O painel do laboratório pede um segredo de operador

**Status:** aceito em 07/12/2026 · implementado no mesmo dia · texto escrito no dia seguinte (08/12/2026)

## Contexto

O painel (porta 8081) mostra o estado do laboratório e troca as chaves que ligam e desligam as defesas: o filtro por tenant, a idempotência, o limite por cooperativa. Ele e as rotas `/lab` da produção e da cobrança respondiam a qualquer um que os alcançasse. É o achado P1 de `../seguranca-enc15.md`, anotado como resto no ADR 013. Na bancada, a porta só atende a própria máquina.

O painel é usado por pessoa, com `curl.exe` ou com o navegador, nos experimentos da aula.

## Decisão

O painel e as rotas `/lab` pedem o segredo de operador no cabeçalho `Authorization`, no formato Basic (usuário `operador`). O segredo vem da variável `SEGREDO_OPERADOR`, com valor de bancada no `exemplo.env`, como os do ADR 013: o serviço sem ele não sobe, e a comparação é em tempo constante. Sem o segredo, a resposta é 401 e nada muda. O gateway repassa o segredo às rotas `/lab`.

**Desde 12/12/2026,** três conferências a mais (dívidas D1, D2 e D4):
- O nome `operador` faz parte da credencial: o segredo certo com outro nome, ou sem nome, recebe 401.
- A troca de chave que traz no cabeçalho `Origin` o endereço de outro site recebe 403. O navegador guarda a senha do painel e a manda sozinho, até num pedido feito por outra página. Sem `Origin`, a troca vale: é assim que o `curl.exe` chega.
- As respostas do painel proíbem abrir dentro de um quadro e carregar conteúdo.

**Como conferir,** com o sistema no ar:

```
curl.exe -i http://localhost:8081/chaves
curl.exe -u operador:bancada-operador http://localhost:8081/chaves
node --test testes/painel.test.js
```

O primeiro comando recebe 401; o segundo, as chaves.

## Alternativas descartadas

- **Login com um papel de operador, pelo JWT do ADR 014.** Uma identidade só no produto, e que expira. Mas põe o operador do laboratório no cadastro de usuários do produto e obriga os experimentos a fazer login antes de cada sequência. Descartada.
- **Painel desligado por padrão, ligado por variável.** Cerca de 5 linhas. Esconde o painel, mas não pergunta quem é. Descartada.
- **Assinar o pedido, como na chamada interna (ADR 013).** O segredo não trafegaria. Uma pessoa não calcula assinatura no `curl.exe` nem no navegador. Descartada.
- **Deixar para depois da disciplina,** como estava planejado em 29/11/2026. Sem custo, e o achado continuaria aberto no sistema que a turma lê. Descartada.

## Consequências

- **Melhora:** quem alcança a porta não troca mais uma defesa sem o segredo.
- **Melhora:** o navegador pede a senha sozinho, sem tela nova no produto.
- **Piora:** os comandos dos experimentos ganham `-u operador:bancada-operador`.
- **Piora:** o segredo trafega a cada pedido, sem cifra. Fora da bancada, o painel precisaria de HTTPS ou não deveria ser publicado.
- **Piora:** é um segredo só, partilhado: não diz qual pessoa trocou a chave, e não expira.
- **Fica aberto:** a conferência de origem compara a página com o endereço do próprio pedido. Ela complementa o segredo, não o substitui: com o segredo de bancada, que é público, o painel só serve na máquina de quem estuda. Fora dela, o segredo tem de ser próprio (`../seguranca-enc15.md`, seção 2).
- **Fica aberto:** a rota interna `/interno/fila`, sem porta publicada, continua sem identidade. É o resto do P1.
- **Exceção ao ADR 013:** o gateway repassa o segredo de operador às rotas `/lab` da produção e da cobrança, no cabeçalho. O ADR 013 descartou segredo no cabeçalho entre serviços. Aqui vale, porque é o pedido de uma pessoa repassado, e não uma chamada de serviço a serviço. Quem está dentro da rede e não tem o segredo continua recebendo 401 nas rotas `/lab` (`testes/interno.test.js`). Se o painel sair da bancada, o repasse passa a ser assinado como no ADR 013.

**Histórico:** 10/12/2026: entrou a exceção ao ADR 013, que um parecer de arquitetura de 09/12/2026 apontou como decisão sem registro. 12/12/2026: usuário conferido, troca de outro site recusada e cabeçalhos de segurança. 14/12/2026: o `SEGREDO_OPERADOR` perdeu o valor padrão no `compose.yaml` (ADR 009).
