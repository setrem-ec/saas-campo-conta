# Especificação da tela do cadastro (PR 12)

**Status:** escrita em 17/12/2026, junto da implementação, a partir da `especificacao-cadastro.md`. Aguarda o aceite do dono do produto por clique. A tela não é item de nenhuma Etapa e não tem teste automatizado de navegador: o aceite é o roteiro abaixo, rodado e mostrado ao lado do esperado.

## O que a tela faz

A tela de sempre (`/`, duas colunas, cada uma com o próprio login) ganha o cadastro. Tudo passa pelas rotas que já existem; a tela não conhece nenhuma regra nova, e o gateway continua conferindo o papel a cada pedido.

| Quem entrou | O que vê |
|---|---|
| Senha provisória | Só o formulário "Troque a senha provisória". Depois da troca, volta ao login com o usuário preenchido |
| Gestor | O token (agora com o papel), "Associados e cotas" (nome e cota editáveis por linha, e o formulário de novo associado), "Pessoas com acesso" (desativar, reativar, senha nova, criar acesso), e o que o balanceiro vê |
| Balanceiro | O token, as cotas com o nome do associado, o registro de entrega, entregas e taxas, e a nota "o cadastro é do gestor" |

## Regras da tela

- A senha provisória aparece **uma vez**, numa caixa destacada, com o botão "Já anotei". A tela não a guarda.
- O cadastro não se redesenha no ciclo de 2 segundos (apagaria o que a pessoa digita): só depois de uma ação.
- Mensagem de sucesso ou erro na linha logo abaixo do token, com o texto do servidor. Estado vazio dito em palavras ("Nenhum associado ainda").
- Listas longas rolam dentro da caixa. Foco visível em tudo; botões com nome acessível.
- A política de conteúdo do gateway não muda: nenhum `style` em linha, nenhum script de fora.
- O login passa a devolver `papel` e `provisoria`, além do token (campos novos; os antigos não mudam).

## Fora da tela

Abrir cooperativa, desativá-la e dar senha nova a gestor ficam no painel do operador (porta 8081, com o segredo), por `curl`: o painel responde com a política de conteúdo mais fechada e pede o segredo pelo navegador.

## Roteiro de aceite

1. Entrar como `ana`: aparecem o papel `gestor`, os associados e as pessoas.
2. Cadastrar um associado com cota: a mensagem confirma, a linha aparece, e a cota aparece nas barras.
3. Criar o acesso `rita` (balanceiro): a caixa mostra a senha provisória uma vez.
4. Entrar com `rita@alvorada` e a provisória, na outra coluna: só aparece a troca de senha. Trocar e entrar de novo: aparece a visão do balanceiro, sem cadastro.
5. Como `ana`, desativar `rita@alvorada`: no pedido seguinte da `rita`, ela perde o acesso.
6. Baixar a cota de um associado abaixo do entregue: a mensagem de erro mostra o total entregue.
