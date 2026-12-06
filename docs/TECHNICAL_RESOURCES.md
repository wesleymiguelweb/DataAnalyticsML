# TECHNICAL_RESOURCES.md — Recursos de engenharia, semântica e visualização

Este documento define como Context7, SQL, Python, DAX, MCP, testes e visualizações trabalham juntos. A regra principal é: **uma única definição de cada indicador, aplicada em todas as telas, APIs, MCPs e exportações**.

## 1. Papel de cada tecnologia

| Recurso | Papel no produto | O que não deve fazer |
|---|---|---|
| Context7 MCP | Fornecer documentação atual das bibliotecas ao OpenCode durante desenvolvimento | Não é banco, motor de cálculo ou fonte de dados do vendedor |
| SQLite local / PostgreSQL hospedado + SQL | Persistência relacional conforme o perfil de execução, transações, filtros, joins, agregações e isolamento | Não receber SQL arbitrário do navegador ou de prompts de IA |
| DuckDB | Consultar CSV/Parquet/Arrow e fazer profiling/transformações locais com SQL | Não substituir o ledger transacional; no perfil hospedado, não substituir PostgreSQL |
| Python | Orquestrar ingestão, validação, regras de domínio, cálculos e workers | Não executar código arbitrário recebido em arquivos/prompts |
| Polars | ETL tabular e transformações lazy/streaming quando suportadas | Não implementar fórmulas de negócio divergentes das métricas canônicas |
| Pandera + Pydantic | Validar datasets/DataFrames e contratos de API | Não inferir silenciosamente relações ambíguas |
| dbt Core | Organizar modelos SQL, dependências, testes de dados, documentação e lineage da Gold | Não substituir as transações do domínio ou o ledger financeiro |
| DAX / Power BI | Exportar e validar medidas para modelos semânticos Power BI/Analysis Services | Não ser o motor de cálculo das telas internas |
| Apache ECharts | Renderizar visualizações analíticas interativas | Não agregar ou recalcular métricas de forma independente no browser |
| OpenAPI + openapi-typescript + Zod | Contratos tipados e validação runtime das respostas analíticas no frontend | Não criar um contrato independente por componente |
| TanStack Query/Table/Virtual | Estado/cache de consultas, tabelas, filtros e grandes listas | Não alterar a semântica dos filtros ou métricas do backend |
| OpenTelemetry | Traces, métricas técnicas e correlação de operações | Não registrar tokens, dados pessoais ou conteúdo bruto sensível |
| Hypothesis + Pytest + Playwright | Testes unitários, propriedades matemáticas e fluxos ponta a ponta | Não substituir reconciliação de negócio com dados conhecidos |

## 2. Context7 no OpenCode

A configuração do projeto está em `opencode.jsonc`: Context7 está disponível como MCP remoto; `postgres-dev` e `powerbi-authoring-local` ficam configurados, mas desabilitados por padrão. Nenhuma credencial é gravada no arquivo.

Configuração inicial sugerida:

```bash
npx ctx7 setup --opencode
opencode mcp list
opencode mcp auth context7
```

Se o Context7 já estiver conectado por `opencode.jsonc`, verificar o estado antes de instalar outro plugin/servidor. Não manter duas instalações duplicadas. A autenticação deve ocorrer pelo fluxo OAuth do client ou por variável de ambiente; nunca salvar API key no Git. O OpenCode v2 usa `mcp.servers`; para outra versão, confirmar o schema antes de editar a configuração.

### Regra de uso pelo agente

1. Antes de escolher, instalar, atualizar ou utilizar uma biblioteca, resolver a biblioteca correta no Context7.
2. Consultar a documentação para a versão efetivamente instalada e para o caso de uso específico.
3. Confirmar também a documentação oficial do fornecedor para APIs externas, PostgreSQL, Power BI e Mercado Livre.
4. Não aceitar snippet do Context7 como verdade sem conferir versão, imports, assinatura e compatibilidade com o projeto.
5. Registrar decisões relevantes em ADR ou documentação técnica.

Bibliotecas prioritárias: FastAPI, Pydantic, SQLAlchemy, Alembic, Polars, DuckDB, Pandera, PyArrow, dbt, React, TanStack Query, TanStack Table, TanStack Virtual, Apache ECharts, Playwright, OpenTelemetry e MCP Python SDK.

## 3. SQL: persistência, analytics e segurança

### 3.1 Separação de responsabilidades

- SQLite: persistência relacional no perfil local padrão; aplicar o schema versionado descrito na ADR 0002. Dinheiro deve continuar serializado sem perda de precisão.
- PostgreSQL: fonte persistente do perfil hospedado, com dados transacionais, identidade, workspaces, permissões, custos históricos, orçamento/ledger, lotes e consultas multiusuário.
- DuckDB: profiling de arquivos e SQL analítico local sobre CSV, Parquet, Arrow e DataFrames. Usar conexões por tarefa e diretórios temporários isolados por workspace. A publicação de Bronze/Gold continua pendente no perfil local.
- SQLAlchemy 2: query builder/ORM e transações no backend quando aplicável.
- Alembic: migrations versionadas no perfil PostgreSQL hospedado; não declarar o schema local SQLite como já migrado por Alembic.
- dbt Core + adaptador PostgreSQL: transformações SQL Silver/Gold, testes e documentação do perfil hospedado quando o modelo estabilizar.

### 3.2 Segurança SQL

- Parametrizar todos os valores. Nunca interpolar strings de usuário em SQL.
- Nomes de colunas, tabelas, métricas e ordenações devem vir de allowlists/catálogo semântico, não de input livre.
- A API de analytics recebe uma DSL limitada (`dimensions`, `metrics`, `filters`, `date_range`, `sort`, `page`) e compila para SQLAlchemy. Não recebe SQL bruto.
- Aplicar `workspace_id`/tenant no servidor em toda consulta. No perfil hospedado, usar Row-Level Security no PostgreSQL como defesa adicional, com contexto de sessão configurado e testado.
- O MCP do produto chama casos de uso da aplicação. Não conecta diretamente ao banco e não fornece ferramenta de SQL arbitrário.
- Para inspeção de desenvolvimento com MCP PostgreSQL (`postgres-dev` em `opencode.jsonc`), ativar somente sob demanda e usar banco local/sandbox, perfil `access_mode: ro` e role PostgreSQL `SELECT`-only com acesso às views necessárias. O servidor Microsoft requer Node.js 22+; não conectar produção ao agente.
- Usar transações explícitas nas operações financeiras; alocações/transferências do ledger devem ser atômicas e idempotentes.
- Criar índices a partir de filtros/joins medidos. Validar consultas com `EXPLAIN (ANALYZE, BUFFERS)` em ambiente de teste, nunca em produção sem controle.

Exemplo de agregação correta de ACOS (razão entre somas): ver `sql/semantic_query_example.sql`.

## 4. Python: processamento e cálculos

- Python 3.11+ como runtime inicial; resolver versão de produção e dependências via Context7 e lockfile.
- `Decimal` na lógica financeira; `NUMERIC/DECIMAL` no PostgreSQL hospedado e representação decimal sem perda no SQLite local; não converter dinheiro para `float` em nenhuma etapa.
- API e contratos com Pydantic; funções de domínio puras sempre que possível.
- Polars Lazy API para leitura, projeção, filtros, unpivot/pivot, joins e agregações em lote.
- DuckDB para SQL sobre arquivos e intermediários, com pushdown de projeções/filtros quando aplicável.
- Arrow/Parquet para transporte e armazenamento intermediário tipado, incluindo decimal128 quando apropriado.
- Pandera com extra `polars` (`pandera[polars]`) para contratos de DataFrames Polars e regras entre colunas; Pydantic para entrada/saída da API.
- NumPy/SciPy para estatística; scikit-learn somente quando houver justificativa, validação temporal e baseline simples.
- Nunca usar `eval`, `exec`, notebooks enviados pelo usuário, macros de Excel ou scripts embutidos como entrada executável.
- Tarefas pesadas executadas por worker com checkpoint, retry idempotente, timeout, status e métricas.
- Datas usam timezone explícito; moedas têm código ISO e regra de conversão registrada.

## 5. Camada semântica e catálogo de métricas

`metrics/metric_catalog.yml` é a fonte declarativa de nomes, descrições, fórmula, unidade, grão, fatos de origem, agregação, nulidade e cobertura.

Regras:

1. A API, os cards, tabelas, gráficos, alertas, exports e MCP consomem o mesmo `metric_id` e versão.
2. O cálculo canônico será implementado no backend/SQL do domínio; não duplicar fórmula em componente React.
3. Cada razão é calculada como `SUM(numerador) / NULLIF(SUM(denominador), 0)` no escopo filtrado; não usar média simples de percentuais.
4. Métricas não aditivas (percentuais, CPC, ticket médio, cobertura) devem declarar o método de re-agregação.
5. Métricas snapshot, como estoque, usam última observação válida por entidade no período, não soma de snapshots de dias diferentes.
6. Se numerador, denominador, moeda, grão, janela de atribuição ou cobertura forem incompatíveis, retornar `unavailable`/`partial`, não valor fabricado.
7. API monetária devolve decimal serializado como string ou tipo decimal suportado sem perda; frontend formata, não recalcula. Valores de unidade `percent` seguem `percentage_points`: `7.2` significa `7,2%`, e a UI acrescenta o símbolo sem multiplicar novamente por 100.
8. Guardar versão de fórmula e vigência. Uma alteração cria nova versão e permite reproduzir resultados históricos.

## 6. DAX e Power BI

DAX é uma linguagem de fórmulas para modelos tabulares, incluindo Power BI e Analysis Services. Suas medidas são avaliadas dinamicamente conforme o contexto de filtro. Por isso:

- O produto usa os serviços Python e o catálogo semântico como motor oficial das telas internas; SQLite ou PostgreSQL é escolhido pelo perfil de execução.
- O conector Power BI exporta dimensões, fatos, relacionamentos e medidas DAX a partir do mesmo catálogo.
- As medidas DAX de exemplo estão em `powerbi/measures.dax`; nomes de tabela/coluna são um contrato de exportação e só podem ser alterados junto com o gerador do modelo.
- Relacionamentos no modelo Power BI seguem estrela, chaves únicas nas dimensões e direção de filtro controlada; evitar relações bidirecionais sem justificativa.
- Medidas DAX devem usar `DIVIDE`, preservar `BLANK()` para denominador zero e declarar medidas de estoque como snapshots. TACOS padrão é de perfil; TACOS por SKU só pode usar gasto mapeado/alocado àquele SKU, com estado verificado/estimado explícito.
- Criar testes de paridade: mesma fixture, filtros, moeda, grão e janela devem produzir resultados equivalentes no motor nativo e no Power BI.
- A integração Power BI é opcional. Sem Power BI configurado, todas as telas e cálculos do produto continuam funcionando.
- O Power BI Authoring MCP (`powerbi-authoring-local` em `opencode.jsonc`) é uma ferramenta opcional de desenvolvimento para criar/refatorar modelos e validar DAX em sandbox. Está desabilitado por padrão, pode alterar modelos, exige autorização explícita e não deve ser habilitado implicitamente em produção. A documentação Microsoft indica implantação local geralmente disponível, enquanto o endpoint hospedado está em preview. Para consumo conversacional de modelos semânticos, seguir a recomendação Microsoft vigente para Fabric IQ, não confundir com o servidor de autoria.

## 7. Contrato único para telas e visualizações

O contrato TypeScript de referência está em `frontend/contracts/analytics.ts`; deve ser gerado/alinhado com o OpenAPI e consumido em todas as telas. Toda resposta de consulta analítica deve compartilhar envelope semelhante a:

```json
{
  "status": "ok | partial | unavailable",
  "query_fingerprint": "sha256:...",
  "metric_catalog_version": "1.4.0",
  "filters_applied": {},
  "grain": "profile_day_campaign",
  "currency": "BRL",
  "timezone": "America/Sao_Paulo",
  "data_as_of": "2026-01-01T00:00:00Z",
  "calculated_at": "2026-01-01T00:00:00Z",
  "coverage": "complete_actual | partial_actual | manual_completed | estimated | unavailable",
  "quality": {"passed": true, "warnings": []},
  "lineage": {"pipeline_run_ids": [], "source_ids": []},
  "data": []
}
```

O exemplo é ilustrativo. Implementar schema tipado, com datas reais, valores decimais sem perda, paginação e detalhes próprios da consulta.

### Regras de consistência entre componentes

- KPI, tabela, gráfico, alerta, drill-down e exportação devem chamar a mesma query semântica para filtros equivalentes.
- Manter um estado global tipado para período, workspace, perfis/contas, origem, moeda, fuso, categoria e entidades selecionadas.
- Serializar filtros de forma canônica; gerar `query_fingerprint` para auditar que componentes equivalentes consultaram o mesmo escopo.
- Filtros, ordenação, paginação, agrupamento e agregações de grandes datasets são server-side. Não filtrar uma página local e apresentá-la como total do dataset.
- Se o browser receber um conjunto pequeno completo, operações client-side podem ser usadas, desde que todos os componentes usem exatamente o mesmo conjunto/filtros.
- Gráficos não calculam ACOS/ROAS/CPC/CVR por conta própria: recebem os pontos já calculados e os metadados de agregação do backend.
- Tooltip deve exibir métrica, fórmula resumida, unidade/moeda, grão, período, origem, `data_as_of`, cobertura e indicação `actual`/`estimated`.
- Não converter `null` em zero, nem arredondar valores antes da agregação. Arredondamento é apenas apresentação.
- Cada visual deve declarar eixo, unidade, escala, origem da série, método de agregação e comportamento para dados ausentes.
- Gráficos acumulados (Pareto/ABC), funis, percentuais e snapshots devem usar semântica específica; não interpolar lacunas nem somar percentuais.
- Export de gráfico/tabela deve reutilizar query fingerprint, filtros e versão semântica da tela.

## 8. Visualização e frontend

Stack recomendada:

- React + TypeScript estrito.
- TanStack Query para cache, estado da consulta, refetch e invalidação por mudança de filtros/mutações.
- TanStack Table para estado de tabelas; TanStack Virtual para listas grandes.
- Apache ECharts (`echarts` + wrapper React) para séries temporais, dispersão, waterfall, heatmap, funil e Pareto.
- `decimal.js` somente quando operações numéricas no frontend forem inevitáveis; preferir valores finais do backend e manter string decimal na API.
- `Intl.NumberFormat` para apresentação localizada sem mudar o valor de negócio; unidades percentuais usam pontos percentuais e sufixo literal `%`, não `style: "percent"` que multiplicaria por 100 novamente.
- Storybook (opcional) para catálogo visual de componentes e estados; Playwright para E2E e snapshots visuais estabilizados.

Componentes obrigatórios em todas as telas:

- `GlobalFilterBar` com período, perfis/contas, origem, moeda e timezone.
- `DataFreshnessBadge` com data da fonte e momento do cálculo.
- `DataQualityBadge` com cobertura real/parcial/estimada/indisponível.
- `MetricCard` com unidade, comparação, fórmula e explicação.
- `MetricDefinitionPopover` que lê o catálogo central.
- `ChartPanel` que recebe resultado semântico, nunca fórmula solta.
- `DataTable` com ordenação, paginação e filtros server-side.
- `ReconciliationPanel` e `LineageDrawer` para explicar origem e diferenças.
- Estados padronizados: loading, empty, unavailable, partial, error, stale e permission denied.

## 9. Qualidade, lineage, observabilidade e performance

- dbt data tests para `unique`, `not_null`, `accepted_values`, `relationships` e testes customizados de negócio.
- Hypothesis para testar invariantes matemáticas e propriedades de funções financeiras.
- Pandera para schema e checks no pipeline Python.
- OpenLineage (integração posterior) para eventos de execução e dependências entre jobs/datasets; lineage de origem/linha continua armazenado internamente desde o MVP.
- OpenTelemetry para traces, métricas e logs correlacionados entre API, banco e workers. Exportar para uma stack como Prometheus/Grafana ou backend OTLP selecionado pelo operador.
- Monitorar latência p50/p95, erro, consultas lentas, filas, falhas/retries, frescor, taxa de linhas inválidas, relações não resolvidas, fan-out, reconciliação e custo computacional.
- Usar materialized views/aggregates somente com regra de atualização e invalidação; manter origem reproduzível.
- Frontend registra erro de renderização, falha de query e duração de interação sem enviar dados financeiros ou PII desnecessários a serviços externos.
- Cache key inclui workspace, perfil/conta, origem, período, moeda, timezone, filtros, grão e versão de métrica.

## 10. Recursos MCP opcionais de desenvolvimento

O MCP do produto (`MCP.md`) é diferente dos MCPs usados pelo OpenCode para desenvolver o código.

- Context7: habilitado no projeto para documentação.
- PostgreSQL MCP (`@microsoft/postgres-mcp`): opcional, apenas em banco local/sandbox e com profile/role `SELECT`-only. A role deve ser read-only no próprio PostgreSQL; não confiar apenas na promessa de read-only do cliente MCP. Não incluir connection string em arquivo versionado.
- Power BI Authoring MCP: opcional e somente para ambiente Power BI de teste. Pode alterar objetos do modelo semântico; usar branch/cópia de modelo, revisão e aprovação antes de aplicar ao workspace compartilhado.
- Não expor Python REPL, shell, filesystem irrestrito, SQL arbitrário ou DAX arbitrário como ferramentas para usuários finais. Ferramentas analíticas externas recebem consultas semânticas limitadas e autorizadas.

## 11. Critérios de qualidade visível ao vendedor

Uma tela só pode ser marcada como pronta quando:

1. O número da tela bate com a API e com a exportação para filtros idênticos.
2. A razão é calculada a partir de somas, e não de média simples de percentuais.
3. O grão e os relacionamentos não causam fan-out.
4. A tela mostra moeda, unidade, período, timezone, fonte, `data_as_of` e cobertura.
5. Valores ausentes permanecem ausentes, não viram zero.
6. O usuário consegue abrir a composição/linhas de origem ou entende por que o drill-down não está disponível.
7. Totais de gráficos, tabelas e cards reconciliam dentro da tolerância explícita.
8. A visualização mantém comportamento correto com filtros vazios, filtros múltiplos, nenhum resultado, dados parciais e permissões limitadas.
9. A tela é navegável por teclado, tem contraste/labels acessíveis e não depende apenas de cor.
10. Testes de componente, API e E2E cobrem os principais estados.


## 12. Quatro tipos de análise e métodos estatísticos

A especificação executável está em `metrics/analysis_catalog.yml`. O mesmo catálogo semântico e os mesmos fatos/dimensões alimentam os quatro tipos:

- **Descritiva:** Polars/SQL para agregações e distribuição; NumPy/SciPy para estatística descritiva. Razões financeiras sempre calculadas sobre somatórios compatíveis.
- **Exploratória:** Polars/SQL, SciPy e ECharts para perfilamento, correlação, distribuição, coortes e segmentos. Mostrar amostras, missingness e filtros; correlação não prova causalidade.
- **Diagnóstica:** SQL/Python para decomposição de variância, waterfall, drill-down, anomalias e ranking de fatores contribuintes. Usar comparação like-for-like e separar hipótese de causa comprovada.
- **Preditiva:** scikit-learn opcional para modelos baseline/regressão; usar walk-forward backtesting, MAE/WAPE, análise de viés, modelo/versão, horizonte e incerteza calibrada. Não treinar/validar com split aleatório de série temporal. Não adicionar Prophet, Spark ou feature store antes de justificar por escala e desempenho.

Cada análise gera um `analysis_run` reproduzível. `metrics/analysis_catalog.yml` determina métodos, visualizações, saídas, limitações e regras comuns. O backend devolve séries/achados e metadados; o frontend apenas mapeia resultado semântico para ECharts/TanStack.

## 13. Complementação manual e qualidade factual

`metrics/manual_input_catalog.yml` é a allowlist de campos manuais. `fixtures/manual_templates/manual_data_completion_template.csv` é o template para entrada em lote e `sql/manual_data_complement_schema.sql` é DDL de referência para discussão/migration, não para execução direta em produção.

- Padrão: preencher lacunas (`supplement_missing_only`), sem sobrescrever dados automáticos.
- Correções exigem aprovação e preservam valor anterior.
- Valor manual aprovado tem origem `manual`; não significa confirmação da API.
- Rateio de custo Ads é `estimated` e não altera o gasto nativo.
- Cada valor temporal tem vigência/snapshot e todos os valores têm unidade/moeda.
- Mudança em entrada manual invalida apenas os marts e análises dependentes.

## 14. Contrato de análise e interface

Cada resposta analítica deve transportar: `analysis_run_id`, tipo, fingerprint, filtros, período, grão, unidade/moeda, amostra, cobertura, qualidade, frescor, lineage, versão de fórmula/modelo, metodologia, avisos e resultado.

Não dizer “100% preciso” para fatos incompletos. O padrão de qualidade é determinismo e reprodutibilidade para a mesma entrada canônica, métricas publicadas com linhagem integral, reconciliação explícita e nenhuma imputação silenciosa. Se a fonte não possui os dados, a métrica fica parcial/indisponível até uma complementação válida.

A UX deve conduzir do resumo à explicação: KPI -> componentes -> registros -> fonte/linha; quando houver lacuna, mostrar uma ação contextual “Completar dados”.

### Referências adicionais

- Microsoft — [Star schema](https://learn.microsoft.com/power-bi/guidance/star-schema): dimensões para filtrar/agrupar e fatos para sumarizar, com grão consistente.
- Microsoft — [Power BI guidance](https://learn.microsoft.com/power-bi/guidance): boas práticas de modelagem e DAX.
- dbt — [Data tests](https://docs.getdbt.com/docs/build/data-tests): unicidade, valores aceitos, não nulos e relacionamentos.
- Apache ECharts — [Dataset](https://echarts.apache.org/handbook/en/concepts/dataset/) e [Data Transform](https://echarts.apache.org/handbook/en/concepts/data-transform/): mapeamento de dados/visual; transformações financeiras continuam no backend.
- FastAPI — [Background Tasks](https://fastapi.tiangolo.com/tutorial/background-tasks/): tarefas leves; trabalho pesado deve usar workers/filas dedicados.
