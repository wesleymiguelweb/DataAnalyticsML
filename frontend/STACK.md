# Frontend — stack de dados e visualização

> **Estado:** padrões desejados. `openapi-typescript`, `decimal.js`, MSW e TanStack Virtual não estão instalados; Vitest e Testing Library estão (`npm test`). O app em uso fica em `src/` (a arquitetura vigente está na ADR 0012); confirme em `package.json` antes de aplicar. Contratos reais: `frontend/contracts/analytics.ts` e `frontend/contracts/analytics.schema.ts`.

Stack de referência: React + TypeScript estrito, contrato OpenAPI gerado (`openapi-typescript` ou ferramenta equivalente), Zod para validação runtime de payloads críticos, TanStack Query, TanStack Table, TanStack Virtual, Apache ECharts e `decimal.js` somente quando uma operação decimal no cliente for inevitável. Schemas de referência: `contracts/analytics.ts` e `contracts/analytics.schema.ts`.

## Estilo (ADR 0014, ampliada pelas ADR 0022 e 0023)

- **Tailwind v4 é o motor único de estilo** (`src/styles/tailwind.css`). Código novo usa utilitários; tela nova não cria `.css` próprio.
- **Tema restrito aos tokens** (`src/design-system/tokens.css`): só cores semânticas, menor fonte 12 px, sem a paleta padrão do Tailwind.
- **Camadas** (ordem fixa, declarada em `tailwind.css`): `theme, base, legacy, components, utilities`. O CSS antigo de cada tela fica dentro de `@layer legacy`, então qualquer utilitário vence por camada, não por especificidade. `src/styles/premium.css` (camada `components`) dá um desenho único às classes compartilhadas (cartão, indicador, tabela, botão, campo) com `@apply`.
- **Fonte**: Inter, empacotada (`@fontsource-variable/inter`); sem requisição a CDN.
- **Cor nunca à mão**: nada de `#hex` em CSS fora de `tokens.css`, nem em TS/TSX fora de `src/lib/chartTheme.ts`; nada de `rgba()` fora do tema (use `alpha(C.cor, n)`); nada de fonte abaixo de 12 px; sombra só pelos tokens `--ds-shadow-*`. `tests/test_style_rules.py` reprova a violação.
- **Gráficos**: o ECharts desenha em canvas e não lê variável CSS. `src/lib/chartTheme.ts` espelha os tokens dos **dois** temas (`C.blue`, `C.n500`…; `C` acompanha o tema ativo) e `chartTheme.test.ts` falha se o espelho divergir de `tokens.css` ou se o contraste cair abaixo de 4,5:1. O `Chart` aplica o tema da interface e remonta ao trocar; a tela só passa dados e, quando precisa, `C.*` (dica de gráfico: `C.tooltipBg`/`C.tooltipInk`, nunca fundo fixo).
- Botões só por `<Button>`/`<IconButton>` (`src/design-system/`). Margem da página: `.content` no componente ou `navPadded`/`plainPadded` em `src/app/screens.tsx`.
- **Tema claro/escuro** (`src/lib/theme.ts`, ADR 0023): atributo `data-theme` no `<html>`; o escuro redefine as **rampas** (a neutra inverte, as de cor clareiam os tons de texto), então o CSS legado acompanha sem regra por tema. Texto sobre superfície invertida usa `--ds-text-inverse` (nunca `text-white` sobre `bg-ink`); sobre lima suave, `--ds-brand-ink`; sobre lima sólida, `--ds-lime-ink`. Efeito líquido só no escuro: aurora (`--ds-grid-fade`), cartões translúcidos com blur (`premium.css`) e vidro em barra/top (`dark:glass`); no claro nada muda. Sem preflight do Tailwind enquanto houver CSS legado.
- **Leitura de painel** (`src/design-system/`): `Headline` (título-frase com o número principal), `Variation` (variação vs. período anterior sobre strings decimais, via `variationMath.ts` — sem `Number` monetário), `Sparkline` (minigráfico decorativo; nulo quebra a linha) e `ActiveFilters` (chips dos filtros aplicados). Métrica de perfil (ex.: TACOS) declara a fonte do denominador no payload; participação de ranking é calculada dentro da mesma fonte do nível.
- **Progresso e fila de migração**: `python scripts/tailwind_progress.py` (relatório) e `python scripts/tailwind_progress.py --check` (só as regras). Tela migrada perde o `.css` próprio; quando a última sair, apaga-se `@layer legacy` e liga-se o preflight.

## Padrão obrigatório de tela

- Consultar dados por hooks/API compartilhados e client tipado gerado do OpenAPI; não criar `fetch` independente em cada card/gráfico.
- Validar envelopes de analytics, estados de cobertura e números decimais na fronteira da API com schemas Zod alinhados ao OpenAPI.
- Query key deve incluir workspace, perfil/conta, data source, período, timezone, moeda, filtros, agrupamento, grão e versão do catálogo.
- TanStack Query controla cache, loading, stale state, refetch e invalidação.
- TanStack Table administra estado de tabela; ordenar/filtrar/paginar no servidor para datasets grandes.
- TanStack Virtual limita elementos montados para listas extensas; virtualização não substitui paginação/consulta server-side.
- ECharts recebe séries já agregadas pelo backend. Não recalcular ACOS, ROAS, TACOS, CPC, CVR ou margem no componente.
- Cada gráfico declara seu grão, dimensão de agrupamento, métrica, unidade, política de nulos e comportamento de filtros; não somar séries de grãos incompatíveis.
- Todo gráfico usa `src/design-system/Chart.tsx`, com `label` obrigatório (descrição acessível: o canvas não é lido por leitor de tela). `Chart.test.tsx` falha se alguma tela importar o ECharts direto, e o E2E falha com gráfico sem descrição ou em branco. Valor ausente chega ao gráfico como `null` (vazio no desenho), nunca como zero.
- KPI, tabela, gráfico, alerta, drill-down e exportação devem enviar filtros equivalentes e receber o mesmo catálogo semântico.
- Não converter `null` em zero. Mostrar estados `partial`, `estimated`, `unavailable` e `stale`.
- Exibir moeda/unidade, período, timezone, grão, fonte, última atualização, fórmula e cobertura nos detalhes.
- Valores monetários chegam como decimal strings; não usar `Number` JavaScript para operações financeiras.
- Percentuais chegam em pontos percentuais (`7.2` = `7,2%`); formatar com sufixo literal `%`, sem `Intl.NumberFormat` com `style: "percent"`.

## Tipos de visualização

Séries temporais, barras empilhadas quando partes forem mutuamente exclusivas, Pareto/ABC, dispersão margem × giro, waterfall de contribuição, funil, heatmap de risco e tabelas com drill-down.

## Testes

- Vitest + Testing Library para componentes e estados (`npm test`; testes ao lado do código, `*.test.ts(x)`).
- Playwright para fluxos completos e regressão visual com fixtures fixas.
- Mock Service Worker somente para simular contratos HTTP nos testes, não para esconder incompatibilidades reais.
- Em regressão visual, fixar timezone, locale, dados, fontes e dimensões do viewport.

Antes de adicionar/atualizar dependências, consultar Context7 e a documentação oficial da versão escolhida, depois registrar as versões em lockfile.


## Workbench de análise

- Disponibilizar os quatro modos: **Descrever**, **Explorar**, **Diagnosticar** e **Prever**. Cada modo apresenta templates e visuais próprios, mas consome a mesma API semântica.
- A análise inicia com uma pergunta/template, filtros globais e escopo explícito; não mostrar dezenas de gráficos sem contexto.
- Exibir `analysis_run_id`, fingerprint, período, grão, amostra, cobertura, frescor, metodologia, versões e avisos.
- Descritiva: KPI, séries, distribuições, ranking, Pareto e waterfall.
- Exploratória: histogramas, boxplots, scatter, heatmap de correlação, coortes e segmentos; indicar amostra e não inferir causalidade.
- Diagnóstica: comparação like-for-like, ponte waterfall, decomposição, anomalias e drill-down para fatos-fonte.
- Preditiva: histórico + previsão + intervalo quando calibrado, erro do backtest, horizonte e versão do modelo; estados `insufficient_history` e `unstable_series`.
- Cada visual tem alternativa tabular acessível, usa os mesmos filtros e não calcula fórmulas de negócio.

## Complementação manual

- Mostrar um estado `manual_completed` diferente de `complete_actual` e `estimated`.
- Em um KPI incompleto, exibir os campos ausentes, quantidade de entidades afetadas e CTA contextual “Completar dados”.
- O formulário mostra valor existente, valor proposto, unidade/moeda, vigência, justificativa, origem, impacto estimado e necessidade de aprovação.
- A central de pendências oferece importação em lote usando `fixtures/manual_templates/manual_data_completion_template.csv`, validação prévia, conflitos, aprovações e histórico.
- Nunca sobrescrever ou apagar o dado de origem. Mostrar valor automático e complemento manual separados no detalhe da métrica.
