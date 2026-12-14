# ADR 013 — Chamada interna é assinada

**Status:** aceito em 29/11/2026 · implementado no mesmo dia · escrito no dia da decisão

## Contexto

Os 2 serviços de domínio, produção e cobrança, confiavam em quem os chamasse. Quem alcançasse a rede interna lia as cotas e as taxas de qualquer cooperativa escrevendo um cabeçalho `x-tenant-id` (defeito C6 do ADR 010) e criava taxa em nome de qualquer uma com um evento inventado (defeito C1). Em 29/11/2026, um teste fez isso: um evento forjado de 100.000 kg gerou uma taxa de R$ 5.000,00.

Só o gateway publica porta (ADR 009). A garantia era da rede, não do código. O achado P2 de `../seguranca-enc15.md` prometia a correção para 10/12/2026.

## Decisão

Toda chamada interna que carrega um tenant leva no cabeçalho `x-assinatura` um HMAC-SHA256, em hexadecimal, e o serviço que recebe responde 401 se a assinatura não conferir.

| Quem chama | O que é assinado | Segredo |
|---|---|---|
| gateway → produção e cobrança | o valor de `x-tenant-id` | `SEGREDO_GATEWAY` |
| relay da produção → cobrança | o corpo do evento, como viaja | `SEGREDO_EVENTOS` |

O segredo vem de variável de ambiente e não viaja. Serviço sem o segredo não sobe. Os valores `bancada-gateway` e `bancada-eventos` do `exemplo.env` são de bancada.

**Como conferir,** com o sistema no ar. Os três pedidos voltam com `401`:

```powershell
docker compose run --rm ferramentas node forjar.js
```

## Alternativas descartadas

- **Mandar o segredo no cabeçalho.** Menos código. Mas o segredo viaja em todo pedido, e quem o vir uma vez escreve qualquer evento. Descartada.
- **Confiar só na rede** (a situação anterior). Não custa nada. Mas um contêiner comprometido na mesma rede alcança todos os outros (`../c4.md`). Descartada.
- **TLS com certificado dos dois lados entre os serviços.** Identifica cada serviço. Pede emissão e troca de certificados, que é operação de infraestrutura e assunto de Cloud. Descartada pelo tamanho para a bancada.
- **Token assinado por um serviço de login, repassado até o fim.** É o desenho de um produto real. Depende do login de verdade, que não existe (achado P3). Fica para quando ele existir.

## Consequências

- **Melhora:** o evento forjado e o evento alterado no caminho são recusados, e nada é gravado. O teste `testes/interno.test.js` confere a cada push.
- **Melhora:** escrever `x-tenant-id` deixou de bastar para ler ou gravar dado de uma cooperativa.
- **Piora:** a assinatura do tenant é sempre a mesma para a mesma cooperativa. Quem capturar um pedido interno pode repeti-la. Ela não cobre a rota nem o corpo do `POST /entregas`.
- **Piora:** o segredo é simétrico: quem confere também consegue assinar. Uma cobrança comprometida forjaria evento e tenant.
- **Piora:** as rotas `/lab` e `/interno/fila` seguem sem identidade, junto com o painel (achado P1).
- **Piora:** trocar um segredo pede reiniciar os serviços. Se produção e cobrança ficarem com valores diferentes, os eventos esperam na outbox até os valores baterem.
- **Piora:** quem chama um serviço por dentro, para depurar, precisa calcular a assinatura.

**Histórico:** 07/12/2026: as rotas `/lab` e o painel passaram a pedir o segredo de operador (achado P1 de `../seguranca-enc15.md`); a `/interno/fila` segue sem identidade. O painel segue o padrão deste ADR no segredo (variável de ambiente, valor de bancada no `compose.yaml`, serviço sem o segredo não sobe, comparação em tempo constante), mas o manda no cabeçalho, alternativa que este ADR descartou para a chamada entre serviços: quem chama o painel é uma pessoa, com `curl.exe` ou o navegador, que não calcula assinatura. A decisão deste ADR é a mesma. 14/12/2026: os valores de bancada saíram do `compose.yaml` e foram para o `exemplo.env` (ADR 009).
