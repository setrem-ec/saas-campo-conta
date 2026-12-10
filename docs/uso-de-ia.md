# Declaração de uso de IA — CampoConta

**Entregável que exemplifica:** a declaração que acompanha cada entrega de Etapa (`docs/uso-de-ia.md`), no formato da política da disciplina: por artefato, a ferramenta, para quê, como foi usada e o que foi aceito, rejeitado ou corrigido.

> **Isto não é o seu PI.** É o exemplo público do CampoConta, material de aula. Use o **formato**; a sua declaração conta o que aconteceu no seu produto.

**Escrita em 12/11/2026.** Vale para o código do produto, que é o do commit `0deac2a`, para esta pasta `docs/`, para o teste e para o pipeline.

## Quem fez o quê

O professor não programa. Ele decide o que o produto faz, escolhe entre as alternativas, roda o sistema e dá o aceite. A IA escreve o código e redige os documentos. A ferramenta é uma só em todos os artefatos: **Claude**, da Anthropic, usado pelo Claude Code.

## Por artefato

| Artefato | Para quê a IA foi usada | Como | Aceito, rejeitado ou corrigido |
|---|---|---|---|
| Código dos três serviços, SQL e `compose.yaml` | Escrever o sistema inteiro | O professor pediu um SaaS multi-tenant pequeno, que mostrasse microsserviços em seis experimentos. A IA escreveu e rodou os seis experimentos de ponta a ponta em 10/10/2026 | **Aceito** depois de rodar. **Corrigido:** uma revisão de código achou erros nas instruções de `git` e um exemplo errado no README. **Não corrigido, de propósito:** os defeitos C1 a C17, registrados no `adr/010` |
| `README.md` da raiz | Redigir o "como rodar" e os limites do sistema | Rascunho da IA, lido pelo professor | **Rejeitado e reescrito:** a IA escreveu que mensageria gerenciada era assunto de outra disciplina. O professor corrigiu: escolher entre tabela, fila e publicar/assinar é decisão de arquitetura desta disciplina |
| ADRs 001 a 010 | Registrar as decisões que o código já tinha tomado | A IA redigiu em 15/10/2026, depois do código pronto. Cada ADR confessa isso no campo Status | **Aceitos** pelo professor. **Efeito colateral registrado:** escrever as alternativas depois mostrou decisões frágeis, que viraram o `adr/010` |
| `visao.md`, `c4.md`, `mapa-contextos.md` | Descrever o sistema como está | A IA redigiu a partir do código. Um revisor automático sem contexto conferiu cada afirmação contra o commit `0deac2a` | **Corrigido** o que não batia com o código publicado: 11 imprecisões em 12/11/2026 (ex.: a lista de rotas omitia duas, e o mapeamento LGPD dizia que o sistema sabe quem registrou cada entrega, o que ele ainda não sabe) |
| `testes/isolamento.test.js` e `.github/workflows/testes.yml` | Escrever o primeiro teste e o pipeline | O professor definiu o tamanho (um teste de isolamento, nos dois sentidos) e os critérios de aceite antes do código. A IA escreveu, rodou na máquina e no GitHub, e quebrou o isolamento de propósito numa branch à parte, para provar que o teste falha | **O aceite é do professor,** que confere dois resultados no GitHub, um verde e um vermelho, sem ler o código. **Achado no caminho:** com só o filtro do código removido, o teste continua verde; está dito no `adr/011`. **Corrigido depois de uma revisão independente:** o teste chamava de vazamento qualquer resposta estranha, e o pipeline ficaria verde com zero testes |
| `atributos-qualidade.md`, `lgpd.md`, `especificacao.md` | Redigir cenários, mapeamento de dados e o que o sistema promete | Rascunho da IA sobre números medidos nos experimentos | **Aceitos** pelo professor |
| Assinatura das chamadas internas (`adr/013`, `testes/interno.test.js`, `ferramentas/forjar.js`) | Corrigir os defeitos C1 e C6 | Em 29/11/2026, o professor decidiu corrigir antes da defesa, escolheu a assinatura HMAC e definiu o aceite: chamada interna sem assinatura recebe 401, a porta 8080 responde como antes, e a conferência é um comando pronto. A IA escreveu o teste vermelho, depois o código | **O aceite é do professor**, no pull request |
| Login e tela (`adr/014`, `gateway/jwt.js`, `gateway/public/`, `testes/login.test.js`) | Trazer a tela de outubro para o repositório | Em 03/12/2026, o professor decidiu trazer a tela antes da entrega da Etapa 4. A IA releu o login antigo, achou 3 defeitos e escreveu os testes antes do código novo | **O aceite é do professor**, no pull request |

## O que a IA não decidiu

- O que o produto é, para quem e o que fica de fora.
- A ordem em que as partes entram.
- O que vai a público neste repositório: cada publicação passa pelo aceite do professor.

## Como o resultado é conferido

- **Hoje:** rodando o sistema e a suíte, a cada push: testes de unidade e de contrato (`pass 29`) e testes com o sistema no ar (`pass 117`). Os seis experimentos têm saída real registrada.
- **Antes de cada aceite:** um roteiro de comandos com a saída esperada e um revisor que lê a mudança contra a especificação.

## O que isto ensina para o seu PI

Declarar o uso não diminui a entrega. O que pesa é o que você **conferiu**, o que **rejeitou** e se consegue **explicar** o que entregou na defesa.
