# Fila de ações

`GET /api/v1/growth/queue` (`server/actionQueue.ts`). Tela: Ações de Growth. Substitui `GET /growth/opportunities`, que comparava
todo produto com o mesmo corte de 1,5% de conversão. Grão: uma ação por produto, anúncio, campanha ou marca.

## A régua

`value` = **custo de esperar 14 dias** (`waiting_cost_14d`), em resultado e não em faturamento: assim uma ação que traz venda e
outra que corta prejuízo cabem na mesma ordem.

| `basis` da fila | Quando | Taxa sobre a venda |
|---|---|---|
| `margem` | custo e imposto conhecidos em 50% ou mais da venda de 90 dias | margem do produto; sem custo dele, a média da conta (`media`) |
| `repasse` | abaixo disso | o que entra do Mercado Livre depois de tarifas e frete, sem descontar o produto |

A fila usa uma base só. Prejuízo já calculado com o custo do próprio item continua em `margem`. `bound`: `ate` (teto), `perto`
(estimativa) ou `pelo_menos` (piso). Os valores **não se somam**. Ações abaixo de R$ 20 ficam fora e são contadas em `small`.
Ação sem estimativa fica depois das outras, por dinheiro envolvido, com o motivo em `value_note`.

## De onde vem cada ação

| `kind` | Entra quando | Valor |
|---|---|---|
| `estoque` | acaba antes de prazo + 14 dias | dias a mais sem vender por adiar a compra × venda por dia × taxa |
| `parado` | alerta de `stock_risk.md`; com estoque zerado vale a ação de repor | venda de antes × taxa |
| `campanha` | ajuste da vez no Plano de ajustes | aumento: venda a mais × taxa − gasto a mais; corte: prejuízo que ele segura; meta de ROAS: sem valor até haver mudança medida |
| `anuncio` | gasto maior que a margem dos pedidos, mesmo no limite superior de 95% (Poisson) | perda mínima, levada a 14 dias |
| `margem` | produto com custo informado que perde antes dos Ads, 3 unidades ou mais em 28 dias | a perda |
| `problema` | taxa de problemas acima da conta com chance de acaso abaixo de 1% | vendas perdidas além do normal × taxa |
| `verba` | anúncio que já vende sem Ads, com vantagem confirmada nos dois testes de `brand_allocation.md` | verba movida × ROAS da marca × vantagem mínima × taxa |

O aumento de orçamento é limitado às impressões que a campanha perde por orçamento: acima disso não há onde gastar.

## Registrar

- `POST /growth/queue/decisions` `{key, state, day, note, to}`. `feita`: sai da fila até a medição. `dispensada`: volta em 28 dias se
  continuar. Mudança de campanha é gravada no Plano de ajustes, que já a mede. `DELETE /growth/queue/decisions/{id}` desfaz.
- **Medição:** 14 dias depois contra 14 antes, multiplicando o antes pelo que o resto da conta variou. Menos de 10 unidades ou mudança
  dentro da oscilação: `inconclusivo`. Reposição começa a contar depois do prazo de entrega.
- Arquivo `data/action-queue.json` (`ACTION_QUEUE_FILE`), fora do Git. Só acrescenta. Nada é escrito no Mercado Livre.

## Regras da pessoa

`POST /growth/rules` `{metric, limit, campaign}` e `DELETE /growth/rules/{id}`. `metric`: `roas_min`, `order_cost_max`,
`budget_use_max`, `spend_max`. Conferidas nos últimos 14 dias a cada leitura; `history` diz quantas vezes teriam disparado nos ciclos
anteriores, para o limite não virar ruído. A regra avisa; o que fazer continua vindo do Plano de ajustes.
`budget_use_max` nos ciclos passados usa o orçamento do último relatório, porque o histórico não vem na exportação.

## O que a fila não faz

Não mostra quais anúncios perderam visita ou conversão: isso pede Desempenho das publicações em mais de um período.
Não prevê data comercial: o ritmo é o dos últimos 28 dias, com aviso quando houve uma.
