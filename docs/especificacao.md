# Especificação do CampoConta (o sistema como está)

**Especificação escrita depois do código** (12/10/2026), para dizer o que a versão de 10/10 promete. É o ponto de partida do desenvolvimento orientado por especificação: cada mudança futura começa por uma especificação nova, no mesmo formato, antes do código. Onde o código não cumpre o que está aqui, o registro está em `adr/010-defeitos-conhecidos-nao-corrigidos-agora.md`. As decisões citadas abaixo estão justificadas nos ADRs (`adr/`).

## Problema

Uma cooperativa agrícola precisa registrar o que cada associado entrega, sem deixar passar da cota, e cobrar uma taxa administrativa por entrega. Várias cooperativas usam o mesmo sistema e nenhuma pode ver nada das outras. Na safra, a balança não pode parar porque a cobrança parou, e o fechamento de uma cooperativa grande não pode travar as pequenas.

## Solução

Um produto com uma porta só. Quem chama se identifica com um token; o sistema descobre a cooperativa a partir dele e, dali em diante, tudo o que aquele pedido toca pertence àquela cooperativa. Registrar a entrega é imediato. A taxa aparece instantes depois, e continua aparecendo mesmo que a cobrança tenha ficado fora do ar no meio.

## Histórias de usuário

**Balanceiro**

1. Como balanceiro, quero registrar a entrega de um associado informando código e peso, para que ela conte na cota dele.
2. Como balanceiro, quero ser impedido de registrar uma entrega que ultrapasse a cota, para não aceitar produto além do combinado.
3. Como balanceiro, quero uma mensagem clara quando o associado não tem cota na safra, para saber que o problema é de cadastro.
4. Como balanceiro, quero registrar entregas mesmo com a cobrança fora do ar, para a fila da balança não parar.
5. Como balanceiro, quero consultar as entregas já registradas da minha cooperativa, para conferir o dia.

**Gestor da cooperativa**

6. Como gestor, quero ver as cotas e o quanto cada associado já entregou, para acompanhar a safra.
7. Como gestor, quero ver as taxas geradas e o total, para saber quanto a cooperativa tem a receber.
8. Como gestor, quero um relatório com cotas e taxas juntas, para não consultar dois lugares.
9. Como gestor, quero que esse relatório saia mesmo sem a parte da cobrança, avisando o que faltou, para não ficar sem nada.
10. Como gestor, quero que cada entrega gere exatamente uma taxa, para não cobrar o associado duas vezes.
11. Como gestor, quero que nenhuma entrega fique sem taxa, para não perder receita.

**Cooperativa, como tenant**

12. Como cooperativa, quero que nenhuma outra veja minhas cotas, entregas ou taxas, para proteger dado comercial e dado de associado.
13. Como cooperativa, quero que pedir o identificador de uma entrega alheia devolva "não encontrada", para que ninguém descubra nem que ela existe.
14. Como cooperativa, quero que o isolamento não dependa de cada programador lembrar de um filtro, para estar protegida de um erro de código.
15. Como cooperativa, quero que o uso pesado de outra não deixe o meu sistema lento, para trabalhar na safra.

**Dono do produto**

16. Como dono do produto, quero que cada cooperativa tenha um teto de pedidos simultâneos, para que nenhuma monopolize o sistema.
17. Como dono do produto, quero que quem passa do teto espere a vez numa fila, e só seja recusado se a espera passar de 5 s, com uma resposta que sugira tentar de novo em 1 s. *(Mudou em 12/11/2026, ADR 012: antes, a recusa era na hora.)*
18. Como dono do produto, quero que o mundo de fora só alcance o gateway, para ter um lugar só onde decidir quem é quem.
19. Como dono do produto, quero que cada pedido carregue um identificador nos logs dos três serviços, para seguir um problema de ponta a ponta. *(Hoje falta no caminho do evento: a cobrança registra o identificador no `GET /taxas`, mas não ao processar o evento. Defeito C14, ADR 010.)*

**Professor e aluno, no laboratório**

20. Como professor, quero desligar o filtro da aplicação, para mostrar que a trava do banco segura.
21. Como professor, quero entregar o mesmo evento duas vezes, para mostrar o que a idempotência evita.
22. Como professor, quero desligar a idempotência, para mostrar a taxa em dobro.
23. Como professor, quero desligar o limite por tenant, para mostrar o vizinho barulhento.
24. Como professor, quero ver quantos eventos esperam entrega, para mostrar a fila enchendo e esvaziando.
25. Como aluno, quero subir tudo com um comando e sem instalar nada além do Docker, para explorar em casa. *(Mudou em 14/12/2026: na primeira vez, um comando antes, que copia os segredos de bancada.)*
26. Como aluno, quero voltar aos dados de exemplo com um comando, para repetir um experimento do zero.

## Decisões de implementação

- **Três processos, dois bancos.** Gateway, produção e cobrança; produção e cobrança têm cada uma o seu PostgreSQL. O gateway não tem banco.
- **O tenant nasce no gateway.** O token é trocado pelo tenant, e o gateway monta do zero os cabeçalhos que seguem para dentro. O que o cliente mandou é ignorado.
- **Dentro, o tenant viaja de duas formas:** em cabeçalho, nas chamadas síncronas; dentro do próprio evento, na comunicação assíncrona, porque ali não há pedido de usuário.
- **Isolamento em duas camadas.** A aplicação filtra por tenant; o banco aplica uma política por linha que consulta o tenant declarado no início de cada transação. O serviço conecta com um papel que não é dono das tabelas.
- **Evento na mesma transação da entrega** (outbox). Um laço dentro da produção entrega os eventos pendentes, em ordem, com recuo crescente quando a cobrança não responde. A entrega é "pelo menos uma vez".
- **O evento que a cobrança recusa não para a fila** (ADR 018, desde 13/12/2026). Se o defeito é do evento, o laço o separa, com data e motivo, e segue com os outros. Se a falha é outra, ele espera e tenta de novo. Não há reenvio do evento separado: a entrega dele fica sem taxa até alguém agir (dívida D18).
- **Consumidor idempotente.** A cobrança registra o identificador de cada evento processado; a chave primária impede o segundo processamento.
- **Limite por tenant no gateway, com fila:** um teto de pedidos em andamento por tenant, em duas faixas: 40 nas rotas comuns e 8 no relatório pesado. O excedente espera numa fila do próprio tenant (80 e 64 lugares). Só é recusado com a fila cheia ou depois de 5 s de espera (ADR 012, que substitui o 008).
- **Composição no gateway** para o relatório, com prazo por chamada e resposta parcial.
- **Chaves de laboratório** em uma porta separada da do produto.

### Contrato das rotas do produto

Toda rota, exceto `/saude`, `POST /login` e os três arquivos da tela (`/`, `/app.js`, `/estilo.css`), exige token: sem token válido, responde 401. Token assinado para uma cooperativa que o gateway não conhece não é válido. Toda rota com token responde 429, com o cabeçalho `Retry-After: 1`, quando a fila do tenant está cheia ou a espera passa de 5 s. Toda rota encaminhada a um serviço responde 503 se ele não responde. A coluna de erros lista só os erros próprios de cada rota.

| Rota | Resposta de sucesso | Erros próprios |
|---|---|---|
| `GET /saude` | o gateway está no ar; não pede token | — |
| `POST /login` | troca usuário e senha, no corpo em JSON, por um JWT de 1 hora | 401 usuário ou senha inválidos, também para corpo vazio ou que não é JSON · 413 corpo sem tamanho declarado ou com mais de 1.000 bytes · 429 depois de 5 senhas erradas seguidas do mesmo usuário, por 1 minuto, até com a senha certa: `espere_s` no corpo e `Retry-After` no cabeçalho dizem quantos segundos faltam |
| `GET /eu` | tenant e usuário do token | — |
| `GET /cotas` | cotas do tenant | — |
| `GET /entregas` | entregas do tenant | — |
| `GET /entregas/<id>` | a entrega, se for do tenant | 404 se não existe **ou** é de outro tenant |
| `POST /entregas` | 201 com identificadores da entrega e do evento, e o saldo da cota | 404 sem cota; 422 acima da cota |
| `GET /taxas` | taxas do tenant e o total | — |
| `GET /relatorio` | cotas e taxas; a parte indisponível vem marcada | — |
| `GET /relatorio-pesado` | resposta lenta de propósito (cerca de 0,5 s); existe para o experimento 6 e para o teste de carga | — |

### Contrato do evento `EntregaRegistrada`

| Campo | Sentido |
|---|---|
| `id` | Identificador único do evento. É a chave da idempotência |
| `tipo` | `EntregaRegistrada` |
| `tenant_id` | A cooperativa dona da entrega |
| `payload.entrega_id` | A entrega que originou o evento |
| `payload.associado`, `payload.safra`, `payload.kg` | O que a cobrança precisa para calcular e registrar a taxa |

Desde 06/12/2026, o teste de contrato (`cobranca/testes/contrato-evento.test.js`) confere esses campos, menos `payload.safra`: ele viaja no evento, mas a cobrança não o grava. Sem um dos outros, a cobrança recusa o evento e diz qual campo falta.

O que a cobrança responde a um evento, na rota interna `POST /eventos`, e o que a produção faz:

| Resposta | Quando | O que a produção faz |
|---|---|---|
| 200 | a taxa foi gerada, ou o evento já tinha sido processado | marca como entregue |
| 422 | evento assinado, mas fora do contrato; `erro` diz qual campo | separa o evento, com data e motivo, e segue |
| 401 | assinatura ausente ou inválida | espera e tenta de novo; o motivo vai ao log |
| 500, ou sem resposta | falha da própria cobrança: banco, queda, lentidão | espera e tenta de novo |

### O que o `/fila` do painel mostra

`GET /fila`, na porta 8081, responde `{"pendentes":N}`: os eventos que esperam entrega. Quando há evento recusado, a resposta ganha `recusados`, com a quantidade, e `motivos`, com a quantidade por motivo. O recusado não conta como pendente, e o conteúdo do evento não aparece.

## Decisões de teste

A suíte roda a cada push (ADR 011), em dois andares:
- **Unidade:** a regra da cota, a regra da taxa e o contrato do evento entre produção e cobrança, sem banco e sem rede (`pass 29`).
- **Com o sistema no ar:** quatorze arquivos, um por pergunta, de isolamento a segredos (`pass 203`). A lista está no `README.md`, em "Rodar os testes".

O primeiro teste automatizado foi o de isolamento entre tenants (`testes/isolamento.test.js`), em 12/11/2026. Até então, tudo era conferido pelo roteiro dos seis experimentos, executado à mão em 10/10. O que falta testar está em `plano-de-testes.md`.

## Fora de escopo

Login de verdade (há um login de bancada, ADR 014); cadastro de cooperativa, associado ou cota pela API; os contextos Associados e Relatórios; broker de mensagens; o teste do filtro do código sozinho, com a política do banco desligada; Kubernetes; cobrança real (boleto, pagamento).

## Notas

- A regra "entrega não ultrapassa a cota" é a única regra de negócio do núcleo e não tem experimento. Vale um sétimo, curto.
- O sistema não tem como criar um tenant sem editar arquivo e recriar o banco.
