# Especificação do cadastro

**Status:** aceita pelo dono do produto em 14/12/2026. **Implementada em 17/12/2026, nos PRs 8 a 11 (#28 a #31); a tela é o PR 12, em `especificacao-tela-cadastro.md`.** O que o sistema faz hoje está em `especificacao.md`. A decisão de arquitetura está no ADR 019.

## Problema

Hoje, criar uma cooperativa, um usuário, um associado ou uma cota exige editar arquivo e recriar o banco. Cada cooperativa tem um usuário só, e quem entra faz tudo: quem opera a balança poderia aumentar a cota que a própria balança confere.

## Solução

O operador do CampoConta abre a cooperativa e recebe o acesso do primeiro gestor. O gestor cadastra as pessoas, os associados e as cotas da cooperativa dele. O balanceiro continua registrando entregas, e não cadastra. Tudo sem editar arquivo e sem recriar o banco.

## Quem faz o quê

| Ação | Operador | Gestor | Balanceiro |
|---|---|---|---|
| Abrir, desativar e reativar cooperativa | sim | não | não |
| Dar nova senha provisória a um gestor | sim | sim, na cooperativa dele | não |
| Cadastrar e desativar usuários | não | sim, na cooperativa dele | não |
| Cadastrar associado e cota | não | sim | não |
| Registrar entrega | não | sim | sim |
| Ver cotas, entregas, taxas, relatório e associados | não | sim | sim |
| Trocar a própria senha | não se aplica | sim | sim |

## Histórias de usuário

**Gestor da cooperativa**

1. Como gestor, quero cadastrar um associado com código e nome, para que ele possa entregar a safra.
2. Como gestor, quero definir e mudar a cota de um associado numa safra, para refletir o combinado.
3. Como gestor, quero ser impedido de baixar a cota para menos do que já foi entregue, para o saldo nunca ficar negativo.
4. Como gestor, quero criar o acesso de um balanceiro sem ficar sabendo a senha definitiva dele.
5. Como gestor, quero desativar quem saiu, e que o acesso caia na hora.

**Balanceiro**

6. Como balanceiro, quero criar a minha própria senha no primeiro acesso.
7. Como balanceiro, quero uma mensagem clara quando tento cadastrar, para saber que isso é com o gestor.

**Dono do produto, como operador**

8. Como operador, quero abrir uma cooperativa com o sistema no ar, sem afetar as outras.
9. Como operador, quero desativar uma cooperativa que encerrou o contrato, para ela parar de entrar antes da exclusão dos dados.

**Cooperativa, como tenant**

10. Como cooperativa, quero que nenhuma outra veja nem altere meus usuários, associados e cotas.

## Parte 1: associado e cota

Rotas na porta 8080, atendidas pela produção, que já é dona da cota.

| Rota | Quem | Sucesso | Erros próprios |
|---|---|---|---|
| `GET /associados` | gestor e balanceiro | código e nome dos associados da cooperativa | — |
| `POST /associados` (`codigo`, `nome`) | gestor | 201 | 409 código já cadastrado nesta cooperativa · 422 código ou nome inválido |
| `PUT /associados/<codigo>` (`nome`) | gestor | 200, com o nome corrigido | 404 associado não existe nesta cooperativa · 422 nome inválido |
| `PUT /cotas/<codigo>/<safra>` (`limite_kg`) | gestor | 201 se criou a cota, 200 se mudou | 404 associado não existe · 422 limite inválido, ou menor do que já foi entregue |

Regras:
- **A cota nunca fica menor do que o entregue.** Com 1.200 kg entregues, baixar para 1.000 kg recebe 422, e a resposta diz `1200`. Baixar para exatamente 1.200 kg vale, e trava novas entregas. A regra mora em `producao/cota.js`, junto da outra.
- **Entrega e mudança de cota ao mesmo tempo não furam a regra:** as duas travam a mesma linha do banco, como a entrega já faz.
- Código: de 1 a 20 letras, números e hífen. Nome: de 1 a 100 caracteres. Safra: quatro algarismos. Cota: inteiro, de 1 a 1.000.000.000 kg. O teto evita, pela porta do produto, o caso da dívida D19.
- **O nome fica só na tabela de associados.** Não vai para o evento, para a cobrança, para o log nem para as respostas de `/cotas` e `/entregas`, que continuam iguais.
- Quem não é gestor recebe 403, com o papel que a rota pede.

## Parte 2: cooperativa e usuário

Cooperativas e usuários saem do código do gateway e vão para um banco próprio, que só o gateway acessa (ADR 019).

**Na porta 8080:**

| Rota | Quem | Sucesso | Erros próprios |
|---|---|---|---|
| `POST /senha` (`atual`, `nova`) | todos | 200 | 401 senha atual errada, e conta como erro de login · 422 nova senha com menos de 10 caracteres, ou igual à atual |
| `GET /usuarios` | gestor | login, papel e situação, nunca a senha | — |
| `POST /usuarios` (`nome`, `papel`) | gestor | 201, com o login e a senha provisória | 409 login já existe nesta cooperativa · 422 nome ou papel inválido |
| `POST /usuarios/<login>/senha` | gestor | 200, com uma senha provisória nova | 404 não é desta cooperativa |
| `POST /usuarios/<login>/situacao` (`ativo`) | gestor | 200 | 404 não é desta cooperativa · 422 é o último gestor ativo |

**Na porta 8081, com o segredo de operador:**

| Rota | Sucesso | Erros próprios |
|---|---|---|
| `GET /cooperativas` | identificador, nome e situação | — |
| `POST /cooperativas` (`id`, `nome`, `gestor`) | 201, com o login e a senha provisória do primeiro gestor | 409 identificador já existe · 422 identificador ou nome inválido |
| `POST /cooperativas/<id>/situacao` (`ativa`) | 200 | 404 não existe |
| `POST /cooperativas/<id>/gestores/<login>/senha` | 200, com uma senha provisória nova | 404 não existe, ou não é gestor dela |

Regras:
- **O login novo leva a cooperativa no nome:** `maria@pioneira`. Duas cooperativas podem ter a sua `maria`, e ninguém descobre, ao cadastrar, que um nome já existe em outra. `ana` e `beto`, os de exemplo, ficam como estão.
- **A senha provisória aparece uma vez, na resposta do cadastro,** e nunca no log. Quem entra com ela só consegue trocá-la: qualquer outra rota responde 403 e diz para trocar a senha.
- **Senha guardada nunca em texto:** o banco guarda só o resultado de uma conta lenta, com um sal por usuário (`scrypt`, do próprio Node).
- **Desativar vale no pedido seguinte,** mesmo com o token ainda no prazo. O gateway confere a situação do usuário e da cooperativa a cada pedido.
- **Quem está desativado recebe 403** com a senha certa ou com um token válido. Com a senha errada, recebe 401, como todos.
- **Desativar a cooperativa não perde nada:** as entregas já registradas continuam virando taxa, e reativar devolve tudo.
- **O limite de senha errada continua** por usuário, e vale também para os usuários novos e para a rota `POST /senha`.
- Identificador da cooperativa: de 3 a 30 letras minúsculas, números e hífen, começando por letra.
- **Se o banco de acesso cair, ninguém entra nem registra:** toda rota com token responde 503. É o preço de a desativação valer na hora.

**Exclusão dos dados (ADR 017).** O comando passa a alcançar os três bancos e apaga também associados, usuários e a própria cooperativa. Passa a recusar cooperativa que ainda está ativa: primeiro se desativa, depois se apaga (decisão do dono do produto, 14/12/2026). O prazo de 30 dias não muda.

## O que não muda

- As respostas das rotas de hoje, os comandos da demo e os seis experimentos.
- `tok-alvorada` e `tok-burica` continuam valendo para as duas cooperativas de exemplo, **só para consultar e registrar entrega** (decisão do dono do produto, 14/12/2026). Eles não vencem e estão no `README.md`: não cadastram nem trocam senha. É o que a demo, os experimentos e os scripts de carga usam. Cooperativa nova só entra por login.
- `ana` e `beto` viram gestores quando entram por login, porque hoje fazem tudo. O mesmo usuário pode mais pelo login do que pelo token fixo.
- A conferência do papel fica no gateway, como a da cooperativa. Os serviços de dentro confiam nele (ADR 013).

## LGPD: uma decisão anterior muda

O `lgpd.md` diz hoje: "O sistema **não** guarda nome, CPF ou endereço do associado. [...] É uma decisão de minimização: o que não está aqui não vaza daqui." **Guardar o nome revoga a primeira parte.** CPF e endereço continuam fora.

Quando o código desta especificação entrar:
- o nome entra no mapa de dados, com a finalidade (conferir na balança quem está entregando) e a base legal (execução do contrato entre associado e cooperativa);
- o usuário do sistema passa a ser gravado, com papel e situação;
- a exclusão por cooperativa apaga os dois;
- fica declarada a lacuna: **não há como apagar um associado só.** O gestor corrige o nome; a exclusão é da cooperativa inteira.

## Critérios de aceite

Cada critério vira teste antes do código.

**Parte 1**

1. Um gestor cadastra um associado e uma cota, registra uma entrega para ele e vê a taxa, sem editar arquivo e sem recriar o banco.
2. O balanceiro e o token fixo recebem 403 nas três rotas de escrita da parte 1, e nada muda no banco.
3. Cota menor do que o entregue recebe 422, com o total entregue. Igual ao entregue vale.
4. Uma entrega e uma redução de cota simultâneas nunca deixam o entregue acima da cota.
5. O gestor da Buricá não vê nem altera associado ou cota da Alvorada, nem com o filtro do código desligado.
6. O mesmo código de associado pode existir em duas cooperativas, com nomes diferentes.
7. O nome do associado não aparece no evento, no banco da cobrança nem no log.

**Parte 2**

8. O operador abre uma cooperativa com o sistema no ar. O primeiro gestor entra, troca a senha, cadastra um balanceiro, um associado e uma cota, registra uma entrega e não vê nada das outras.
9. Com a senha provisória, toda rota menos a de troca responde 403. Depois da troca, a provisória não entra mais.
10. Nenhuma senha aparece no banco, no log nem em resposta, salvo a provisória, uma vez, para quem a criou.
11. O usuário desativado perde o acesso no pedido seguinte, com o token ainda no prazo. A cooperativa desativada, também, para todos os usuários e para o token fixo.
12. O gestor não desativa o último gestor ativo da cooperativa.
13. O gestor da Buricá recebe 404 ao mexer num usuário da Alvorada, sem saber se ele existe.
14. Com senha errada, o login demora o mesmo para usuário que existe e que não existe, dentro da variação normal.
15. O comando de exclusão recusa cooperativa ativa e apaga a desativada nos três bancos. As outras ficam intactas.
16. A suíte que existe continua verde. Só muda o teste que monta dado direto no banco, para criar também o associado, o usuário e a cooperativa.

## Em que ordem

| PR | O que entrega | Muda o banco? | Linhas, estimativa |
|---|---|---|---|
| 8 | Papéis, associado e cota (critérios 1 a 7) | sim, o da produção | 95 |
| 9 | Banco de acesso, senha protegida, `ana` e `beto` fora do código. Nada muda para quem usa | sim, banco novo | 100 |
| 10 | Abrir cooperativa, senha provisória e troca (9, 10 e 14; o 8, menos o balanceiro) | não | 80 |
| 11 | Usuários da cooperativa, desativação e exclusão nos três bancos (8 inteiro, 11 a 13, 15) | não | 80 |
| 12 | Tela do cadastro, com especificação própria | não | fora do teto |

**O teto de linhas:** o produto tem 954, e o teto era 1.000. O cadastro soma cerca de 355, e o total vai a cerca de 1.310. **O teto passa a 1.400,** decisão do dono do produto no aceite. A estimativa é de quem escreveu, sem medição: se um PR passar dela em mais de um terço, o trabalho para e o dono do produto decide.

## Limites que continuam

- **A senha de `ana` e `beto` também está no `README.md`.** Quem o leu entra como gestor das duas cooperativas de exemplo. Limitar o token fixo tira o atalho sem prazo, e não isso. O sistema só escuta na própria máquina (ADR 009); quem o publicar precisa antes trocar as duas senhas.
- **O login ainda revela quem existe.** Depois de 5 senhas erradas, só o usuário que existe recebe 429 (ADR 014). O critério 14 cobre o tempo da resposta, não esse caso. O 403 de quem está desativado também confirma que a senha estava certa.

## Fora de escopo

- Tela (PR 12) e recuperação de senha por e-mail.
- Nome, telefone ou e-mail de usuário, e CPF ou endereço de associado.
- Apagar ou desativar um associado só, e apagar um usuário.
- Derrubar os outros acessos abertos quando a pessoa troca a própria senha: eles duram até 1 hora.
- Provedor de identidade externo (achado P3) e mais de um gateway ao mesmo tempo (ADR 012).
- Registro de quem registrou cada entrega. O dado passa a ser possível; a decisão é outra.

## Escolhas confirmadas no aceite

Foram propostas por quem escreveu e confirmadas pelo dono do produto em 14/12/2026.

1. O balanceiro vê o nome do associado.
2. O login novo leva a cooperativa no nome, como `maria@pioneira`.
3. `ana` e `beto` viram gestores quando entram por login.
4. A senha nova tem 10 caracteres ou mais.
5. O banco de acesso fora do ar para o produto inteiro, para a desativação valer na hora.
6. O teto sobe para 1.400 linhas.
