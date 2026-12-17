# ADR 019 — Cooperativas e usuários moram num banco próprio, que só o gateway acessa

**Status:** aceito em 14/12/2026 · **implementado em 17/12/2026 (PR 9): banco, login por scrypt e conferência a cada pedido; as rotas de escrita (PRs 10 e 11) ainda não** · medido com o banco no ar, 100 usuários, 17/12: Q6 p95 de 9,8 ms (antes, 13 ms) e Q7 p95 de 2,21 s (antes, 2,2 s) · a especificação está em `../especificacao-cadastro.md`

## Contexto

As cooperativas e os usuários estão escritos em `gateway/server.js`, com a senha em texto (achado P3 de `../seguranca-enc15.md`). Abrir uma cooperativa exige editar o código e reiniciar o gateway. Tirar o acesso de uma que saiu, também (lacuna de `../lgpd.md`). O cadastro precisa de um lugar que mude com o sistema no ar.

Até aqui, o gateway não tem banco, e cada serviço é dono do seu (ADR 003).

## Decisão

Um terceiro PostgreSQL, o `acesso-db`, guarda cooperativas e usuários. Só o gateway conecta nele.

- **Duas conexões, com papéis diferentes,** como no ADR 015. Uma só lê, e alcança todas as cooperativas: serve ao login e à conferência de cada pedido. A outra escreve e obedece à política por linha, com a cooperativa da vez. As rotas do gestor usam a segunda.
- **O operador tem um papel à parte,** usado só pelas rotas da porta 8081: cria e desativa cooperativa.
- **A situação é conferida a cada pedido.** O token diz quem é; o banco diz se ainda pode, e com que papel. O papel não vai no token: mudá-lo vale na hora.
- **A senha é guardada com `scrypt`,** do `node:crypto`, e um sal por usuário. Para um login que não existe, o gateway faz a mesma conta, para o tempo da resposta não contar quem existe. A espera depois de 5 erros ainda conta (ADR 014).
- **O papel é conferido no gateway,** antes de encaminhar, como a cooperativa (ADR 001). O token fixo de bancada tem sempre o papel de balanceiro, qualquer que seja o usuário dele.

## Alternativas descartadas

- **No banco da produção.** Não pede banco novo. Descartada porque o login passaria a depender do serviço da cota, e as duas responsabilidades se misturariam (ADR 003).
- **Um quarto serviço, só de acesso.** Deixa o gateway sem banco. Descartada pelo custo: mais um processo e uma chamada de rede a cada pedido, para um consumidor só.
- **Guardar a situação na memória do gateway.** Evita a consulta a cada pedido, e o produto continua no ar sem o `acesso-db`. Descartada porque uma mudança feita direto no banco, como a do comando de exclusão, não chegaria à memória, e porque dois gateways discordariam.
- **Provedor de identidade externo.** Continua sendo o certo num produto real (P3). Descartada na bancada pelo mesmo motivo do ADR 014.

## Consequências

- **Melhora:** cooperativa nova entra com o sistema no ar, e quem saiu perde o acesso no pedido seguinte.
- **Melhora:** nenhuma senha fica em texto, no código ou no banco. O P3 diminui; falta o provedor.
- **Piora:** o `acesso-db` vira ponto único de falha. Com ele fora do ar, toda rota com token responde 503, inclusive a da balança. Até aqui, só a queda do gateway ou da produção fazia isso.
- **Piora:** cada pedido ganha uma consulta ao banco. O efeito nos cenários Q3, Q6 e Q7 precisa ser medido antes do aceite do PR 9.
- **Piora:** três bancos para subir, acompanhar e copiar.
- **Piora:** a exclusão por cooperativa passa a confirmar em três bancos, sem transação comum. A regra do ADR 017 continua: rodar de novo termina o trabalho.

## Gatilho de revisão

Um segundo gateway, ou a medição mostrar que a consulta a cada pedido piora o Q3 ou o Q6.
