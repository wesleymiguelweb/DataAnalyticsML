# Contrato: Evolução do negócio (Mercado Livre)

Exportação em Métricas › Evolução do negócio. Leitor: `backend/app/imports/ml_business_report.py`; publicação em `ml_reports_service` (`kind = ml_business_evolution`, `dataset_type = ml_business`). Só números agregados: nenhum dado de comprador identificável.

## Abas e grão

| Aba | Grão | Chave natural |
|---|---|---|
| `Negócio` | um mês | `negocio\|month\|AAAA-MM-01` |
| `Vendas por faixa de preço` | faixa × período do relatório | `negocio\|price_band\|início\|fim\|faixa` |
| `Vendas por tipo de comprador` | tipo × período do relatório | `negocio\|buyer_type\|início\|fim\|tipo` |

O período vem escrito na terceira linha de cada aba ("de 1 de janeiro de 2026 até 30 de novembro de 2026"). Sem ele o arquivo é recusado. O ano dos meses sai dele.

## Campos do mês

`visits`, `unique_buyers`, `new_buyers`, `existing_buyers`, `sales_count`, `units`, `gross`, `conversion_pct`, `avg_ticket`, `avg_unit_price`, `canceled_count`, `canceled_value`, `returned_count`, `returned_value`, mais `repurchase_pct` (calculado) e `repurchase_rate_reported` (o do arquivo). Percentuais em pontos percentuais (`3.22` = 3,22%). Valores como texto decimal; célula em branco é `null`.

## Regras

* Taxa de recompra = compradores existentes ÷ compradores únicos × 100, recalculada: o arquivo a entrega arredondada a 2 casas (0,01 para 0,67%).
* Linha de total da aba `Negócio` fica fora (soma taxas mensais e compradores de meses diferentes). Nas outras abas, rótulo vazio ou `0` é total e fica fora.
* Mês depois do fim do período vem zerado: ignorado com aviso, nunca gravado como zero. Se trouxer valores, vai para quarentena, e o motivo vai na prévia em `quarantine_reasons` (`[{message, rows}]`; `tests/test_quarantine_reasons.py`).
* Mês com menos dias que o próprio mês no período fica `partial` e não substitui uma versão completa já publicada.
* `Média de vendas por comprador` que repete `Valor médio por venda` em todos os meses não é gravada (aviso). Valor por comprador = `gross ÷ unique_buyers`.
* Novos + existentes ≠ compradores únicos, ou conversão do arquivo ≠ vendas ÷ visitas (tolerância 0,05 p.p.): aviso por mês.
* Compradores por faixa de preço somam mais que os compradores únicos (o mesmo comprador compra em várias faixas): não são partição e não se somam.
* Faixas de preço e tipos de comprador de exportações com **períodos diferentes** ficam lado a lado na base (a chave tem o período) e nunca se somam. Quem lê (Inteligência comercial, conferência interna) usa um período só: o mais recente, no empate o mais longo (`business_intelligence.latest_period_blocks`, ADR 0030). A nota da tela cita os outros períodos publicados.
* `canceled_*`/`returned_*` são gravados como o arquivo traz, inclusive zero. Em exportação real de 01/01 a 17/12/2026 as quatro colunas vieram zeradas em todos os meses, enquanto a planilha de vendas do mesmo período tinha pedidos cancelados e devolvidos em out–dez. Por isso o zero só é afirmado como valor quando nada o contradiz: a Conferência de fontes compara mês a mês com a planilha de vendas (`source_reconciliation._cancellations_block`, veredito `zero_no_relatorio`) e a Inteligência comercial troca a frase "zero declarado é valor" por um aviso e deixa de destacar o zero. Para cancelamentos e devoluções vale a planilha de vendas (DRE por pedido e saúde da conta, mesma classificação de status).
* Versão mais recente de cada chave vale; exportar o mesmo arquivo de novo não duplica.

## Testes

`tests/test_ml_business_report.py` (planilhas sintéticas) e `src/features/import/MlReportImport.test.tsx`. Zero contradito pela planilha de vendas: `tests/test_business_intelligence.py::test_a_declared_zero_contradicted_by_the_sales_sheet_is_flagged_not_asserted`.
