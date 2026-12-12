# Guia permanente: paginação, tratamento e visualização de dados

**Aplica-se a todo desenvolvimento novo e às telas/APIs existentes.** Origem: usuário salvou 9 imagens de referência em `docs/references/product-images/`, pediu capacidades em `docs/references/product-reference-images.md` e solicitou orientar paginação, tratamento e visualização de dados. **O modelo não lê imagens; nada aqui afirma que o conteúdo visual foi extraído.**

---

## 1. Paginação — obrigatória para dados grandes

**Nunca carregar 10.000+ registros no browser para filtrar localmente.** Consultas grandes são **paginadas e agregadas no servidor**.

### Backend

- `GET` lista expõe `page`, `page_size`, `total`, `filtered_total`, `total_pages`, `has_more`, `next_cursor`, `data_as_of`.
- `page_size` tem **mínimo 1**, **máximo configurado (ex. 25/50/100; teto servidor)**; `page`/`offset` seguros; sem `limit=0` sem intenção.
- **Ordenação determinística**: `sort_by` + `sort_order` allowlisted + `tie_breaker` único (`id`, `order_id`, `sku`, `entity_id`) para não pular/duplicar linhas.
- **Cursor preferível** para dados que mudam; `next_cursor` opaco; não reconstruir cursor no cliente.
- **Filtros server-side** só `metric_id`, `dimension`, `filters`, `period`, `currency`, `status`, `grain`, `origin`, `workspace`, `profile`, `data_source` permitidos; **nunca SQL livre**, nunca campo/tabela arbitrário.
- **Filtro + ordenação + paginação no mesmo escopo** (`workspace`, `profile`, `period`, `currency`, `grain`, `status`) para não vazar tenant nem somar em duplicidade.
- Agregação no servidor: razões como `SUM(numerador)/SUM(denominador)`, não média de percentuais; `NULLIF`/`unavailable`.
- `total` e `filtered_total` refletem o recorte, não a página.
- Query key inclui `workspace`, `profile`, `origin`, `period`, `currency`, `timezone`, `filters`, `grain`, `page`, `page_size`, `sort`, `metric_catalog_version`, `analysis_catalog_version`.

### Frontend

- `TanStack Table` **server-side**; `TanStack Virtual` reduz renderização, **não substitui** paginação/filtro de servidor.
- Botões `Anterior`/`Próximo`, `Primeira`/`Última` quando possível, `page_size`, `total`, `filtered_total`, preservar filtro/ordenação ao mudar página.
- **Não converter `null` em zero**; `unavailable`/`partial` por célula; `Indisponível`.
- Tabelas grandes têm colunas essenciais + colunas opcionais; exportação server-side; sem carregar tudo no browser.

### Regras já no repositório a respeitar

- `SkuPortfolio` `page`, `page_size`, `total`, `page_size` servidor.
- `Ads` `query_ads_performance` `limit`/`offset`.
- `analysis run` `MAX_RANKING`, `MAX_PARETO`, `MAX_SCATTER`, `top_n`; visuais limitam chart, **tabela completa/exportação** pode revelar resto com paginação.
- `local_db.list_silver_facts` `limit`/`offset`, mas teto; `list_silver_facts limit=200` não deve ser tratado como total.
- `Pandera`, `Upsert`, `replace_snapshot`, `append`, `quarantine`, `import_batch` paginados server-side.

---

## 2. Tratamento de dados — fidelidade ao original

**A entrada original é read-only.** Não alterar, renomear, apagar, substituir ou enviar de volta. Original preservado em Bronze (ou original preservado + hash + mapping).

### Pipeline Bronze → Silver → Gold

1. **Bronze**: bytes originais imutáveis + `source_file`, `source_hash`, `source_row`, `source_column`, `original_value`, `captured_at`, `data_source_id`, `import_batch_id`, `mapping_version`, `source_format`, `encoding`, `delimiter`, `sheet_name`, `table_name`, `header_row`. 
2. **Perfil antes de parse**: tipos, header, grão, chave, linhas vazias, totais, formato largo/longo, cabeçalho deslocado; **amostra não prova integridade**.
3. **Confirmação humana**: header, mapeamento, grão, chave, moeda, decimal, data, timezone, período; `original` + `canonical` + `mapping_version`.
4. **Silver**: tipado, `Decimal`, `NUMERIC`; `null≠0`; `unavailable_components`; `unmapped_fields`; `quarantine`; `original read-only`; sem `num→0`, `fillna(0)`, `or ZERO`, `dropna`, `numérico inválido→0`.
5. **Gold**: fatos `fact_*`, `mart_*`, métricas `metric_id`, `metric_catalog_version`, `analysis_catalog_version`, `analysis_run`, `fingerprint`, `lineage`, `coverage`, `reconciliation`.
6. **Controles não são dados diários**: `total`, `subtotal`, `soma`, `controle`, `linha de controle`, `TOTAL` não são somados novamente; não ratear total mensal em dias sintéticos.
7. **Decimal**: `Decimal`/`NUMERIC`, nunca `float` money; não arredondar antes de agregar; arredondar só na apresentação; percentual em pontos percentuais (`7.2` = 7,2%); razão entre somas.
8. **Moeda/período/timezone**: não somar moedas sem conversão registrada; não somar fatos com período incompatível; `period_start`, `period_end`, `observation_grain`, `data_as_of`, `calculated_at`, `source_grain_overlap`, `attribution_window_days`, `attribution_rule`.
9. **Grão sem fan-out**: não juntar fatos de grãos diferentes antes de agregar; não somar pai + filhos; não usar `DISTINCT` para mascarar; `campaign` + `ad` separados; `metric_grain`.
10. **Ads**: `contribution_after_ads` só com `ads_spend` alocado no mesmo escopo; `ad_cost_allocation` `estimated` visível; residual não alocado visível; `TACOS` correto.
11. **Pedidos**: `order_status`, `cancelled`, `returned`, `refund`, `discount`, `sale_fee`, `shipping`, `tax`, `COGS`, `payment`; cancelado/devolvido não vira receita líquida; `gross` separado de `net`; `data_as_of`.
12. **Estoque**: snapshot não somar; `inventory_coverage_days` exige estoque vendável + venda diária média + janela; `insufficient_history`/`unavailable`.
13. **EAN**: `EAN`/`GTIN`/`SKU` exato; não vincular por título; duplicatas e conflitos `pending`; `sku_listing_relationship`; `append/upsert/replace_snapshot`.
14. **Planilhas**: CSV/XLSX; `BOM`, `delimitador`, `decimal BR/en-US`, `moeda`, `timezone`, `período`, `cabeçalho`, `fórmula sem cache`, `formula injection`, `sem macros`, `sem links`, `original read-only`, `staging`, `validação`, `erros por linha/campo`.
15. **Manual**: `supplement_missing_only`; `metric_id` allowlist; `sku_unit_cost`, `tax_rate`, `seller_shipping`, `sale_fee` se permitido, `ad_cost_allocation`, `total_profile_sales`; `Decimal`, `currency`, `valid_from`, `reason`, `approved`, `append-only`, `correction`, `supersedes`, `same_scope`; **não sobrescrever origem**; conflito `pending`.
16. **Status**: `unavailable`, `partial`, `partial_actual`, `complete_actual`, `estimated`, `unavailable_if_*`; `unavailable_components`, `coverage`, `warnings`. **Nunca `null→0`.**
17. **Padrão financeiro**: não transformar custo/taxa/frete/Ads ausente em zero; margem incompleta `unavailable`; não chamar `contribution_before_ads` de `net profit`; `contribution_after_ads`, `operating_profit`, `company_profit` separados.
18. **Segurança**: `workspace` isolation; `profile`; `data_source`; `no OAuth required`; `no secret in chat`; `no arbitrary SQL`; `no external write`; `read-only`; `no PII`; `formula injection`; `no ML real account`.
19. **`analysis_run`**: `fingerprint`, `filters`, `period`, `grain`, `currency`, `timezone`, `origin`, `coverage`, `quality`, `lineage`, `metric_catalog_version`, `analysis_catalog_version`, `method`, `model`, `backtest`, `unavailable`.
20. **Cálculo correto**: `SUM`, `COUNTIFS`, `SUMIFS`, `GROUP BY`, `RANK`, `LAG`, `TOTALYTD`, `SAMEPERIODLASTYEAR`, `NULLIF`, `DIVIDE`, `COALESCE` só com semântica explícita; `unavailable` antes de zero; `join` por `exact ID`, `SKU`, `EAN`, não título.

---

## 3. Visualização de dados — hierarquia simples

**Primeiro dar número, período, unidade, moeda, origem e cobertura; depois diagnóstico; ação por último.** Não esconder lacunas.

### Telas

- `Início` / dashboard: `Faturamento Bruto`, `Contribuição Pré-Ads`, `Margem Pós Ads`, `Lucro Real`, `Custo`, `Falta`, `Indisponível`, `Período`, `Moeda`, `Origem`, `data_as_of`.
- `Monitoramento`, `Tendências`, `Lucro Real`, `Fechamento Mensal`, `Fluxo de Caixa`, `Anúncios e Ads`, `Gestão de Produtos`, `Custos e Metas`, `Calculadoras`, `Laboratório`, `Importar Planilhas`, `Dados com problema`.
- `Cargoos-style` produto completo: `Preço`, `Custo`, `Taxa`, `Frete`, `Imposto`, `Ads`, `Visitas`, `Conversão`, `Margem`, `Lucro`, `Ponto de equilíbrio`, `cenário estimated`; **falta `unavailable`**.
- `Campanha` lucro: `contribution_after_ads`, `ACOS`, `TACOS`, `ROAS`, `CPC`, `CVR`, `CTR`, `Aumento de volume`, `Ponto de equilíbrio`, `origem de Ads`.
- `DRE`: `Gross`, `Net`, `Sale fee`, `Shipping`, `Tax`, `COGS`, `Refund`, `Contribution Pre-Ads`, `Ads`, `Contribution After Ads`, `Operating Profit`, `Company Profit`, `fixed cost`, `CMV`, `Caixa`.
- `EAN em lote`: `exact match`, `not title`, `pending`, `duplicates`, `unmatched`, `source_row`.

### Gráficos permitidos

- **Barras** comparação; **barras horizontais** nomes longos; **linha/área** tendência só com ≥2 períodos declarados; **waterfall** só se reconcilia; **funil** mesmo processo; **histograma** distribuição; **Pareto** concentração; **dispersão** relação, sem causalidade; `ranking`.
- **Pizza não para categorias não exclusivas** e raramente para muitas categorias; barra ordenada melhor.
- **Mapa** só com dado geográfico confiável.
- Cada gráfico: `unit`, `currency`, `period`, `source`, `coverage`, `data_as_of`, `calculated_at`, `grain`, `origin`, `unavailable_components`, `warnings`, `status`.
- **Sem hover-only**: alternativa texto/tabela; `title`, `aria-label`, foco, `lang`, `contrast`; mobile.
- **Número ausente**: `unavailable`, `Indisponível`, `partial`, `estimated`, não zero; falta dita explicitamente.
- **Gráfico só apresenta**; `ECharts`/`React` **não calcula** `ACOS`, `ROAS`, `TACOS`, `CPC`, `margem`, `lucro`, `Decimal`; não `Number` money; `formatMoney`, `formatPercent`, percentual em pontos percentuais.
- `Pagination` em tabela; `export` com `formula injection` protection; `lineage`.
- `dashboard` contextual + `command palette` + `hover` contexto + `drill-down`, mas sem remover cobertura.

---

## 4. Checklist antes de implementar tela/API/importação

- [ ] Consultar `metrics/metric_catalog.yml`, `metrics/analysis_catalog.yml`, `metrics/manual_input_catalog.yml`, `docs/MCP.md`, `docs/ANALYSIS_AND_ACCURACY.md`, `docs/DECISION_GUIDE.md`, `frontend/STACK.md`, `docs/07`, `docs/08`.
- [ ] `metric_id`, `unit`, `grain`, `aggregation`, `null_policy`, `formula`, `status`, `origin`, `source`, `coverage`.
- [ ] `workspace`, `profile`, `data_source`, `optional marketplace_account`, `period`, `currency`, `timezone`.
- [ ] `Decimal`, `no float`, `no null→0`, `no estimated sem marca`, `no invented source`, `no invented endpoint`, `no external write`.
- [ ] `pagination server`, `allowlist filter`, `stable sort`, `cap page_size`, `no fan-out`, `no SQL free`.
- [ ] `Bronze/Silver/Gold`, `lineage`, `source_row`, `original`, `mapping_version`, `original read-only`, `formula injection`, `quarantine`, `reconciliation`.
- [ ] `loading`, `empty`, `error`, `partial`, `unavailable`, `stale`, `estimated`, `permission denied`.
- [ ] `tests`, `ruff`, `typecheck`, `validate_metric_catalog`, `validate_analysis_catalog`, `validate_dax_contract`, `reference fixture`, `Playwright` when UI changes.

---

## 5. Capacidades orientadoras salvas

Guia de estudo do curso de Introdução à Ciência de Dados, com o mapa aula → sistema, as práticas rejeitadas e as fases derivadas: [`icd-bi-guide.md`](./icd-bi-guide.md). Consulte antes de propor análise ou modelo novo (o que já existe e o que foi rejeitado).

Ver `docs/references/product-reference-images.md`. **Não presumir que todos os itens já estão implementados.** `Visitas`, `EAN batch`, `suppliers`, `claims`, `returns`, `billing`, `reputation`, `settlement`, `stock suppliers`, `external write`, `Mercado Pago`, `promotions coupons`, `messages`, `Ads profitability` só se fonte + permissão + testes. 

## 6. Anti-padrões banidos

`float money`, `null→0`, `num→0`, `fillna(0)`, `dropna`, `or ZERO`, `NaN→0`, `unavailable→0`, `estimated→actual`, `SQL livre`, `SQL arbitrary`, `tabela arbitrária`, `grain assume`, `join por título`, `dupla contagem`, `fan-out`, `DISTINCT mask`, `não somar controle`, `margem sem CMV`, `Ads sem alocação`, `caixa sem liquidação`, `external write`, `invented source`, `invented endpoint`, `OCR auto approve`, `fórmula executar`, `CSV formula injection`, `full table no pagination`, `chart no alternative`, `no coverage`, `no data_as_of`, `no metric version`, `no lineage`.

---

## 7. Imagens de referência salvas (parte deste guia)

As capturas abaixo **fazem parte deste arquivo-guia**. São referência de produto/UI; não são fonte financeira e o modelo não lê os pixels — valores e regras vêm das fontes citadas.

### Calculadora Cargoos (21 capturas)

Pasta: [`cargoos-calculator/`](./cargoos-calculator/) · hashes: [`SHA256SUMS.txt`](./cargoos-calculator/SHA256SUMS.txt) · especificação: [`cargoos-calculator.md`](./cargoos-calculator.md) · taxas por categoria: [`ml-category-fees.md`](./ml-category-fees.md)

![Calculadora de produto — tela principal](./cargoos-calculator/calc-01.png)

| Arquivo | Arquivo | Arquivo |
|---|---|---|
| [calc-01.png](./cargoos-calculator/calc-01.png) | [calc-08.png](./cargoos-calculator/calc-08.png) | [calc-15.png](./cargoos-calculator/calc-15.png) |
| [calc-02.png](./cargoos-calculator/calc-02.png) | [calc-09.png](./cargoos-calculator/calc-09.png) | [calc-16.png](./cargoos-calculator/calc-16.png) |
| [calc-03.png](./cargoos-calculator/calc-03.png) | [calc-10.png](./cargoos-calculator/calc-10.png) | [calc-17.png](./cargoos-calculator/calc-17.png) |
| [calc-04.png](./cargoos-calculator/calc-04.png) | [calc-11.png](./cargoos-calculator/calc-11.png) | [calc-18.png](./cargoos-calculator/calc-18.png) |
| [calc-05.png](./cargoos-calculator/calc-05.png) | [calc-12.png](./cargoos-calculator/calc-12.png) | [calc-19.png](./cargoos-calculator/calc-19.png) |
| [calc-06.png](./cargoos-calculator/calc-06.png) | [calc-13.png](./cargoos-calculator/calc-13.png) | [calc-20.png](./cargoos-calculator/calc-20.png) |
| [calc-07.png](./cargoos-calculator/calc-07.png) | [calc-14.png](./cargoos-calculator/calc-14.png) | [calc-21.png](./cargoos-calculator/calc-21.png) |

O que estas imagens orientam (valores transcritos pelo usuário, não extraídos):

- **Comissão por categoria/tipo influencia direto**: Clássico × Premium são premissas editáveis; a taxa efetiva da categoria vem da planilha (`category_name` + `listing_type` + `sale_fee`), nunca de tabela presumida — ver [`ml-category-fees.md`](./ml-category-fees.md).
- **Faixa de preço influencia**: abaixo de R$ 79 a cobrança muda por logística (custo dos Envios × custo fixo/unidade); por isso a taxa é derivada **por faixa de preço unitário**.
- **Resultado esperado**: prejuízo/lucro pós e sem Ads, margem, ROI sobre custo, preço mínimo, TACOS do cenário, ROAS mínimo (“sem espaço” sem lucro pré-Ads) e detalhamento (comissão, frete ML, armazenagem 30d, coleta, imposto, custo).

### Referências anteriores (9 imagens)

Pasta: [`product-images/`](./product-images/) · índice: [`product-reference-images.md`](./product-reference-images.md)

| Arquivo | Arquivo | Arquivo |
|---|---|---|
| [image-01.png](./product-images/image-01.png) | [image-04.png](./product-images/image-04.png) | [image-07.png](./product-images/image-07.png) |
| [image-02.png](./product-images/image-02.png) | [image-05.png](./product-images/image-05.png) | [image-08.png](./product-images/image-08.png) |
| [image-03.png](./product-images/image-03.png) | [image-06.png](./product-images/image-06.png) | [image-09.png](./product-images/image-09.png) |

Orientam: dashboard com pedidos, visitas/vendas, produtos/estoque/fornecedores, calculadoras, publicidade com lucro por campanha, DRE/relatórios e pesquisa de EAN — sempre com paginação server-side, `Decimal`, `unavailable ≠ 0` e sem escrita externa (seções 1–3 acima).

### Configurações importantes (transcrição, sem binário)

Três capturas de configurações (Custos gerais, Custos do Full, Custos do Flex) vieram embutidas na conversa, sem arquivo na pasta de uploads. Transcrição fiel e mapeamento implementado: [`cargoos-settings.md`](./cargoos-settings.md). Resumo: regime tributário (MEI), competência da DRE (emissão da NF × aprovação do pedido), embalagem efetiva, toggles de distribuição/separação/desconto de Ads, coleta Full por m³ ÷ itens por m³ e transportadora Flex — todos persistidos no perfil da empresa e ligados à Calculadora quando aplicável.

