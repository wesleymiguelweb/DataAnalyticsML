# Comparativo Anual

Compara a venda atual do Mercado Livre (relatório de vendas, ver `ml_sales.md`) com a base de vendas do ano anterior exportada do ERP. Código: `server/yoyHistorical.ts` (leitura), `server/yoyAnalytics.ts` (comparação) e `server/yoyDiagnosis.ts` (quedas por contexto). Rota: `GET /api/v1/yoy/comparison`.

## Base do ano anterior

- **Formato:** CSV (`;`, UTF-8 ou Windows-1252) ou XLSX.
- **Grão:** linha de item do pedido. Sem chave única; repetições de pedido + SKU + canal são mantidas e contadas no aviso.
- **Colunas:** `Pedido`, `Dados` (data), `Canal`, `EAN` (a primeira; a segunda vem em notação científica e é ignorada), `Produto` (SKU interno), `Descrição`, `Marca`, `Qtde`, `Preço`, `Total`.
- **Canais usados:** `MERCADO LIVRE` (fora do Full), `MELI FULL`, `MERCADO LIVRE 02`. Os demais são contados e ignorados.
- **Não traz:** situação do pedido, tipo de anúncio, tarifa, frete, custo e publicidade.

## Regras da comparação

- **Período padrão, "Ano anterior completo"** (`mode=quarterly_seasonal&prior_full_year=true`): ano anterior de 01/01 a 31/12 contra o atual até a última venda importada. Enquanto o ano está em curso, os dias que faltam entram como queda; por isso o resumo e `scenarios` trazem sempre o mesmo período, e os meses em aberto não disputam o posto de pior mês.
- **"Mesmo período do ano"** (`mode=quarterly_seasonal`): os dois anos param no mesmo dia, o da última venda importada. Meses posteriores aparecem no gráfico só como referência sazonal.
- **Cancelados e devolvidos:** a mesma regra vale para os dois anos. A base do ERP não traz situação do pedido, então a regra é declarada na tela (`PATCH /api/v1/yoy/settings`, `baseIncludesCancelled`). Padrão: inclui, conforme informado pelo dono da base em 22/12/2026; nesse caso, o ano atual também os soma. O valor de cancelados do ano atual é sempre informado.
- **Produto:** catálogo do ERP, depois EAN da base anterior contra o SKU do anúncio. Nunca por título. Sem par, a venda fica como "sem vínculo".
- **Canal:** o filtro vale para os dois anos (`logistic_type` no atual). Sem coluna de logística, ou na conta 02, o atual é indisponível.
- **Tipo de anúncio:** `listing_tier` é ignorado, porque a base anterior não o traz.

## Diagnóstico (`diagnosis`)

| Contexto | Cálculo |
| --- | --- |
| Conta | Diferença em R$ e %, variação de unidades e de valor médio por unidade |
| Mês, canal, marca | Diferença em R$ e % por grupo, da maior perda para a menor (mês em ordem de calendário) |
| Produto, em R$ | Produtos com queda, por valor perdido |
| Produto, em % | Só os que ainda vendem e faturaram ao menos o maior entre R$ 1.000 e 0,1% da base |
| Produto, sem venda | Venderam no ano anterior e não no atual |

- `shareOfLossPct` é a parte do produto na soma das perdas, não no saldo líquido.
- `volumeEffect` = (unidades atuais − anteriores) × preço médio anterior; `priceEffect` é o restante. `driver` aponta o mais negativo dos dois.
- Perdas + ganhos de produto = diferença total da conta.
- Marca: a venda sem vínculo não tem marca e fica fora da lista; o valor é informado.
- `pending` lista os dados que faltam. O diagnóstico mostra onde caiu, não por quê.
