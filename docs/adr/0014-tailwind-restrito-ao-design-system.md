# ADR 0014 — Tailwind CSS restrito ao design system, com migração tela a tela

**Status:** Aceito (piloto na tela Estratégias).  
**Data:** 2026-12-09.  
**Relacionado:** `AGENTS.md` §12 (TypeScript/React, visualizações) e §17.3 (não introduzir segunda stack); ADR 0012 (arquitetura do frontend); `frontend/STACK.md`.

> **Ampliado pela [ADR 0022](0022-tailwind-motor-unico-de-estilo.md) (13/12/2026):** o Tailwind passou a ser o motor único de estilo do sistema, com camadas (`legacy` abaixo dos utilitários), tema espelhado nos gráficos e regras verificadas por teste. A migração tela a tela e o critério de saída abaixo continuam valendo.

## Contexto

O dono do app pediu uma interface "moderna, profissional, data driven" com React, TypeScript e Tailwind. Medição do estado em 09/12/2026:

- 31 arquivos CSS, ~5.800 linhas; **1.712 cores escritas à mão** contra 859 usos de variáveis de `tokens.css`.
- ~330 declarações de fonte entre **8 e 10 px**, ilegíveis em monitor comum.
- Três famílias de botão: `primary-button`, `secondary-button` e `ds-button`. A última **não tinha CSS**: 12 botões em 4 telas apareciam com o estilo cinza padrão do navegador.
- Duas paletas concorrentes: `index.css` (roxo `#5b5ce2`) e `tokens.css` (verde-limão).
- 6 telas sem a margem da página (`.content`): o conteúdo encostava na barra lateral.

O problema não é a falta de ferramenta, é a falta de um vocabulário obrigatório. Tailwind só resolve isso se o tema for **restrito**. Com a paleta padrão do Tailwind, ele viraria uma terceira fonte de cores.

## Decisão

1. **Tailwind v4 via `@tailwindcss/vite`**, configurado em `src/styles/tailwind.css`.
2. **Tema zerado e reconstruído a partir de `tokens.css`** (`@theme inline` com `--color-*: initial`, `--text-*: initial`, `--radius-*: initial`, `--shadow-*: initial`, `--font-*: initial`). Classes como `bg-red-500` não existem; só cores semânticas (`ink`, `muted`, `line`, `positive`, `negative`, `warning`, `brand`…). A escala de texto começa em **12 px** (`text-xs`).
3. **Sem preflight** enquanto houver tela em CSS legado, para não alterar as 30+ telas não migradas. O reset de `button/input { font: inherit }` foi movido para `@layer base`, porque estilos fora de camada venciam os utilitários.
4. **Componentes do design system em TSX** (`src/design-system/Button.tsx`, `cx.ts`). Botão novo usa `<Button>`; `ds-button` deixou de existir.
5. **Migração tela a tela.** Cada tela migrada perde o arquivo `.css` próprio (Estratégias: `Skills.css` removido). Tela nova não cria CSS próprio. Quando a última tela sair do CSS legado, liga-se o preflight e remove-se `App.css`/`index.css`.
6. **Margem da página é do roteador, não do componente**: telas sem `.content` recebem o contêiner no adaptador (`navPadded`/`plainPadded` em `src/app/screens.tsx`), o que evita a margem duplicada quando a tela é embutida em outra (Cockpit dentro do Painel).
7. **Regras de dados permanecem** (§12): componentes não calculam métrica; ausente é "—", nunca zero; avisos e status da API são exibidos. Na Estratégias, resultado com aviso de "registros demonstrativos" recebe o selo **Demonstração** e um alerta de "não use para decidir".

## Consequências

- Durante a migração convivem dois estilos (Tailwind restrito + CSS legado). O critério de saída é objetivo: zero `.css` em `src/features/`.
- A paleta definitiva (verde-limão de `tokens.css` × roxo de `index.css`) ainda é decisão do dono; o tema usa `tokens.css`. A paleta verde-limão foi descrita em `tokens.css` como inspirada em um concorrente; adotar uma identidade própria é recomendado antes de publicar o app para terceiros.
- Lint de classes fora do tema não é automático: uma classe inexistente simplesmente não gera CSS. Revisão de código e captura de tela continuam necessárias.
