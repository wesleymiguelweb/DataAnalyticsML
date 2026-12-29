# Estoque, ruptura e anúncio que parou

`GET /api/v1/management/stock-risk` (`server/stock.ts`). Tela: Estoque e ruptura. Grão: SKU vendido nos últimos 28 dias.

## De onde vem o estoque

1. **Informado à mão** na tela, um a um ou colado da planilha (SKU e quantidade).
2. Cadastro do ERP importado.
3. Relatório Top vendas.

Vale a contagem mais nova. No mesmo dia, o relatório vale mais que o digitado: o digitado completa, não sobrescreve. Contagem com mais
de 30 dias deixa de valer. A cada importação de vendas, `stock_now` = contagem − unidades vendidas depois dela. **Mercadoria que
chegou só entra em nova contagem.** O mesmo saldo alimenta Verba por marca (Repor estoque) e Produtos e SKUs.

| Gravação | Regra |
|---|---|
| `POST /management/stock` `{sku, quantity, observed_on}` | SKU das vendas ou do cadastro; inteiro ≥ 0; data até hoje; vazio desfaz e volta ao relatório |
| `POST /management/stock/paste` `{text, observed_on}` | uma linha por SKU; devolve `saved` e `rejected` com linha e motivo |
| `PUT /management/stock/lead` `{days}` | prazo de reposição, 1 a 365. Sem ele, 14 dias, marcado como suposição |

Arquivo `data/stock.json` (`STOCK_FILE`), fora do Git. Só acrescenta; nada é apagado.

## Contas

- `pace_per_day` = unidades válidas ÷ 28 dias, ou ÷ dias desde a primeira venda se o produto for mais novo.
- `days_left` = estoque ÷ ritmo; `days_min`/`days_max` com 80% de confiança sobre as unidades vendidas.
- Menos de 5 unidades em 28 dias: `poucas_vendas`; dias, compra e risco ficam nulos.
- `repor_ja`: acaba antes de a reposição chegar. `atencao`: o pior caso cai até 7 dias depois dela.
- `lost_revenue` = (prazo − dias que restam) × receita por dia, comprando hoje. `buy_units` cobre o prazo mais 30 dias.
- Não prevê data comercial nem queda de demanda.

## Pararam de vender (`stopped`)

Anúncio com 14 unidades ou mais em 28 dias e nenhuma nos 7 seguintes, quando a chance de ser acaso é menor que 1% já corrigido pelo
ritmo da conta. `backtest` refaz o alerta semana a semana no histórico e compara quantos seguiram abaixo de 25% do ritmo nas duas
semanas seguintes, com e sem alerta. Diz onde olhar; não diz a causa.
