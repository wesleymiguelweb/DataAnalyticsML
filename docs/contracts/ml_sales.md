# Contrato: Vendas BR / Ventas BR (`ml_sales`)

Origem: Seller Center › Vendas › Exportar. Leitor: `tryParseSales` em `server/mlParsers.ts` (app local, `npm run dev`).
O leitor Python (`backend/app/imports/ml_sales_report.py`) ainda aceita só XLSX em português.

- **Grão:** um item vendido (número de venda + anúncio + SKU). **Chave de atualização:** a mesma; reexportar atualiza.
- **Formatos:** XLSX e CSV (`;` ou `,`; UTF-8 ou Windows-1252; quebra de linha dentro de aspas).
- **Idiomas:** cabeçalho e datas em português ou espanhol. O texto da situação pode misturar os dois no mesmo arquivo.
- **Moeda:** BRL. Saídas vêm negativas e viram custo positivo.
- **Nunca lidos:** nome, documento/DNI, endereço/domicílio, cidade, CEP e rastreio do comprador. Do bloco do comprador
  saem só o estado (UF) e se é empresa ou pessoa física, para comparar frete e margem.

| Campo | Português | Espanhol |
|---|---|---|
| `order_number` | N.º de venda | # de venta |
| `order_date` | Data de venda | Fecha de venta |
| `line_amount` | Receita por produtos | Ingresos por productos |
| `sale_fee` | Tarifa de venda e impostos + parcelamento − acréscimo | Cargo por venta e impuestos + financiación − interés |
| `shipping_cost` | Tarifas de envio − receita por envio | Costos de envío + cambio de producto − ingresos por envío |
| `bonus_amount` | Descontos e bônus | Descuentos y bonificaciones |
| `refund_amount` | Cancelamentos e reembolsos | Anulaciones y reembolsos |
| `ml_total` | Total | Total |
| `listing_id` | # de anúncio | # de publicación |
| `ad_sale` | Venda por publicidade | Venta por publicidad |
| `store` | Loja oficial | Tienda oficial |
| `uf` | Estado (ao lado de Cidade) | Estado |
| `buyer_type` | Negócio | Negocio |
| `invoice_status` | NF-e em anexo | NF-e adjunta |
| `logistic_label` | Forma de entrega | Forma de entrega |

## Regras

1. **Reconciliação:** `Total = receita − tarifa − frete − reembolso + bônus − undetailed_deduction`. O relatório às vezes
   traz um Total menor que as colunas sem dizer o motivo; a diferença fica em `undetailed_deduction` e é avisada na prévia.
2. **Frete por medidas:** "medidas declaradas" + "diferenças" iguais à tarifa de envio são o detalhamento dela, não outro custo.
3. **Pacote:** a linha sem anúncio traz o dinheiro e o envio; os itens seguintes, produto e unidades. O valor é rateado por
   preço × unidades (`allocated_from_pack`). A linha-mãe pode ter outro texto ("Venta con solicitud de cambio").
4. **Situação:** `classifySaleStatus` lê o texto e confere com reembolso e Total. "Devolvemos o dinheiro" com Total positivo
   é venda paga ao vendedor. Reembolso parcial continua venda, com o valor em `refund_amount`.
5. **Venda por publicidade:** o arquivo só marca "Sim/Sí"; vazio significa não. Sem a coluna, a origem é desconhecida.

## Limitações

- Em pacote com item devolvido e item entregue, o reembolso é rateado entre todos os itens (estimativa).
- Item sem valor e fora de pacote é mantido com receita indisponível e avisado na prévia.

## Uso no servidor local (Node)

- **Faturamento bruto** inclui canceladas e devolvidas e bate com o Mercado Livre; **faturamento líquido** as exclui. Ticket, tarifa %, frete % e repasse % usam o líquido.
- `ajustes_ml` = bônus − reembolso parcial de venda válida − desconto não detalhado. Entra na DRE para a soma fechar com a coluna Total do relatório.
- Imposto e custo sem cadastro deixam contribuição, margem e lucro indisponíveis. Não há alíquota nem custo fixo padrão.
- Sem relatório de Ads no período, gasto, receita de Ads e TACOS são nulos, não zero.
- Mês em aberto sem dia faltando compara com os mesmos dias do mês anterior (ex.: 1 a 22).
- Consulta livre recusa (422) campo que a base não tem, em vez de ignorá-lo.
