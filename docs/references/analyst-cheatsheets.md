# Referência: lâminas de atalhos do analista (80/20)

**Status:** material de estudo. Não é especificação, não é catálogo de dependências e
não altera o `AGENTS.md`.

**Origem:** quatro lâminas recebidas no chat em 06/12/2026. A lâmina de SQL identifica
autoria (Bruno Franco — "Dados sem enrolação", edição #01); as demais não trazem crédito
visível. Este arquivo é um resumo crítico com atribuição, não uma reprodução das imagens.

**Como usar:** checklist de cobertura e vocabulário. Nada daqui é copiado para o runtime.
A fonte de verdade continua sendo `metrics/metric_catalog.yml`, `metrics/analysis_catalog.yml`,
`powerbi/measures.dax` e o código em `backend/app`.

---

## 1. As funções que resolvem a maior parte do dia

### 1.1 Excel — 14 funções listadas

| Grupo | Funções |
|---|---|
| Busca | `XLOOKUP`, `VLOOKUP`, `INDEX` + `MATCH` |
| Agregação | `SUM`, `COUNT`, `AVERAGE`, `SUMIF` / `SUMIFS`, `COUNTIFS` |
| Lógica | `IF` |
| Texto | `LEFT`, `RIGHT`, `MID`, `TRIM`, `LEN` |

**Leitura para o projeto:** esse repertório é o que o vendedor usa para montar os
relatórios que importamos. Ele importa como **vocabulário de planilha**, não como
implementação: o importador lê o valor em cache e nunca executa fórmula, macro ou VBA
(`AGENTS.md` §5.12). Colunas auxiliares com `VLOOKUP` chegam como valor calculado; se a
fórmula não tiver cache, a linha é sinalizada, não recalculada.

### 1.2 Power BI (DAX) — 12 funções listadas

`SUM`, `COUNT`, `DISTINCTCOUNT`, `AVERAGE`, `CALCULATE`, `IF`, `SWITCH`,
`SAMEPERIODLASTYEAR`, `DATEADD`, `TOTALYTD`, `FILTER`, `ALL`.

**Leitura para o projeto:** cobre o núcleo de `powerbi/measures.dax` (contexto de filtro,
comparação temporal e acumulado). Faltam duas peças que o projeto exige e que a lâmina
omite:

- `DIVIDE` em vez de `/`, devolvendo BLANK quando o denominador é zero ou ausente;
- a convenção de **pontos percentuais**: a medida devolve `ratio * 100` e o formato é
  `0.00"%"`, sem multiplicar de novo na tela (`AGENTS.md` §12, DAX).

Nunca somar snapshots de estoque nem usar relação bidirecional sem ADR.

### 1.3 SQL — 15 declaradas, 14 listadas na lâmina

| Bloco | Itens |
|---|---|
| Consulta | `SELECT`, `WHERE`, `GROUP BY`, `ORDER BY`, `LIMIT` / `TOP` |
| Agregação | `SUM`, `COUNT`, `MIN` / `MAX` |
| Junção | `INNER JOIN`, `LEFT JOIN` |
| Janela | `ROW_NUMBER`, `RANK`, `LAG`, `LEAD` |

**Leitura para o projeto:** é o repertório correto para série, ranking, variação e
agregação. Duas ressalvas importantes:

1. **Razão entre somas, não média de percentuais.** CTR, CPC, ACOS, ROAS e TACOS são
   calculados sobre os totais do período (`SUM(numerador) / SUM(denominador)`), nunca
   pela média das taxas diárias.
2. **Denominador protegido.** O guia não mostra `NULLIF`; toda razão precisa de
   `SUM(x) / NULLIF(SUM(y), 0)` para não inventar divisão por zero.

Além disso, neste produto SQL livre não é aceito da UI, do MCP ou de LLM: a consulta é
compilada a partir de dimensões, métricas e filtros permitidos (`AGENTS.md` §6.12).

### 1.4 Pandas — 12 métodos listados

`read_csv()`, `read_excel()`, `head()`, `info()`, `describe()`, `groupby()`,
`sort_values()`, `value_counts()`, `merge()`, `apply()`, `fillna()`, `dropna()`.

**Leitura para o projeto:** a stack tabular é **Polars + DuckDB + PyArrow + Pandera**,
não Pandas. Mais importante: `fillna()` e `dropna()` são exatamente o que as regras
financeiras proíbem — nulo não vira zero e linha não desaparece sem registro. O conceito
de exploração (`head`, `describe`, `groupby`, `merge`) é útil; os métodos, não.

---

## 2. As 25 bibliotecas Python

A lista é uma trilha introdutória por categoria. A coluna "No projeto" diz o que este
repositório realmente usa.

| # | Biblioteca | Categoria na lâmina | No projeto |
|---|---|---|---|
| 1 | NumPy | Matemática | Em uso (declarada) |
| 2 | Pandas | Análise de dados | **Fora** — substituída por Polars |
| 3 | Matplotlib | Visualização | Fora do runtime (gráfico no browser) |
| 4 | Seaborn | Visualização | Fora |
| 5 | Requests | Web | Fora — o cliente HTTP é `httpx` |
| 6 | BeautifulSoup | Extração web | Fora — não há scraping |
| 7 | Selenium | Automação | Fora — não há E2E de browser hoje; a diretriz é Playwright, não Selenium |
| 8 | Flask | Framework web | Fora — FastAPI |
| 9 | Django | Framework web | Fora — FastAPI |
| 10 | FastAPI | Framework web | Em uso |
| 11 | SQLAlchemy | Banco de dados | Em uso |
| 12 | Psycopg2 | Banco de dados | Em uso na versão 3 (`psycopg[binary]`) |
| 13 | PyMySQL | Banco de dados | Fora — sem MySQL |
| 14 | Redis-py | Banco de dados | Em uso (`redis`, com Celery) |
| 15 | OpenCV | Visão computacional | Fora |
| 16 | Pillow | Imagens | Fora |
| 17 | Scikit-learn | Aprendizado de máquina | Planejada (extra `analytics`) |
| 18 | TensorFlow | Aprendizado profundo | Fora do MVP |
| 19 | PyTorch | Aprendizado profundo | Fora do MVP |
| 20 | Streamlit | Aplicativos de dados | Fora — React |
| 21 | Rich | Ferramentas de desenvolvimento | Fora |
| 22 | Typer | Ferramentas de desenvolvimento | Fora — scripts usam `argparse` |
| 23 | Pydantic | Ferramentas de desenvolvimento | Em uso |
| 24 | Celery | Tarefas assíncronas | Em uso |
| 25 | Loguru | Utilitários | Fora — logging padrão + OpenTelemetry |

**O que a lâmina não mostra e este projeto usa:** Polars, DuckDB, Pandera, PyArrow,
Alembic, httpx, pytest, openpyxl, pdfplumber. É a diferença entre "aprender Python para
dados" e "operar um pipeline financeiro com contrato, tipagem e proveniência".

---

## 3. Guia rápido de SQL

Seis blocos, com a leitura aplicada ao projeto:

| Bloco | Conteúdo | Uso aqui |
|---|---|---|
| 1. Consultando | `SELECT`, `FROM`, `WHERE`, `DISTINCT`, `LIMIT` | Filtro por workspace/perfil/período e paginação |
| 2. Agregando | `COUNT`, `SUM`/`AVG`, `MIN`/`MAX`, `GROUP BY`, `HAVING` | Totais por dia, mês, campanha e SKU |
| 3. Juntando | `INNER JOIN`, `LEFT JOIN`, `UNION ALL`, `ON a.id = b.id` | Pedido ↔ item ↔ anúncio, sempre por ID, nunca por título |
| 4. Tratando | `CASE WHEN`, `COALESCE`, `CAST`, `DATE_TRUNC` | Status, nulos explícitos, tipos e agregação mensal |
| 5. Janela | `ROW_NUMBER`, `RANK`, `LAG`/`LEAD`, `SUM() OVER` | Deduplicação, ranking, variação e acumulado |
| 6. Organizando | `WITH` (CTE), `ORDER BY`, subquery, `CREATE VIEW` | Camada Silver/Gold legível e reutilizável |

**Cuidados que a lâmina não cobre:**

- `DISTINCT` não corrige fan-out; o join precisa estar no grão certo antes de agregar.
- `COALESCE` não pode transformar custo ausente em zero silencioso.
- `UNION ALL` entre fatos de grãos diferentes infla totais; pré-agregue antes.
- `LIMIT` sem `ORDER BY` estável não é paginação confiável.
- Views e marts respeitam workspace; filtro de tenant não é opcional.

---

## 4. Data storytelling: tipos de gráfico

| Gráfico | Quando usar (lâmina) | Exemplo (lâmina) | No projeto |
|---|---|---|---|
| Barras | Comparar quantidades entre categorias | Vendas de produtos diferentes | `bar` e `hbar` calculados no servidor (`visuals.py`) e renderizados em `VisualCard.tsx` |
| Linha | Tendência ao longo do tempo | Evolução no tempo | `line`; só com dois ou mais períodos declarados |
| Pizza | Proporções e percentagens | Representatividade | **Não implementado de propósito**: parte-de-todo com muitas categorias lê melhor em barra ordenada |
| Dispersão | Relação entre variáveis | Correlação entre duas informações | `scatter`; associação não é causalidade |
| Histograma | Distribuição dos dados | Continuidade | Implementado com binning no servidor |
| Mapa | Dados geoespaciais | Desempenho de vendas | **Não implementado**: falta dado geográfico confiável por site/UF |
| Mapa de calor | Densidade e padrões | Pontos críticos de atividade | `HeatmapBlock` no app legado; não é visual do motor novo |
| Waterfall | Decompor um total em etapas | Receita → custos → Ads → contribuição | Implementado como ponte de resultado; só publica quando reconcilia |
| Funil | Etapas sequenciais do mesmo processo | Impressões → cliques → vendas atribuídas | Implementado com contagens do mesmo processo |

**Leitura para o projeto:**

- **Pizza:** para parte-de-todo com muitas categorias, barra ordenada lê melhor. Não vale
  adicionar pizza só porque a lâmina lista.
- **Mapa:** só faz sentido quando houver dado geográfico confiável por site/UF; hoje não
  há. Não prometer.
- **Histograma:** útil para distribuição de margem por SKU e de prazo de envio; o binning
  é feito no servidor, não no componente.
- **Waterfall e funil:** eram as duas lacunas reais da lâmina e agora existem no motor:
  a ponte de resultado recusa publicar etapas que não fecham e o funil exige impressões,
  cliques e unidades do mesmo processo.
- **Recomendação de gráfico:** cada visual devolve `guide.when_to_use`, `guide.example` e
  `guide.avoid`; a tela mostra a orientação junto do gráfico, não em um manual separado.

Regra que vale para todos: o componente só apresenta. ECharts não calcula ACOS, ROAS,
TACOS, CPC nem margem; recebe o dado já agregado pela API semântica.

---

## 5. O que virou produto nesta entrega

Tradução aplicada da lâmina para o runtime, sem copiar biblioteca nem SQL:

| Capacidade da lâmina | Implementação real | Onde |
|---|---|---|
| Agregar, ranquear e comparar (`SUM`, `RANK`, `LAG`) | Análise rápida por dimensão × métrica allowlisted, com ranking, participação, período anterior e acumulado no ano | `POST /api/v1/analytics/quick` |
| `describe` / `value_counts` / missingness | Perfil do recorte por entidade: contagem, ausentes, mínimo, mediana, P90 e máximo | `build_profile` em `visuals.py`; bloco “Perfil do recorte” |
| `SUMIFS` / `COUNTIFS` / `GROUP BY` | Filtros de SKU, campanha, anúncio e perfil; grão conta/SKU/campanha/anúncio | `run_quick_analysis` |
| `TOTALYTD` / `SAMEPERIODLASTYEAR` | Acumulado do ano e comparação com o período anterior; sem período comparável retorna `unavailable` | `run_quick_analysis` em `analysis_engine.py` |
| Waterfall / funil / histograma | Ponte de resultado, funil de Ads e distribuição por faixa | `visuals.py` e `VisualCard.tsx` |
| Storytelling | Cada visual entrega título, manchete, leitura, ação, “quando usar” e “evitar” | `CHART_GUIDE` + `VisualCard` |
| SQL protegido | Nenhuma rota aceita SQL, tabela, expressão ou caminho; dimensão/métrica são allowlists | `QUICK_DIMENSIONS` / `QUICK_METRICS` |
| Razão entre somas | ACOS, TACOS, ROAS e margem usam `SUM(numerador)/SUM(denominador)`; participação não se aplica a razão | `run_quick_analysis` |
| Nulo não é zero | Métrica sem valor retorna `unavailable`; período maior que o recorte não é rateado | `_select_period`, `_metric_value` |

O que continua fora, com motivo: pizza (leitura pior para muitas categorias), mapa (sem
dado geográfico confiável), Pandas (`fillna`/`dropna` proibidos e stack é Polars/DuckDB)
e SQL livre (compilação por allowlist).

---

## 6. Checklist rápido

Antes de adotar qualquer item destas lâminas:

- [ ] A biblioteca já está no `pyproject.toml`? Se não, há justificativa medida?
- [ ] O cálculo usa `Decimal`/`NUMERIC` e razão entre somas?
- [ ] O denominador está protegido com `NULLIF`/`DIVIDE`?
- [ ] Nulo permanece nulo (`unavailable`/`partial`), sem `fillna(0)`?
- [ ] O join está no grão correto e sem fan-out?
- [ ] O gráfico tem unidade, moeda, período, fonte e cobertura?
- [ ] A consulta é compilada por allowlist, sem SQL livre?
- [ ] Nenhuma fórmula de planilha é executada e nenhuma célula exportada vira fórmula?

Se alguma resposta for "não", o item é material de estudo — não uma instrução de
implementação.
