# ADR 017 — Os dados da cooperativa que sai são apagados por comando de operador, 30 dias depois do contrato

**Status:** aceito em 07/12/2026 · implementado no mesmo dia · texto escrito em 10/12/2026, depois de um parecer de arquitetura apontar que a decisão não tinha ADR. As alternativas descartadas foram reconstruídas nesse dia, como as dos ADRs 001 a 010 (`README.md`, "Uma confissão")

## Contexto

O CampoConta é **operador** dos dados das cooperativas, e cada cooperativa é a controladora (`../lgpd.md`). Quando o contrato acaba, o operador não tem mais finalidade para guardar o código do associado, o peso entregue e a taxa. Até 07/12/2026, nada apagava esses dados: o encerramento de um tenant só existia no Encontro 06, no papel.

Os dados de uma cooperativa estão em dois bancos (ADR 003): cotas, entregas e eventos na produção; taxas e eventos processados na cobrança. Os dois não cabem numa transação só.

## Decisão

Os dados da cooperativa que encerrou o contrato são apagados nos dois bancos, **30 dias depois do encerramento**, por um comando que o operador roda (`ferramentas/excluir-cooperativa.js`). O comando recusa antes do prazo, com data inválida, quando não há dado da cooperativa em nenhum dos dois bancos e sem a confirmação, que é o identificador da cooperativa (`burica`), o mesmo do primeiro argumento. Ele conecta com o papel `operador_exclusao`, que só lê e apaga, sob a política por linha da cooperativa da vez.

**Como conferir,** com o sistema no ar:

```
node --test testes/exclusao.test.js
```

O teste cria uma cooperativa só de teste, confere as recusas, apaga e confere que a Alvorada e a Buricá ficam intactas. O passo a passo à mão está em `../lgpd.md`, seção "Exclusão por cooperativa".

## Alternativas descartadas

- **Anonimizar em vez de apagar.** Guardaria os números para estatística, trocando o código do associado em cada linha. Mas o produto não tem uso para o dado de quem saiu, nem anonimizado, e o operador não tem finalidade para guardá-lo. Descartada.
- **Rotina automática no dia 30.** Ninguém precisaria lembrar. Mas o sistema não tem registro de contrato: a data de encerramento seria digitada de qualquer jeito, e um erro apagaria sem ninguém olhar. Descartada.
- **Rota HTTP de exclusão.** Daria tela e log de requisição. Mas uma rota que apaga uma cooperativa inteira, publicada na porta do produto, é o alvo mais caro do sistema. Descartada.
- **Apagar no dia do encerramento.** Sem prazo, não sobra intervalo entre o fim do contrato e a perda do dado. O prazo de 30 dias é decisão do dono do produto (07/12/2026). Descartada.
- **Confirmar pelo nome com acento (`Buricá`).** É o que a pessoa vê na tela. Mas exigiria um cadastro de nomes que o sistema não tem, e o identificador já é o que o operador digitou no comando. Descartada em 10/12/2026.

## Consequências

- **Melhora:** o dado de quem saiu deixa de existir nos dois bancos, e o banco impede o comando de apagar linha de outra cooperativa. Desde 12/12/2026, isso vale também para a `evento_processado`.
- **Melhora:** quatro recusas antes de apagar (data, prazo, cooperativa sem dado e confirmação), cada uma com teste.
- **Piora:** depende de uma pessoa lembrar e rodar o comando, e a data de encerramento é digitada.
- **Piora:** sem transação única, uma falha no meio deixa a exclusão pela metade. A cobrança confirma primeiro; rodar de novo termina o trabalho.
- **Piora:** o comando não tira o acesso. O usuário e o token da cooperativa continuam no gateway (`../lgpd.md`, "Limites").
- **Fica aberto:** a dívida D8 de `../dividas.md`: um evento que ainda está na fila quando o comando roda.

**Histórico:** 12/12/2026: cooperativa sem dado passou a ser recusada, a pergunta passou a dizer "identificador", e a `evento_processado` ganhou a cooperativa na linha (D6, D7 e D9).
