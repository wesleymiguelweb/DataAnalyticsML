---
name: dash-frontend
description: Implementa telas React/TypeScript e gráficos ECharts do Dash Analytics (management, adsintel, novas views). Use para nova tela/componente, gráfico, tabela, query TanStack, formulário ou mudança de navegação.
---

# Dash Frontend

A tela só apresenta: **componente não calcula métrica de negócio** (`AGENTS.md` §12–§13, `frontend/STACK.md`). Todo número vem agregado do backend, em string decimal.

## Contrato de apresentação

- Formatação só com `src/lib/format.ts`: `formatMoney` (moeda sempre explícita), `formatPercent` (valores já em **pontos percentuais** — não multiplique por 100 de novo), `formatMultiple` para ROAS (`7,20x`), `formatDecimal` para contagens em string. Nunca opere dinheiro com `Number`; `Number()` só para desenhar gráfico, com o comentário padrão de que os números exibidos vêm do texto decimal.
- `null` aparece como `—`/indisponível, sem virar zero nem barra falsa. Estados obrigatórios: loading (`Skeleton`), empty (`EmptyState`), error (`Callout` + retry), partial/estimated/stale (`StatusPill`), permission denied tratado.
- Toda tela declara unidade/moeda, período/timezone, fonte, `data_as_of`/`calculated_at` e cobertura quando o payload os traz. Use os primitivos de `src/design-system/primitives.tsx` (`Callout`, `StatusPill`, `SegmentedControl`, `Money`/`Percent` quando aplicável).
- Gráficos ECharts recebem série pronta do backend; acompanhe sempre de tabela equivalente (alternativa acessível). Barras/linhas/waterfall/histograma/Pareto conforme o dado; **pizza nunca para categorias não exclusivas**. Tooltip com `escapeHtml` para nomes vindos dos dados.
- Query key (`src/main.tsx` já anexa o período global) deve incluir escopo e parâmetros: workspace/perfil (quando aplicável), mês/período, marca/campanha, modo e valores simulados aplicados — nunca o rascunho digitado. Mutação sem `onError` próprio vira só toast: toda mutation nova define `onError` para o `Callout` local e invalida por prefixo (`['brand-plan']`, `['brand-actions']`…).
- Formulários monetários: `type="text"` + `inputMode="decimal"` + `parseMoneyInput` (`budgetStatus.ts`, devolve `"1200.50"`/`null`/`"invalid"`). Valide limites no cliente (ex.: ACOS em `(0, 100]`) antes do 422 do servidor, sem esconder o erro do servidor.
- Acessibilidade: todo input com `aria-label` específico, botões destrutivos com confirmação (`window.confirm` é o precedente do app; o texto deve dizer que exclusão é lápide quando for), gráfico com `role="img"`/`aria-label` e tabela ao lado.

## Estrutura existente para reutilizar

- Management: `src/features/management/` — tipos locais + `api<T>` de `src/lib/api.ts`, sem camada de service e sem Zod (Zod fica para features com contrato pesado, ex.: `adsintel/schema.ts` + fixture golden). Padrões: `AdsBudgetView.tsx` (inline edit + salvar lote), `BrandBudgetView.tsx` + `BrandPlanPanel.tsx` (chave in-page, simulação aplicada via query key), `BrandMappingPanel.tsx`.
- Navegação: fonte única em `src/app/navigation.ts`; **máximo 8 abas por área** (teste barra mais). Preferir chave interna (`SegmentedControl`) a nova aba; nome novo de tela passa antes pelo glossário (skill `dash-docs-decisions`). `screens.tsx`/`AppShell.tsx` normalmente não mudam.
- CSS: reutilize `mv-*`, `ab-*`, `bb-*` em `src/App.css`; bloco novo por feature com prefixo próprio (`.bp-*`), sem reescrever regras existentes de outras tabelas.

## Testes de tela

- Molde: `AdsBudgetView.test.tsx`/`BrandBudgetView.test.tsx` — `vi.stubGlobal('fetch', …)` **despachando por URL** (a mesma tela faz GETs diferentes), `QueryClientProvider` com `retry: false`, `userEvent`, e `vi.mock('echarts-for-react', …)` obrigatório no jsdom.
- Cubra: troca de chave preserva mês/escopo, estado sem verba/sem dados não quebra, salvar envia o corpo esperado (nomes do POST ≠ nomes do GET quando divergirem), valor inválido não chama a API, excluir pede confirmação e invalida.
- Rode `npx vitest run <arquivo>` durante o desenvolvimento e a suíte completa na verificação (skill `dash-verification`).
