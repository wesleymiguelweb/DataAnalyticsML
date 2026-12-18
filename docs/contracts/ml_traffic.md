# Contrato: Métricas do desempenho dos seus produtos (Mercado Livre)

Exportação: Métricas › Desempenho dos produtos › Exportar.

- Leitor: `backend/app/imports/ml_traffic_report.py` (`SOURCE_VERSION = ml_desempenho_produtos/v1`).
- Consumidores: `backend/app/analytics/account_trend.py` (Evolução da conta, ADR 0016) e
  `backend/app/analytics/sales_completeness.py` (referência mensal de completude, ADR 0015).
- Só números agregados da conta. Nenhum dado de comprador.

## Formas e grão

| Forma | Reconhecida por | Grão | Chave natural |
|---|---|---|---|
| por dia | primeira coluna `Data` (08/11/26) | um dia | `trafego\|day\|AAAA-MM-DD` |
| por mês | primeira coluna `Mês` (Janeiro…) | um mês | `trafego\|month\|AAAA-MM-01` |

O período vem escrito na terceira linha ("de 1 de janeiro de 2026 até 30 de novembro de 2026"), e é dele que sai o
ano dos meses. Com o título apagado (base tratada, ADR 0018), a precedência é:
1. período informado pelo vendedor;
2. nome do arquivo;
3. só na forma por dia, as datas das próprias linhas (`period_source = data`, com aviso).

Na forma por mês, sem nenhum deles, a prévia pede o período (`needs: ["period"]`).

O cabeçalho é reconhecido sem o título: primeira coluna `Data` ou `Mês`, mais `Visitas únicas` e
`Quantidade de vendas`. A linha de totais de uma Tabela do Excel fica fora. Uma linha "Total" digitada só é
reconhecida na primeira coluna. Percentual com formato `%` é lido em pontos percentuais.

## Campos

| Coluna do arquivo | Campo | Unidade |
|---|---|---|
| Visitas únicas | `visits_unique` | contagem |
| Total de visitas | `visits_total` | contagem |
| Curtir | `likes` | contagem |
| Visitas únicas com intenção de compra | `intent_visitors` | contagem |
| Unidades com intenção de compra | `intent_units` | contagem |
| Quantidade de intenções de compra | `intent_count` | contagem |
| Valor bruto de intenção de compra | `intent_value` | BRL |
| Quantidade de vendas | `sales_count` | contagem (cada produto de um pacote conta uma venda) |
| Compradores únicos | `buyers` | contagem |
| Unidades vendidas | `units` | contagem |
| Vendas brutas | `gross` | BRL; inclui canceladas e devolvidas |

Coluna ausente fica `null` (indisponível), nunca zero. Exportações mensais antigas vêm sem `units` e `gross`. O leitor
avisa, e a decomposição cai para visitas × conversão × ticket quando só faltam unidades.

## Regras

* **Moeda.** "Vendas brutas" vem rotulada `(ARS)` em contas brasileiras, mas os valores são em reais. O sufixo é
  descartado. A conferência está registrada na ADR 0016: out+nov somam R$ 455,7 mil em 4.012 vendas, coerente com o
  relatório de desempenho das publicações, que registra R$ 522,7 mil em 4.409 vendas de 01/10 a 09/12.
* **Dia da exportação.** O último dia do período é o dia em que o arquivo foi gerado, e os números param na hora da
  exportação. Esse dia, ou o mês que o contém, fica `partial`:
  - não entra em razões;
  - em comparações, vira limite ("pelo menos" / "no máximo");
  - não substitui uma versão completa já publicada.

  Uma exportação mais nova o completa.
* **Motivo da quarentena na prévia.** O resumo devolve `quarantine_reasons` (`[{message, rows}]`, igual aos demais
  relatórios) e a tela de importação mostra o motivo, inclusive na tabela de vários arquivos
  (`backend/app/imports/quarantine.py`, `tests/test_quarantine_reasons.py`).
* **Fora do período.** Linha com data fora do intervalo que o arquivo declara vai para a quarentena `fora_do_periodo`,
  com a data e o intervalo na mensagem. O caso mais comum é o **primeiro mês cortado pelo início do relatório** (período
  de 12/09 a 11/12 e uma linha de setembro): a linha do mês mistura dias de dentro e de fora, e o arquivo não diz se
  conta só os de dentro. Por segurança ela fica fora dos totais, e a mensagem diz isso e pede para exportar a partir do
  dia 1º para ter o mês inteiro.
* **Totais.** A linha "Valores totais do período" é controle de reconciliação e não vira dado. Cada coluna somável
  preenchida nela é comparada com a soma das linhas, inclusive linhas fora do período. Diferença vira aviso, e o resumo
  da prévia traz `reconciliation: {checked, mismatch, ok, formula}`.
* **Total por fórmula (exportação de dez/2026).** A linha de totais vem como `SUM(B7:B18)` com um valor guardado que
  não é a soma ("56" em todas as colunas). Coluna cujo total é fórmula fica fora da comparação e entra em
  `reconciliation.formula`, com aviso neutro: o app não recalcula fórmula, e a soma das próprias linhas não é
  conferência independente (ADR 0030).
* **Área declarada menor que os dados (exportação de dez/2026).** A aba declara `A1:J203` e os dados vão até a coluna
  N. A leitura ignora a área declarada (`xlsx_tables.open_workbook`); sem isso, compradores, unidades e vendas brutas
  sumiam e a versão nova, sem vendas brutas, substituía meses que tinham o valor (ADR 0030).
* **Intenção de compra.**
  - Mês com `intent_visitors < buyers` é avisado (`intent_below_buyers`). Todo comprador clica em comprar, então a
    medida mudou.
  - A Evolução da conta declara a série quebrada a partir do primeiro mês em que intenção ÷ compradores fica abaixo de
    75% da mediana anterior e não volta.
  - A conversão em vendas (vendas ÷ visitas únicas) não depende da intenção.
* **Escolha mensal.**
  - Mês do relatório mensal completo tem precedência.
  - Sem ele, vale a soma do relatório diário, se todos os dias do mês estão completos.
  - Sem nenhum dos dois, vale a versão incompleta, marcada.
* **Versões.** Vale a versão mais recente de cada chave, e exportar o mesmo arquivo de novo não duplica. A versão
  anterior é apagada na publicação (ADR 0019). O mesmo arquivo publicado de novo, por exemplo com a data corrigida,
  aposenta o lote anterior inteiro; a versão dele não conta como "completa" para segurar o dia da exportação.

## Testes

`tests/test_ml_traffic_report.py` e `tests/test_account_trend.py`, ambos com planilhas sintéticas.
