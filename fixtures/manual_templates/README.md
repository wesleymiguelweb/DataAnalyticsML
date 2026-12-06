# Template de complementação manual

`manual_data_completion_template.csv` é um exemplo de estrutura para preenchimento em lote.

- `entity_type` e `entity_key`: entidade interna que receberá o complemento.
- `field_code`: código permitido em `metrics/manual_input_catalog.yml`.
- `value`, `unit` e `currency`: valor e unidade explícitos; não inferir unidade monetária.
- `valid_from`/`valid_to`: vigência do valor. Para snapshots, informar também `observed_at` no formato aceito pelo formulário/API.
- `period_from`/`period_to`: período a que o dado agregado se aplica.
- `entry_kind`: `supplement`, `correction`, `relationship`, `allocation` ou `assumption`.
- `reason`: justificativa obrigatória.
- `allocation_method`: obrigatório quando o complemento for um rateio gerencial de publicidade.

A importação cria entradas pendentes para validação. Não atualiza automaticamente arquivos originais, dados da API ou valores previamente aprovados. Rateios de publicidade sempre são estimativas.

## Histórico de COGS por SKU

`product_cost_history_template.csv` contém somente o cabeçalho `sku;valid_from;cogs;currency_code` para orientar o formato:

- `sku`: chave operacional exata correspondente ao SKU nos itens de venda. A análise remove espaços externos, mas diferencia maiúsculas/minúsculas.
- `valid_from`: data a partir da qual o custo unitário se aplica, em `DD/MM/AAAA` ou `AAAA-MM-DD`.
- `cogs`: custo unitário não negativo; o formato decimal deve ser selecionado na tela.
- `currency_code`: coluna opcional com código ISO (por exemplo, `BRL`), validada contra a moeda escolhida na análise.

Inclua uma linha por SKU e data de vigência. Não duplique a combinação SKU/data. Não use uma data atual para representar custos históricos sem confirmar que aquele custo era válido na data da venda. O template não contém dados de produtos.
