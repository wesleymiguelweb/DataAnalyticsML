# Contrato de acurácia, análises e preenchimento manual

## Referência pública: vendas e métricas do Mercado Livre

A Central de aprendizagem do Mercado Livre descreve a seção **Métricas de Negócio** com vendas brutas, unidades vendidas, preço médio, visitas, conversão e desempenho por anúncio, além de filtros de período/canal/categoria/modalidade. Essa documentação pública descreve os conceitos e o uso do painel, mas não publica todas as regras de contabilização, status, atribuição ou fórmulas do Seller Center autenticado. Portanto, os nomes abaixo não afirmam paridade numérica com a plataforma.

| Conceito visto no painel | Fato/medida interna | Grão e cálculo | Limite apresentado ao usuário |
|---|---|---|---|
| Vendas brutas | `gross_item_sales` | `fact_sales_order_item`; soma dos valores brutos informados por linha | Arquivo pode conter status cancelados/devolvidos; não representa liquidação nem necessariamente a métrica do Seller Center |
| Unidades vendidas | `units_sold` | Soma das quantidades no escopo de status declarado | Não equivale ao número de pedidos; não excluir status sem regra explícita |
| Quantidade de vendas/pedidos | `order_count` | Contagem distinta de `external_order_id` | Um pedido com vários itens conta uma vez; IDs ausentes impedem a contagem completa |
| Preço médio | `average_item_price` | `SUM(gross_item_sales) / SUM(units_sold)` no mesmo período, moeda e escopo | Proxy interno por unidade; a fórmula oficial completa não está publicamente especificada |
| Visitas/conversão/compradores | sem métrica publicável na prévia de pedidos | Exigiria fatos de tráfego/conversão e definições compatíveis | Mostrar `unavailable`, nunca zero ou estimativa implícita |
| Receita líquida/contribuição | `net_sales` e métricas de contribuição existentes | Exigem descontos, ajustes/devoluções e custos aplicáveis | Não derivar apenas do valor bruto dos itens; custo ausente não é zero |

O fato de item de pedido mantém pedido, data/status, item/listing, SKU, quantidade, valor, moeda e proveniência. Pedidos e itens não devem ser somados como se tivessem o mesmo grão. Vínculos a produto usam IDs estáveis/SKU confirmado, não título. COGS usa histórico vigente na data da venda. A prévia é temporária e não chama a API. Há publicação persistente limitada a itens de pedidos e Product Ads: manifesto, hash e fatos Silver são gravados no SQLite local por workspace. O arquivo bruto original ainda não é retido em Bronze e os fatos publicados ainda não são agregados no modelo Gold para alimentar a Central de SKUs.

Fonte oficial: [Como entender as métricas de Negócio — Mercado Livre](https://vendedores.mercadolivre.com.br/aprender/nota/secao-de-metricas-de-negocio). O destino do painel é [Métricas de Negócio](https://www.mercadolivre.com.br/metricas) e pode exigir autenticação.

## 1. Princípio de independência da API

A API do Mercado Livre e os arquivos exportados são adaptadores de origem. Nenhuma fórmula financeira, relacionamento canônico ou tipo de análise pode existir apenas dentro do adaptador da API.

O pipeline normaliza todas as origens para o mesmo domínio e para o mesmo catálogo semântico. Se dois lotes canônicos contiverem os mesmos fatos, dimensões, granularidade, período, filtros, moeda, política de atribuição e versão de fórmula, os resultados deverão ser determinísticos e equivalentes, independentemente da forma como os dados entraram.

A independência do motor não significa independência da informação: se uma fonte não informar COGS, frete, tarifa ou receita total, o sistema não pode conhecer o valor verdadeiro sem uma fonte adicional ou preenchimento manual validado.

## 2. O que significa precisão neste produto

Não prometer 100% de verdade factual quando os dados de origem podem estar incompletos ou errados. Usar os seguintes compromissos verificáveis:

- 100% das métricas publicadas devem apontar para uma definição versionada no catálogo semântico.
- 100% das métricas monetárias devem declarar moeda e usar Decimal/NUMERIC no cálculo.
- 100% das métricas devem declarar grão, período, agregação, fonte, linhagem e estado de cobertura.
- 0 conversões silenciosas de ausente/nulo para zero.
- 0 joins entre fatos de grãos incompatíveis sem pré-agregação e teste de cardinalidade.
- 0 rateios não identificados como estimados.
- 0 publicação de lote com erro crítico de integridade ou reconciliação sem aprovação explícita e justificativa.
- Para a mesma entrada normalizada e mesmas versões de regras, o cálculo deve ser determinístico e reproduzível.
- Divergências com totais de origem devem ser exibidas e classificadas, nunca escondidas por arredondamento.

## 3. Fatos e dimensões ao longo do tempo

O modelo lógico de negócio deve permanecer estável entre o modo API e o modo importação, mas as instâncias e atributos podem mudar com o tempo. Usar dimensões com vigência (valid_from/valid_to ou SCD apropriado) para SKU, anúncio, campanha, grupo, categoria, preço, custo e relacionamento entre entidades.

O desempenho publicitário deve preservar o grão nativo que a origem realmente fornecer: período de campanha, grupo, anúncio ou dia. Não dividir um total de período em dias nem campanha em anúncios sem fatos temporais ou regra de rateio explicitamente aprovada.

Cada fato precisa ter um grão declarado, como uma linha por anúncio/dia, anúncio/período, campanha/dia, pedido/item ou snapshot de estoque. O período é uma dimensão/filtro do fato, não um motivo para alterar sua semântica.

## 4. Estados de informação e cobertura

Manter separadas estas dimensões de estado:

- `value_origin`: `api`, `imported`, `manual`, `derived` ou `estimated`.
- `validation_status`: `valid`, `warning`, `invalid`, `unresolved`.
- `coverage_status`: `complete_actual`, `partial_actual`, `manual_completed`, `estimated`, `unavailable`.
- `freshness_status`: `fresh`, `stale`, `unknown`.

Um valor manual aprovado não é automaticamente uma estimativa. Um rateio manual de Ads é estimado porque distribui um valor agregado. Uma correção manual de valor recebido da fonte precisa de aprovação, justificativa, valor original preservado e histórico de antes/depois.

A cobertura de uma métrica deve ser calculada com base em entidades/valores elegíveis e requisitos da fórmula, não por uma média genérica de preenchimento de células. Informar quais componentes faltam e quantos registros foram incluídos, excluídos ou resolvidos.

## 5. Preenchimento manual

A experiência de preenchimento manual deve estar disponível:

- no assistente de importação, para resolver campos/relacionamentos ambíguos;
- no detalhe de SKU/produto/anúncio/campanha, para adicionar custo, estoque, vínculo ou premissa;
- em uma central de pendências de dados, com busca, edição em lote, importação por template e filtros;
- a partir de um KPI incompleto, com CTA que explique exatamente qual informação falta e qual indicador será liberado.

Cada entrada deve registrar usuário, horário, justificativa, perfil, origem manual, entidade, campo, valor, unidade/moeda, período de validade, lote, status de aprovação e valor que complementa ou corrige. Os eventos são append-only; nova correção cria nova versão e supersede a anterior sem apagar o histórico.

Modo padrão: `supplement_missing_only`. Um valor manual aprovado preenche somente uma lacuna. Se conflitar com API, ERP ou arquivo, criar incidente de conflito e não escolher fonte silenciosamente. Correção de valor já existente exige `entry_kind=correction`, justificativa, aprovação e política de precedência.

O usuário pode informar: COGS por SKU e vigência; alíquotas e base tributária; frete suportado; financiador de descontos; estoque observado; vínculos SKU-produto-anúncio; receita total do perfil; relação campanha/grupo/anúncio ao longo do tempo; e rateios gerenciais de Ads. Rateios sempre são estimativas e devem reconciliar com o gasto de origem, mantendo sobra não alocada.

## 6. Os quatro tipos de análise

### Descritiva

Responde “o que aconteceu?”. Apresenta totais, razões recalculadas sobre somatórios, distribuição, média/mediana/percentis, evolução temporal, ranking, Pareto e pontes financeiras. Deve permitir abrir o conjunto de fatos que compõe cada resultado.

### Exploratória

Responde “que padrões e relações existem?”. Disponibiliza perfil estatístico, distribuição, correlação, dispersão, coortes, segmentação e agrupamentos opcionais. Mostra tamanho de amostra e dados ausentes. Achados são hipóteses, não conclusões causais.

### Diagnóstica

Responde “por que mudou?”. Compara períodos equivalentes, decompõe variação de receita, COGS, tarifa, frete, imposto, Ads, preço, mix e volume. Identifica fatores contribuintes, outliers e registros divergentes. Só usar linguagem causal quando houver desenho de experimento ou método causal defensável e suas premissas documentadas.

### Preditiva

Responde “o que pode acontecer?”. Prevê demanda, vendas, gasto Ads, receita, margem e cobertura/ruptura conforme a disponibilidade do histórico. Começa com baseline, executa validação temporal walk-forward, mede erro e apresenta intervalo de incerteza calibrado. Se o histórico for insuficiente, retorna `insufficient_history`.

## 7. Versionamento de contratos

Manter `schema_version` para a estrutura do arquivo e `catalog_version` para a semântica das métricas/análises/regras manuais. Qualquer alteração de fórmula, grão permitido, agregação, regra de cobertura ou método analítico que possa mudar resultados exige nova `catalog_version`. Toda execução guarda as versões exatas usadas; resultados históricos não devem ser recalculados silenciosamente com a versão mais recente.

## 8. Reprodutibilidade de análises

Cada execução deve criar um `analysis_run` com tipo, pergunta/template, métricas, dimensões, filtros, período, timezone, moeda, grão, catálogo e análise versions, fontes/lotes usados, instante de corte, lineage, qualidade, método, parâmetros, amostra, warnings e, para previsões, versão do modelo e resultados de backtest.

Guardar `query_fingerprint` e permitir reabrir a análise com o mesmo escopo. Resultados alterados por novos dados devem criar nova execução, não substituir silenciosamente um relatório exportado anteriormente.

## 9. Apresentação profissional

A interface deve ser orientada por perguntas e tarefas, não por uma parede de gráficos. Começar com uma visão executiva e oferecer caminhos separados: Descrever, Explorar, Diagnosticar e Prever. Incluir modelos prontos de análise para rentabilidade, publicidade, estoque, preço e vendas; permitir filtros globais, comparação de períodos, salvar visualização e exportar o resultado.

Toda tela deve oferecer: resumo, filtros, estado de dados, visualizações apropriadas ao tipo de análise, tabela detalhada, drill-down, painel “como este número foi calculado”, pendências de dados e exportação reproduzível. Priorizar linguagem clara, layouts consistentes, acessibilidade, responsividade, empty states explicativos e progressive disclosure.

## 10. Referências técnicas

- Microsoft Power BI — [Star schema](https://learn.microsoft.com/power-bi/guidance/star-schema): separar dimensões de filtragem e fatos de sumarização, mantendo grão consistente.
- Microsoft Power BI — [Guidance](https://learn.microsoft.com/power-bi/guidance): boas práticas de modelagem, DAX, BLANK e desempenho.
- dbt — [Data tests](https://docs.getdbt.com/docs/build/data-tests): testes de unicidade, não nulos, domínio e integridade referencial.
- Apache ECharts — [Dataset](https://echarts.apache.org/handbook/en/concepts/dataset/) e [Data Transform](https://echarts.apache.org/handbook/en/concepts/data-transform/): dataset declarativo e transformações de visualização; cálculos financeiros continuam no backend.
- FastAPI — [Background Tasks](https://fastapi.tiangolo.com/tutorial/background-tasks/): para tarefas leves; trabalhos pesados devem usar worker/queue como Celery conforme a própria documentação orienta.
