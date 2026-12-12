# Guia ICD → BI do vendedor Mercado Livre (leitura crítica do curso)

**Origem.** Material de estudo anexado pelo usuário em 12/12/2026: 16 arquivos de aula (slides convertidos para HTML) e 14 notebooks do curso de Introdução à Ciência de Dados (aulas 01 a 15). O material é do curso e **não é versionado** aqui; este guia registra os conceitos e a decisão para o sistema. As duas cópias da Aula 12 têm o mesmo texto; as Aulas 06, 9 e 10 vieram em duas versões com o mesmo conteúdo.

**Como usar.** É estudo, não especificação: `AGENTS.md`, `docs/SPEC.md` e os contratos em `docs/contracts/` prevalecem. Cada linha diz o que o curso ensina, onde isso já existe no repositório e a decisão: **adotar**, **adaptar** (com a regra que muda) ou **rejeitar** (com o motivo). Antes de abrir uma entrega nova, confira a coluna "Onde já existe" para não refazer o que já funciona.

## 1. O caso do curso é o nosso caso

A Aula 01 abre com um gestor de varejo online que quer **maximizar a margem sem perder clientes** e **prever a demanda**, com dados **inconsistentes e espalhados** em vários sistemas, e uma diretoria que pede **KPIs claros e painéis que mostrem o impacto de preço e promoção**. É o vendedor do Mercado Livre deste projeto: relatórios separados (Vendas, Ads, Desempenho das publicações, Evolução do negócio), custo do produto que falta e a pergunta "o Ads se paga?".

As quatro etapas de BI da Aula 9 já são as áreas do app:

| Etapa (Aula 9) | No sistema |
|---|---|
| 1. Coletar e transformar (ETL para um lugar central) | Dados › Importar planilhas → Bronze/Silver/Gold com lote, linha de origem e reversão |
| 2. Descobrir tendências e inconsistências (descritiva, exploratória, estatística, preditiva) | Laboratório SQL e perfil (EDA), desvios e Pareto, projeção com backtest |
| 3. Visualizar para comunicar | Telas com gráfico montado no servidor; História do mês |
| 4. Agir com base nos dados | "O que fazer agora", Onde investir, recomendação de verba — sem escrever no Mercado Livre |

BI descreve "o que aconteceu"; BA estende para "o que vai acontecer e o que fazer" (Aula 9). O sistema faz os dois, mas a parte preditiva só aparece com validação temporal e devolve `insufficient_history` quando o histórico não sustenta.

## 2. Mapa aula → sistema

| Material | O que ensina | Onde já existe | Decisão |
|---|---|---|---|
| Aula 01 — projeto | Título, contexto, **pergunta principal + 1 a 3 secundárias**, bases (fonte, tipo, tamanho, variáveis) | Navegação por pergunta (5 áreas); cada consulta pronta do Laboratório tem `question`; catálogo de relatórios (`backend/app/imports/report_catalog.py`, `docs/GUIA_PLANILHAS.md`) | **Adotar**: tela ou consulta nova declara a pergunta que responde. |
| Aula 03 — tipos de dados | Quantitativo discreto ou contínuo; qualitativo nominal ou ordinal; variável × dado | Tipos SQL das colunas do Laboratório | **Adaptar** (Fase 1): cada coluna diz o seu papel — chave, data, atributo, medida que soma, medida que não soma (razão, média, configuração, contagem distinta). |
| Aula 04 — estatística descritiva | Moda, mediana, quartis, média, amplitude, variância, desvio, frequência, histograma, KDE | Perfil do Laboratório (`backend/app/analytics/lab_profile.py`): mín., mediana, média, máx., p05–p95, IQR, histograma, valores mais frequentes | **Adotar**. Nota: o perfil usa desvio **amostral** (n − 1); a aula calcula a variância populacional (÷ n). |
| Aula 05 — pipeline com pandas | Entrada e saída, filtro, transformação, agrupamento, integração (merge), limpeza; planilha com abas, rodapé e células mescladas; "de onde vieram os dados e como foram calculados?" | Importadores dos relatórios do ML (`backend/app/imports/ml_*`), validação em staging com erro por linha, `data_as_of`, cobertura e origem nas respostas | **Adotar** as perguntas de proveniência. **Adaptar** a limpeza: nada é removido nem preenchido às cegas em dado financeiro. |
| Aula 06 — visualização | Componentes (eixos = dimensões, séries = fatos, título, legenda, dica); análise de comparação, composição e relação; box plot; correlação espúria | Gráficos montados no servidor (`backend/app/analytics/visuals.py`) com tipos permitidos; aviso "correlação não é causa" | **Adotar**. **Adaptar**: o título do gráfico diz a conclusão (Aula 11). Box plot fica para distribuição por grupo, quando houver demanda. |
| Aula 07 — pré-processamento | `isna`/`dropna`/`fillna`, duplicatas, `map`/`replace`/`rename`, `cut`/`qcut`, dummies, label encoding | Normalização na camada Silver; faixas de preço do relatório; o perfil aponta ausentes e linhas repetidas | **Adaptar**: `fillna`, imputação e `drop_duplicates` sem chave são **proibidos** em dinheiro e fatos (ausente fica `unavailable`; deduplicação só por chave estável). Dummies e encoding só numa tabela de modelo (Fase 5). |
| Notebook de EDA | `info`, `describe`, ausentes, duplicados, datas, top 10, `groupby`, pairplot, mapa de correlação, AutoEDA, mapa coroplético | **Laboratório › Perfil** faz o papel do AutoEDA: sem dependência nova, dinheiro em `Decimal`, Spearman e Pearson com n e aviso de amostra pequena | **Adotar**. **Rejeitar** o mapa: os relatórios lidos não trazem geografia confiável e o dado de comprador é minimizado. |
| Notebook Flags (livro de pandas) | `value_counts`; **merge inner/left/right** para ver quem está nas duas bases e quem está só numa; normalização; one-hot; "o importante é o registro do que foi feito" | `anuncio_num` une Vendas, Ads e Desempenho; lineage por lote e linha | **Adotar** (Fase 1): `dim_anuncio` marca em quais relatórios cada anúncio aparece — a matriz do merge inner/left/right. |
| Notebook Churn | Remover ID, duplicados, `SimpleImputer`, `LabelEncoder`, separação treino/teste, padronização ajustada só no treino | Recompra e compradores novos × recorrentes agregados (`negocio_mes`, `negocio_tipo_comprador`) | **Rejeitar** churn por comprador: exige dado pessoal que o app não lê. **Adotar** o princípio "ajustar só no treino" = nada do futuro no ajuste (projeção walk-forward). |
| Notebook xG | Probabilidade de um evento (gol) a partir das características do lance | — | **Adaptar** (Fase 5): "vendas esperadas" por anúncio a partir das visitas, rotulado `estimated`, com backtest. |
| Aula 09 — BI e BA | Pirâmide DIKW; BI é metodologia, não ferramenta; 4 etapas; análise por agentes (padrões e anomalias proativos, recomendação acionável); análise aumentada; BI conversacional (NLQ) | Camada de inteligência read-only com evidência; Consulta livre compilada de listas fechadas; diagnóstico de campanhas com ação | **Adotar** proatividade com evidência. **Rejeitar** NLQ que gere SQL livre por LLM (`AGENTS.md` §6, item 12): pergunta em linguagem natural só se compilar para a consulta de listas fechadas. |
| Notebook 09a — indicadores | Padronizar categorias inconsistentes; indicador **número + variação contra referência**; gauge angular e **bullet** com limiar; funil; radar; série por dia e mês | Indicadores semanais (variação com cor pela direção melhor), Projeção e meta, funil de conversão | **Adotar**. **Adaptar** gauge → bullet (Fase 2). **Rejeitar** radar (escalas e unidades diferentes no mesmo eixo enganam). |
| Notebook 09b — PyGWalker | Exploração arrastando campos | Consulta livre; Laboratório | **Adaptar**: o autoatendimento é por listas fechadas e pelo Laboratório. |
| Aula 10 + notebook Polars | Modo eager × lazy, Parquet; "Polars para ETL repetível, pandas para EDA rápida" | Pipeline em Python puro com `Decimal`; Laboratório em DuckDB (pandas só registra o quadro) | **Registrar a divergência**: o `AGENTS.md` cita Polars e o código não usa. Não reescrever sem medida; ETL pesado futuro com Polars lazy. |
| Notebook cuDF | pandas na GPU | — | **Rejeitar**: a escala local não pede GPU. |
| Notebook Plotly | Histograma, dispersão com facetas, pizza, animação | ECharts com dados prontos do servidor | **Adaptar**. **Rejeitar** pizza para categorias não exclusivas e animação (não ajuda a rotina). |
| Notebooks de API (`requests`) | URL, parâmetros, código de status, `.json()`, erro no corpo, chave em arquivo | Integração ML opcional e read-only, com autenticação, retry, 429 e paginação centralizados | **Adotar** o fluxo. **Rejeitar** chave em arquivo texto ou no chat. |
| Streamlit / Plotly Dash (Aulas 10 e 11) | Data apps em Python | React + FastAPI | **Rejeitar**: seria uma segunda stack. |
| Aula 11 — storytelling | Público; insights; **Big Idea**; só os dados que sustentam a mensagem; visual adequado; tirar ruído; destacar; concluir e **recomendar ação** | **História do mês** (`backend/app/analytics/story.py`): manchete, o que aconteceu, por que mudou, cascata de cada R$ 100, Ads, marcas, o que fazer agora, quanto confiar | **Adotar** como critério de aceite de tela nova: cada gráfico com uma frase-conclusão e a ação sugerida com evidência. |
| Aula 12 — DW e pipeline | OLTP × OLAP; não consultar o transacional; copiar validando, com lista de exceções; histórico "eterno"; ETL × ELT; **fato e dimensão**; estrela, floco de neve, **constelação de fatos**; camada semântica; data mart | Bronze/Silver/Gold; Laboratório em DuckDB em memória (cópia de leitura, ADR 0013); catálogo semântico (`metrics/metric_catalog.yml`) | **Adotar** (Fase 1): dimensões conformadas e matriz de barramento no Laboratório. |
| Notebook Olist (estrela) | Fato = evento que cresce, com métricas e chaves; dimensão = contexto estável, com menos linhas; conferir o grão da fato e a unicidade das dimensões; OLAP "receita por estado" | — | **Adotar** (Fase 1) as conferências como testes e consulta pronta. |
| Notebook SQLAlchemy | `to_sql`, `read_sql`, `CASE WHEN`, leitura remota com `LIMIT` | Laboratório (só `SELECT`) | **Adotar** o SQL de leitura e `CASE WHEN` para criar indicadores. **Rejeitar** `to_sql(if_exists="replace")` em dado financeiro: o histórico é append-only, com lineage. |
| Aula 14 — modelos | Pipeline de treino; regressão como estatística × como ML; RMSE e R²; sobreajuste; classificação e matriz de confusão; KNN, árvore, regressão logística e limiar | Projeção com backtest walk-forward (MAPE) e baselines (`backend/app/analytics/projection.py`) | **Adaptar** (Fase 5): nunca `train_test_split` aleatório em série temporal; sempre baseline; `insufficient_history` quando faltar história. |
| Aula 15 — AutoML e agrupamento | AutoGluon; K-means (escolher K, sensível a outlier); DBSCAN (densidade, ruído) | — | **Adaptar** (Fase 4): segmentação exploratória de anúncios. **Rejeitar** AutoML (opaco e pesado). |

## 3. Regras do curso que viram regra do sistema

- **Fato mede, dimensão descreve; cada "por" é uma dimensão** (Aula 12). Quem cruza relatórios agrega cada fato no seu grão e junta pelas dimensões conformadas.
- **Agregar antes de juntar**: juntar fatos de grãos diferentes multiplica linhas (fan-out) e infla receita e gasto.
- **Razão das somas**: indicador derivado (ROAS, ACOS, conversão, ticket) é recalculado a partir das somas, nunca pela média de percentuais.
- **Correlação não é causa** (Aulas 06 e 09): toda saída exploratória diz isso.
- **Separar o transacional do analítico** (Aula 12): o SQL do usuário só vê cópias de leitura.
- **Ajustar só no treino e validar no tempo** (notebook Churn, Aula 14): nada do futuro entra no ajuste.
- **Registrar o que foi feito** (notebook Flags): lote, linha de origem, versão do mapeamento e `fingerprint`.

## 4. Práticas do curso que não entram

`fillna` ou imputação em dinheiro e fatos; `drop_duplicates` ou `dropna` sem chave; `to_sql(..., if_exists="replace")`; pizza para categorias não exclusivas; radar com escalas diferentes; mapa sem geografia confiável; chave de API em arquivo; NLQ por LLM gerando SQL; AutoML; Streamlit ou Dash como segunda stack; `train_test_split` aleatório em série temporal.

## 5. Fases (uma capacidade por entrega)

| Fase | Entrega | Base no curso | Aceite | Situação |
|---|---|---|---|---|
| 1 | **Modelo dimensional no Laboratório**: `dim_data`, `dim_anuncio`, `dim_campanha`; papel de cada coluna (chave, data, atributo, soma, não somar); consultas prontas de cobertura de chaves e do calendário. Contrato: `docs/contracts/lab.md` | Aulas 03 e 12; notebooks Olist e Flags | Chave única por dimensão; fato e dimensão juntam sem fan-out; `data_as_of` não muda; testes e contrato | **Entregue** |
| 2 | Meta em bullet na Projeção e meta (realizado, projeção validada, meta) | Notebook 09a | Sem meta, sem bullet; projeção não validada aparece como tal | Pendente |
| 3 | Dia fora do padrão (vendas, visitas, gasto) contra o mesmo dia da semana, por mediana e MAD | Aula 09 (anomalias proativas) | Só com 8 ou mais semanas; texto descritivo, sem causa | Pendente |
| 4 | Segmentação exploratória de anúncios: quadrantes (tráfego × conversão) e, no Laboratório, K-means ou DBSCAN com variáveis padronizadas e K justificado | Aula 15 | Mínimo de anúncios; ruído do DBSCAN listado como "fora do padrão" | **Parcial**: K-means com K escolhido pela silhueta (o menor K aceitável), variáveis em log e padronizadas, mínimo de 60 anúncios, aviso de estrutura fraca, nome único por perfil. Fica de fora DBSCAN e os quadrantes tráfego × conversão (dependem do relatório de desempenho das publicações). Ver `docs/contracts/ads_intelligence.md` |
| 5 | Vendas esperadas por anúncio (xG adaptado) com baseline e backtest temporal | Aula 14; notebook xG | Rótulo `estimated`, erro medido, `insufficient_history` | **Parcial**: o esperado por anúncio **dentro da campanha** (pedidos esperados = cliques × conversão dos irmãos, com teste binomial e correção de múltiplos testes) existe na tela Anúncios de Ads, mas é comparação, não previsão. Previsão por anúncio segue pendente: o relatório de Ads é um período só e a tela diz `indisponível` com o motivo |

### O que a tela Anúncios de Ads aproveitou do curso

Escolher K e ler a silhueta (K-means, Aula 15), o princípio de **não ajustar com o que se quer julgar** (o anúncio fora da própria referência, como "ajustar só no treino"), **correlação não é causa** (a decomposição do ROAS é identidade; perfis e termos são associação) e **o registro do que foi feito** (semente, versão e regras na resposta). Ficaram de fora do que o curso mostra: AutoML, imputação de dinheiro e `train_test_split` aleatório (ver seção 4). A estatística inferencial (intervalo de confiança, teste binomial, correção de múltiplos testes) não vem de uma aula específica do curso: é a forma de dizer "isso pode ser acaso" que o dado exige. Decisão: `docs/adr/0020-inteligencia-de-anuncios-de-ads.md`.

## 6. O que já existia antes desta leitura (não refazer)

- EDA automática → `backend/app/analytics/lab_profile.py` (Laboratório › Perfil).
- Storytelling → `backend/app/analytics/story.py` (História do mês).
- Previsão com validação temporal → `backend/app/analytics/projection.py` (walk-forward, MAPE, baselines).
- Indicador com variação contra referência → `backend/app/analytics/weekly_indicators.py`.
- Pareto, concentração e desvios → `backend/app/analytics/deviation_analysis.py` e a análise 80/20.
- Outlier robusto (mediana e MAD) → `backend/app/analytics/statistics.py`.
- Autoatendimento → Consulta livre (`backend/app/analytics/query_engine.py`) e Laboratório SQL (ADR 0013).
