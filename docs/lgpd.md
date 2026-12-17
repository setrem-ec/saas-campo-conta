# Mapeamento LGPD — CampoConta

**Entregável que exemplifica:** Etapa 1, item 1.5 (dados pessoais por tenant, finalidade, primeiro esboço de medidas).

## Papéis

Cada **cooperativa** é a **controladora** dos dados dos seus associados: é ela quem decide coletar e para quê. O **CampoConta** é **operador**: trata os dados em nome de cada cooperativa e não pode usá-los para outra finalidade, nem misturá-los entre cooperativas.

## Dados tratados

| Dado | Onde está | Pessoal? | Finalidade | Base legal provável |
|---|---|---|---|---|
| Nome do associado | `associado` (produção) | **Sim** | Conferir na balança quem entrega | Execução de contrato (entre associado e cooperativa) |
| Código do associado (`A-017`) | `cota`, `entrega`, `taxa`, `outbox` | **Sim**: identifica o produtor dentro da cooperativa, que sabe quem é | Contar a entrega na cota e cobrar a taxa | Execução de contrato (entre associado e cooperativa) |
| Peso entregue por safra | `cota` (acumulado), `entrega`, `taxa`, `outbox` | Sim, quando ligado ao código: revela produção e renda do associado | Idem | Idem |
| Valor da taxa | `taxa` | Sim, ligado ao código | Cobrança | Idem |
| Usuário do sistema (`ana`, `beto`, `carla`) | Banco de acesso (`acesso-db`), com a senha em scrypt e sal por usuário; o JWT leva o usuário e a cooperativa, sem cifra | Sim | Identificar quem chama. Hoje o usuário viaja num cabeçalho e **não é gravado**: o sistema ainda não permite saber quem registrou cada entrega | Legítimo interesse da cooperativa (rastreabilidade) |

O sistema guarda o **nome** do associado (tabela `associado`, no banco da produção), desde o PR 8 do cadastro: ele serve a conferir na balança quem está entregando (base legal: execução do contrato entre associado e cooperativa). O nome fica só ali: não vai ao evento, à cobrança, ao log nem às respostas de `/cotas` e `/entregas`. **CPF e endereço continuam fora.** A exclusão por cooperativa apaga o nome junto. Lacuna declarada: não há como apagar um associado só; o gestor corrige o nome, e a exclusão é da cooperativa inteira.

## Medidas existentes

- Isolamento por tenant em duas camadas em `cota`, `entrega` e `taxa` (ADR 002).
- O tenant nasce no gateway; o cliente não consegue se passar por outra cooperativa (ADR 001).
- Pedido de dado alheio responde "não encontrado", sem confirmar que o dado existe (cenário Q2 em `atributos-qualidade.md`).
- Bancos e serviços fora do alcance de fora; só o gateway publica porta, e só na própria máquina (ADR 009).
- Produção e cobrança recusam o tenant e o evento que não vierem assinados (ADR 013, desde 29/11/2026).
- A `outbox` tem a mesma política por linha da `cota` e da `entrega`. Só o relay, com papel próprio no banco, lê os eventos de todas as cooperativas (ADR 015, desde 07/12/2026). O evento que a cobrança recusa fica guardado nela, como os entregues, e sai na exclusão da cooperativa; o painel e o log mostram o motivo, nunca o código do associado nem o peso (ADR 018).
- Exclusão dos dados da cooperativa que encerrou o contrato, por comando de operador (seção abaixo, desde 07/12/2026).

## Exclusão por cooperativa

Quando a cooperativa encerra o contrato, os dados dela são apagados **30 dias depois do encerramento** (decisão do dono do produto, 07/12/2026). Não há rotina automática nem rota HTTP: quem apaga é o operador, com um comando, na raiz do repositório e com o sistema no ar:

```powershell
docker compose run --rm ferramentas node excluir-cooperativa.js <cooperativa> --encerramento AAAA-MM-DD
```

- **O que apaga:** tudo da cooperativa, nos três bancos. Associados, cotas, entregas e eventos (`outbox`) no banco da produção; taxas e eventos processados no banco da cobrança; usuários e a própria cooperativa no banco de acesso.
- **Como confirma:** o comando pede o identificador da cooperativa, o mesmo do primeiro argumento (por exemplo, `burica`, sem acento), e só segue se ele conferir. `Buricá`, como aparece na tela, é recusado. A decisão está no ADR 017.
- **Quando recusa, sem apagar nada:** antes de 30 dias da data de encerramento (no 30º dia, já apaga; a conta usa a data de hoje em UTC), com a data inválida, quando a cooperativa ainda está ativa (primeiro se desativa, depois se apaga), quando não há dado da cooperativa em nenhum dos três bancos (identificador errado, ou dados já apagados) e com o identificador que não confere na confirmação.
- **Com que permissão:** o papel `operador_exclusao`, que só lê e apaga. A política por linha vale para ele: o banco só deixa apagar a cooperativa da vez, nas cinco tabelas (a `evento_processado` entrou em 12/12/2026).
- **Teste:** `testes/exclusao.test.js` cria uma cooperativa só de teste, confere as recusas, a exclusão nos três bancos, a recusa de cooperativa ativa, a sobra de uma exclusão pela metade e que a Alvorada e a Buricá ficam intactas.

Limites:

- O comando não tira o acesso da cooperativa: o usuário e o token dela continuam no código do gateway. Uma entrega registrada depois da exclusão volta a criar dado.
- Os três bancos não cabem numa transação só. Se o comando falhar no meio, rodar de novo termina o trabalho.

## Lacunas conhecidas

- **O encerramento de um tenant (offboarding, Encontro 06) é só a exclusão:** tirar o acesso da cooperativa ao gateway ainda pede editar o código.
- **Não há registro de quem acessou o quê** além dos logs de requisição.
- A mensagem de erro do banco vai inteira para quem chamou, e pode expor estrutura interna.
