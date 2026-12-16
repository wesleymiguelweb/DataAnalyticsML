# ADR 0029 — O painel estratégico como ilha visual, e o período em diálogo

- **Status:** aceita
- **Data:** 2026-12-15
- **Contexto:** `src/design-system/tokens.css`, `src/styles/tailwind.css`,
  `src/design-system/tokens.contrast.test.ts`, `src/features/premium/*`

## Problema

1. O **Painel estratégico** (`/analises/painel`) nasceu com o visual padrão do app — bom, mas igual ao
   resto. O pedido foi aproximá-lo da referência pública *Vision UI Dashboard* (Creative Tim): fundo
   azul profundo com aurora, cartões de vidro, acento azul e números grandes. Aplicar essa paleta no
   app inteiro mudaria a identidade do produto (lima) e tocaria dezenas de telas já verificadas.
2. O seletor de período do painel abria como popover absoluto ancorado no botão. Medido em viewport de
   **1280×720**, o diálogo nascia a **365 px** do topo com **713 px** de altura: estourava a tela e
   metade do calendário ficava inalcançável. Além disso, `absolute` dependia de nenhum ancestral ter
   `overflow`/`transform` — frágil dentro de uma tela com cartões animados.
3. A referência usa branco sobre ciano vivo (`#21d4fd`) em ícones e botões. Esse par reprova em
   contraste (≈ 1,9:1). Copiar a paleta literalmente criaria um painel bonito e ilegível.

## Decisão

1. **Ilha visual, não repintura.** O grupo `--ds-panel-*` de `tokens.css` (claro = porcelana azulada;
   escuro = navy `#0b1128`) existe só para o painel. Quatro utilitários em `tailwind.css` compõem a
   tela sem cor no TSX: `panel-canvas` (fundo + aurora), `panel-card` (vidro), `panel-chip` (ícone no
   gradiente) e `panel-primary` (botão preenchido). A lima continua sendo a marca do produto no resto
   do app; o azul não vaza.
2. **Contraste manda na paleta.** O acento interativo é **azul sólido** (`#2563eb` no claro,
   `#2152ff` no escuro): branco sobre ele dá 5,17:1. O gradiente `accent → #0e7490` (branco ≥ 5,44:1)
   fica em chips, ícones e no botão Aplicar; o **ciano vivo** da referência só aparece na aurora e no
   brilho decorativo, onde não há texto. Os pares entram em `tokens.contrast.test.ts`, nos dois temas.
3. **Período em diálogo modal (portal).** O seletor vira um diálogo centralizado em `document.body`,
   com fundo escurecido, largura máxima de 420 px, **altura limitada à viewport com rolagem interna**,
   foco no diálogo ao abrir, Tab circulando dentro dele, rolagem da página travada, fechamento por
   Esc, botão Fechar ou clique no fundo — e foco devolvido ao botão que abriu. O portal o torna imune
   a `overflow`/`transform` de ancestrais.
4. **O painel continua só apresentando.** A onda é visual: nenhum cartão passou a calcular razão,
   nenhum número novo apareceu. O que a base não sustenta segue `unavailable`/`partial`, e o capítulo
   sem fonte continua recolhido e contável em `<details>`.

## Consequências

- A tela premium ganha a leitura da referência sem transformar o produto inteiro numa cópia dela; um
  tema novo do app não precisa repensar a ilha, só os tokens `--ds-panel-*`.
- O seletor de período funciona em telas baixas (a 390×844 mediu 359×711, sem corte) e em desktop
  (a 1280×720 mediu 415×690, com rolagem interna em vez de estouro).
- `backdrop-filter` em `@utility` própria era **descartado** no CSS compilado (só a declaração
  prefixada sobrevivia). O vidro passou a usar `backdrop-blur-xl backdrop-saturate-150` do Tailwind,
  que emite os dois prefixos; conferido no `dist`.
- Efeito colateral aceito: o diálogo ocupa boa parte de uma viewport de 720 px. Em troca, nenhum
  controle fica fora da tela e o conteúdo rola dentro dele.

## Alternativas descartadas

- **Repintar o app inteiro com a paleta da referência.** Mudaria a identidade e o custo de verificação
  de todas as telas; a referência pede uma tela, não um produto novo.
- **Copiar o ciano `#21d4fd` em botões e ícones.** Reprova em contraste com branco; a cor fica só na
  decoração.
- **Manter o popover absoluto e só reduzir a altura.** Continuaria refém de `overflow`/`transform`
  dos ancestrais e do espaço abaixo do botão em telas baixas.

## Testes que travam

- `src/design-system/tokens.contrast.test.ts` — acento como texto sobre a tela, branco sobre o
  preenchimento e sobre o fim do gradiente, nos dois temas.
- `src/features/premium/DatePanel.test.tsx` — recorte por calendário e por campos, erro que não
  aplica, Esc, diálogo com `aria-modal`, rolagem travada e foco devolvido ao fechar.
- `src/features/premium/PremiumPanelView.test.tsx` — título e período no topo, indicadores e leituras
  publicados, rodapé com fonte/moeda/carimbo.
- `e2e/screens-audit.spec.ts` — a tela entra na auditoria de todas as abas (erro de JS/API, texto
  quebrado, controle sem nome, rolagem horizontal).
