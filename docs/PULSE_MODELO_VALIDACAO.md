# PulseAnalytics como modelo — validação antes/depois

## Papel do Pulse

O `pulse-analytics/` é **referência de interface** (template), não um segundo produto do repositório:
demonstra, de forma isolada e executável, o padrão visual e de movimento que o Dash pode adotar —
grade animada no hero/fundo, bento de tiles com canvas, trilho de eventos ao vivo, cards com sparkline
de uso projetado e partículas no rodapé, sempre com `prefers-reduced-motion`, pausa fora de tela e
foco visível. O **sistema continua sendo o Dash**: nenhuma tela, rota ou cálculo dele foi substituído
pelo modelo.

## Validação antes/depois (HEAD `9cdd9f8` × árvore atual)

| Dimensão | Antes (HEAD) | Depois (atual) | Veredito |
|---|---|---|---|
| Abas de navegação | 41 | 41 (arquivo intacto no diff) | nada perdido |
| Telas registradas (`screens.tsx`) | — | arquivo intacto no diff | nada perdido |
| Rotas em `analytics.py` | 25 decoradores | 25 (arquivo intacto no diff) | nada perdido |
| Diff do Dash | — | 7 arquivos, só da fatia de IC de conversão (backend `account_trend`, contratos, tela Evolução da conta, testes e fixture) | mudança aditiva |
| pytest (completo) | 1138 | **1139 passed** (+1 teste do mês `negocio`) | nada perdido |
| Vitest (completo) | 299 (41 arquivos) | **301 passed** (41 arquivos; +2 testes da Evolução) | nada perdido |
| `tsc -b` + build do Dash (Vite) | verde | verde | nada perdido |
| E2E / auditoria de telas | 48 passed, 6 skipped | **48 passed, 6 skipped**, achados só de contagem de gráficos | nada perdido |
| Guardas de estilo/glossário com `pulse-analytics/` presente | — | `test_style_rules` + `test_glossary`: **23 passed** (a pasta do modelo não fura as regras R1–R5 nem o glossário do Dash) | isolado |
| Imports Dash → Pulse | — | **0 ocorrências** em `src/` e `backend/` | isolamento total |
| Imports Pulse → Dash | — | nenhum; o modelo usa `next/font`/Google Fonts e dependências próprias (`pulse-analytics/package-lock.json`) | isolamento total |
| Build do modelo | — | `next build` verde (página estática, 158 kB First Load JS) e `build-storybook` verde após a migração para Storybook 9/Vite | modelo executável |
| Banco real do usuário | — | hash e tamanho idênticos ao início (950272 B) | intocado |

## Como o modelo se traduz, sem perder nada (uso futuro, não feito)

| Elemento do Pulse | Equivalente natural no Dash (quando/se adotado) | Salvaguarda |
|---|---|---|
| Hero com grade animada | fundo da Visão geral / Painel da loja | manter tokens do design system; Tailwind 4 continua motor único |
| Bento de tiles (sparkline/heatmap/funnel/counter) | KPIs do Painel e da Inteligência comercial | ECharts continua recebendo dado pronto do backend; tile vira componente do design system, nunca cálculo no cliente |
| Trilho "live feed" | eventos recentes (importações, alertas, execuções do copiloto) | sem dado em tempo real inventado: entra só com fonte real e `data_as_of` |
| Card com sparkline de uso | planos/assistant? (não há billing no Dash) | não aplicar; sem equivalente, não forçar |
| Poeira no footer | fundo do rodapé | crédito "Motion by AnimatedWebs" permanece no site publicado do modelo; no Dash, crédito só se o template for de fato a base visual |

Decisão do usuário (2026-12-13): **(b) absorver gradualmente** os padrões para o design system do Dash,
sempre por fatias verificáveis e reaproveitando contratos e telas atuais. O modelo permanece em
`pulse-analytics/` como referência executável; a absorção não o substitui nem o importa em runtime.

**Fatia 1 entregue** — primitivas de movimento do modelo, sem tocar em dados, contratos ou rotas:

- `src/design-system/Reveal.tsx`: fade-up de 500ms (`cubic-bezier(0.22,1,0.36,1)`), disparado uma vez
  pelo IntersectionObserver (margem inferior de 30%), `delay` em passos de 60ms, visível imediato em
  `prefers-reduced-motion` ou sem IntersectionObserver.
- `src/design-system/GridBackdrop.tsx`: grade 40px em Canvas 2D subindo a 18px/s com fade até a base;
  cor do token `--ds-n-300`/`--ds-n-900` resolvida em runtime (claro/escuro) via `alpha()` do tema;
  pausa fora de tela e com a aba oculta; quadro estático em reduced-motion; nada abaixo de 768px.
- Aplicação: cabeçalho da Inteligência comercial (grade atrás do título, conteúdo em `z-10`) e
  painéis/tiles dessa tela envolvidos em `Reveal` (tiles de KPI com stagger de 60ms).

**Fatia 2 entregue** — entrada desenhada nas sparklines e tiles do Painel da loja:

- `Sparkline` (design system) ganha `animated` (padrão ligado): a linha se traça em ~900ms via
  `pathLength` + keyframes `spark-draw` (cubic-bezier do tema) e a área translúcida entra em seguida
  (`spark-fade`); quebra em `null` continua quebrando a linha; `prefers-reduced-motion` desenha o
  estado final. Os pontos continuam sendo os mesmos números já convertidos para desenho — nada é
  calculado no cliente.
- Os 5 tiles de KPI do Painel da loja (`SellerDashboard`) entram com `Reveal` escalonado
  (0/60/120/180/240ms), reaproveitando o `data` já servido pela API.

**Fatia 3 entregue** — trilho de eventos (padrão "live feed" do modelo) sobre fonte real:

- `src/design-system/EventRail.tsx`: lista apresentacional com entrada deslizante escalonada
  (`rail-enter`, 300ms `cubic-bezier(0.2,0.8,0.2,1)`, parada em reduced-motion), ponto e rótulo por
  tom, `<time dateTime>` e texto de vazio explícito. Não busca nem calcula nada.
- Aplicação: "Perguntas recentes" no CopilotPanel, alimentado por `GET /intelligence/memory`
  (memória append-only já existente, com workspace/perfil atuais), invalidado a cada nova pergunta.
  O item mostra papel, status ("Parcial"/"Completa"/"Sem dados") e a data formatada pelo servidor;
  erro ou carregamento do trilho não bloqueia o painel principal.

**Fatia 4 entregue** — heatmap campanha × mês (padrão "heatmap clicável" do modelo), com a matriz
calculada no servidor:

- Backend (`business_intelligence`): `campaign_heatmap` com gasto por campanha em cada **mês fechado**
  (relatório de campanhas), top 12 por gasto, participação da célula pré-calculada e célula ausente
  como `null` — ausência de linha, nunca zero. Mês parcial fica fora das colunas.
- `src/design-system/HeatmapMatrix.tsx`: grade apresentacional (intensidade por opacidade sobre o
  token de destaque, entrada em cascata `heat-pop`, célula vazia tracejada e desabilitada) com modal
  de detalhe (Esc fecha, foco volta à célula). Valores e participações vêm prontos do servidor.
- Aplicação: painel "Gasto de Ads por campanha × mês" na Inteligência comercial, entre
  "Onde está o dinheiro" e "Produtos".

**Fatia 5 entregue** — reaplicação das primitivas já absorvidas em outras telas (só apresentação):

- Evolução da conta: `GridBackdrop` atrás do cabeçalho (mesmo padrão da Inteligência comercial),
  `Reveal` nos painéis locais e nos cards de variação (stagger de 60ms).
- Painel da loja: `Reveal` na escada macro→micro e no gráfico de gasto × receita por campanha
  (os tiles de KPI já o recebiam pela fatia 2, via `Sparkline` animada).

**Fatia 5 entregue** — reaplicação das primitivas absorvidas em outras telas (só apresentação):

- Evolução da conta: `GridBackdrop` atrás do cabeçalho; `Reveal` nos painéis locais e nos cards de
  variação (stagger de 60ms).
- Painel da loja: `Reveal` na escada macro→micro e no gráfico de gasto × receita por campanha
  (os tiles de KPI já entravam pela fatia 2, via `Sparkline` animada).

**Fatia 6 entregue** — mesma reaplicação em Mês atual e Resumo:

- Mês atual (`StoryView`): `GridBackdrop` atrás da manchete; `Reveal` nos capítulos (stagger pelo
  índice, teto de 180ms) e nos cards de KPI do mês.
- Resumo (`ManagementView`): `GridBackdrop` atrás do cabeçalho `mv-head`; `Reveal` nos tiles de
  vendas (0–240ms) e nos tiles de Ads/margem/verba.

**Fatia 6 entregue** — reaplicação em Mês atual e Resumo:

- Mês atual (`StoryView`): `GridBackdrop` atrás da manchete; `Reveal` nos capítulos (stagger pelo
  índice, teto de 180ms) e nos cards de KPI do mês.
- Resumo (`ManagementView`): `GridBackdrop` atrás do cabeçalho `mv-head`; `Reveal` nos tiles de
  vendas (0–240ms) e nos tiles de Ads/margem/verba.

**Fatia 7 entregue** — Cockpit e Diagnóstico, sem reveal em tabelas longas:

- Funil de Ads (`CockpitView`): `GridBackdrop` no cabeçalho do estado principal; `Reveal` nas cinco
  primeiras seções (destaques, KPIs, tendências, gráficos, insights). Tabela de período, divisão,
  árvore e avisos ficam sem reveal — seção alta demais animando em fade-up prejudica a leitura.
- Diagnóstico de campanhas: `GridBackdrop` no cabeçalho; `Reveal` no resumo do período, em
  "O que fazer primeiro" e nos dois estados de "Por que perdem impressões". A tabela de campanhas
  fica sem reveal pelo mesmo motivo.

Counters animados ficam fora (regra de não operar dinheiro com `Number`) e pricing/hero de marketing
não têm equivalente no produto. Novas telas só recebem as primitivas quando a entrada beneficiar a
leitura — nunca como decoração obrigatória em toda a árvore.

## Higiene

Artefatos (`node_modules/`, `.next/`, `storybook-static/`) ficam fora do Git pelo `.gitignore` do
subprojeto: o que entraria num `git add` do modelo são exatamente 20 arquivos de fonte/configuração.
O servidor de smoke test foi encerrado e nenhum número do vendedor é versionado aqui.
