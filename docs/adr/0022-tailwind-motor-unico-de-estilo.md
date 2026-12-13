# ADR 0022 — Tailwind CSS 4 como motor único de estilo, com camadas e tema espelhado nos gráficos

**Status:** Aceito.  
**Data:** 2026-12-13.  
**Amplia:** ADR 0014 (Tailwind restrito ao design system, migração tela a tela).  
> **Atualização (ADR 0023, 13/12/2026):** o item "modo escuro fora do escopo" abaixo foi revisitado a pedido do dono e implementado — tema escuro líquido por tokens, TACOS e escada macro→micro no painel, menu renomeado e área Análises por tipo. O restante desta ADR continua valendo.
**Relacionado:** ADR 0012 (arquitetura do frontend); `frontend/STACK.md`; `AGENTS.md` §12 e §17.3; `scripts/tailwind_progress.py`; `tests/test_style_rules.py`.

## Contexto

A ADR 0014 instalou o Tailwind v4 com tema restrito, mas só o design system e uma tela o usavam. O resto do app (20 arquivos de CSS, 74 de 89 componentes com classe antiga) seguia com um vocabulário próprio e sem regra: cada tela escolhia suas cores, tamanhos e sombras. O pedido do dono foi "implementar o Tailwind 4 em todo o sistema, para modernização e visualização premium".

Medição do código antes desta mudança e depois dela:

| Métrica | Antes | Depois |
| --- | ---: | ---: |
| `#hex` soltos em CSS (fora de `tokens.css`) | 1.425 | 1 (a definição do tema, `--color-white`) |
| `#hex` soltos em TS/TSX (cores de gráfico) | 303 | 0 |
| Fontes menores que 12 px no CSS | 417 | 0 |
| Sombras com cor literal no CSS | 26 | 0 |
| Raios em `px` no CSS | 256 | 28 (23 são `999px`, a pílula) |
| Fonte | Inter declarada, mas não carregada (na prática, a do sistema) | Inter, empacotada |
| Cor dos gráficos | escolhida por tela | um tema único, espelho dos tokens |

Defeitos visíveis que a mudança resolve: hierarquia de títulos sem padrão, cartões sem relevo, gráficos em azul/roxo fora da marca, botão sem classe com a moldura 3D do navegador, rótulos de 8 a 10 px.

## Decisão

1. **Tailwind v4 é o único motor de estilo.** Código novo usa utilitários; tela nova não cria `.css`. O tema continua **restrito** (ADR 0014): só cores semânticas, menor fonte 12 px, sem a paleta padrão.
2. **Camadas em ordem fixa** (`src/styles/tailwind.css`): `theme, base, legacy, components, utilities`.
   - Todo CSS antigo de tela e o `primitives.css` ficam dentro de `@layer legacy`. Assim, **um utilitário sempre vence o CSS antigo por camada**, não por especificidade nem por ordem de importação.
   - `src/styles/premium.css` (camada `components`) redefine com `@apply` as classes compartilhadas (cartão, indicador, tabela, botão, campo, título de página). Uma edição eleva as ~20 telas que ainda as usam, sem tocar no TSX. Vem depois de `legacy`, então vence sem `!important`.
   - Sem camada ficam só `tokens.css` (variáveis) e `index.css` (reset mínimo).
3. **Tokens normalizados.** Toda cor, raio, sombra, peso e tamanho de fonte do CSS legado foi mapeada para token por script (cor mais próxima em OKLab com filtro de matiz). O roxo antigo virou o azul de informação; o violeta ficou só como série de gráfico. Texto nunca é mais claro que `--ds-n-500` (contraste AA sobre branco); o lima só serve de texto na variante 700.
4. **Tipografia:** Inter variável empacotada (`@fontsource-variable/inter`). O CSS já declarava Inter, mas ninguém a carregava; quem não a tinha instalada via a fonte do sistema. Agora ela vai no bundle, sem requisição a CDN: o app continua local-first.
5. **Shell e primitivos reescritos em utilitários:** `AppShell` (menu com item ativo `aria-current`, recolhido ou só ícones em telas estreitas, barra inferior no celular, trilha de navegação, abas com sublinhado), `IconButton`, `PeriodPicker`, `Button` (primário em lima com texto grafite, 10:1 de contraste). A base global também zera a moldura 3D de `<button>` sem classe.
6. **Gráficos:** o ECharts desenha em canvas e não lê variável CSS. `src/lib/chartTheme.ts` espelha os tokens (`C.blue`, `C.n500`…), define a paleta, a fonte e o desenho de eixo/legenda/tooltip, e oferece `alpha(cor, n)` para transparência. O `Chart` aplica o tema. **`chartTheme.test.ts` lê `tokens.css` e falha se o espelho divergir.** No `vite.config.ts`, o Vitest só deixa de zerar o CSS para `tokens.css?raw`, que esse teste precisa ler.
7. **Regras que valem a partir de agora** (R1–R5, em `scripts/tailwind_progress.py`, executadas por `tests/test_style_rules.py`): cor só em token (CSS) ou no tema (TS); nada de `rgba()` fora do tema; nada abaixo de 12 px; sombra só por token; CSS de tela dentro de `@layer legacy`. Os testes também provam que cada regra consegue falhar.
8. **Fora do escopo, de propósito:**
   - **Modo escuro**: exige decisão de marca e revisão de contraste de cada tela.
   - **Preflight do Tailwind**: só quando o CSS legado chegar a zero, para não alterar de uma vez as telas não migradas (a base zera apenas `button`).
   - **Identidade visual**: continua lima/grafite. Trocar é editar `--ds-lime*` e o espelho em `chartTheme.ts` (o teste diz o que falta). Decisão de marca segue do dono (ver ADR 0014).

## Consequências

- **O que ficou pronto no sistema inteiro:** tokens, base tipográfica, foco e movimento reduzido, shell, design system, classes compartilhadas e todos os gráficos. As 36 rotas foram capturadas em 1440×900 antes e depois de cada etapa, sem estouro horizontal e sem erro de JS; na etapa de normalização do CSS legado o texto de cada tela ficou idêntico ao anterior.
- **O que NÃO foi reescrito:** 91% das linhas de CSS (5.425 de 5.977) e 74 de 89 componentes ainda dependem de classes antigas. Estão normalizadas (tokens) e isoladas na camada `legacy`, mas a marcação da tela continua com `className="mv-card"` e similares. `python scripts/tailwind_progress.py` lista a fila de migração (maiores primeiro: `BrandPlanPanel`, `OverviewView`, `CalculatorView`, `ImportView`, `SkuPortfolioView`…). Critério de saída: zero `.css` em `src/features/` e `@layer legacy` apagada.
- **Como migrar uma tela:** trocar as classes por utilitários e componentes de `design-system/`, apagar as regras do `.css` que ficaram sem uso (o script mostra o que cai), rodar `python scripts/check_css_deps.py` (deve dar 0) e capturar a tela antes/depois.
- **Custo:** o CSS gerado tem ~258 KB em 13 arquivos e a fonte empacotada traz 7 arquivos `woff2` (214 KB no total; o navegador baixa só o subconjunto que a página usa).
- **Risco conhecido:** uma classe de utilitário inexistente simplesmente não gera CSS (não há erro). Revisão de código e captura de tela continuam necessárias; o teste de regras cobre cor, fonte, sombra e camada, não a existência de cada classe.
- **Reversão:** as camadas são aditivas. Retirar `premium.css` devolve às telas o desenho antigo (normalizado); o restante é decisão de tokens.
