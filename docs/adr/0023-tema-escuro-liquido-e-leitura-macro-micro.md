# ADR 0023 — Tema escuro líquido, leitura macro→micro com fonte declarada e área Análises por tipo

**Status:** Aceito.  
**Data:** 2026-12-13.  
**Amplia:** ADR 0022 (Tailwind como motor único; lá o modo escuro tinha ficado "fora do escopo, de propósito").  
**Inspirado em:** telas de referência do dono (painéis escuros com KPIs com minigráfico, ranking com marca do
período anterior e barra de filtros com chips; e um painel claro de cartões). O que não cabe foi recusado
explicitamente abaixo.

## Contexto

O dono pediu uma interface "futurista", inspirada nas referências, com TACOS no painel inicial, métricas do
macro ao micro identificando de onde vem cada informação, efeito líquido/translúcido, filtros nas telas e um
cartão ou tela para cada tipo de análise (descritiva, exploratória, diagnóstica, preditiva).

Medição que sustenta a decisão (código antes/depois no próprio repositório):

- O CSS legado usa as rampas cruas (`--ds-n-*`) em **921** declarações de `color` e **422** de `background`:
  um tema escuro que só redefinisse os semânticos deixaria metade da tela clara.
- As rampas neutra e de cor têm sentidos opostos: na neutra, `n-0` é fundo claro e `n-900` é texto escuro;
  nas de cor, `700` é texto e `100` é fundo. Inverter só a neutra e clarear os tons de texto das demais
  leva os dois mundos juntos sem tocar em nenhuma tela.
- O painel inicial (`SellerDashboard` + `GET /api/v1/management/dashboard`) não tinha TACOS: o denominador
  (receita total do perfil no mesmo mês) não era servido pela API.
- Os templates do catálogo (`metrics/analysis_catalog.yml`) rodam sobre as análises cadastradas
  (`OperationalAnalysis`), não sobre os fatos importados: com a base real importada, a descritiva volta
  vazia e a preditiva responde `insufficient_history` porque os fatos de Ads são totais de período, não
  série diária. As telas dedicadas (Painel, Evolução, Funil, Diagnóstico, Projeção) já processam os
  fatos importados por tipo.

## Decisão

1. **Tema escuro por atributo** (`[data-theme='dark']` em `tokens.css`), redefinindo **rampas**:
   a neutra inverte o sentido (fundo escuro → painel → camadas; texto claro), as de cor clareiam os tons
   de texto (700/800) e escurecem os de fundo (50/100/200). Os semânticos quase não mudam.
2. **Texto invertido é um token próprio** (`--ds-text-inverse` = `--ds-n-0` nos dois temas): texto sobre
   superfície que inverte (`bg-ink`, aba ativa cheia) acompanha a inversão. Sobre lima **suave** (pílula,
   selo) o texto é `--ds-brand-ink`, que clareia no escuro; sobre lima **sólida** (botão primário) continua
   `--ds-lime-ink`, escuro nos dois temas. As 8 regras que usavam `color: var(--ds-n-0)` sobre fundo forte
   foram migradas para esses tokens.
3. **Efeito líquido só no escuro**: aurora fixa ao fundo (`--ds-grid-fade`), cartões translúcidos com
   `backdrop-filter: blur+saturate` e borda translúcida (`premium.css`), barra lateral e topo em vidro
   (`dark:glass`), brilho de borda superior (`--ds-glow`). No claro, `--ds-glow` é `none` e a aurora é
   `transparent`: nenhuma tela muda.
4. **Gráficos nos dois temas**: `chartTheme.ts` espelha os dois blocos de `tokens.css` (claro e escuro) e
   `C.*` devolve a cor do tema ativo por getters; o `Chart` remonta ao trocar de tema. A dica tem tokens
   próprios (`--ds-tooltip-bg/ink`) porque fundo escuro fixo com texto branco viraria texto escuro sobre
   painel escuro. `chartTheme.test.ts` reprova divergência de espelho e contraste < 4,5:1 nos dois temas.
5. **TACOS no painel inicial, da conta**: numerador = gasto total de Ads do mês (relatório de campanha, sem
   o filtro de marca/campanha da tela); denominador, nesta ordem e sempre declarado no payload
   (`tacos.basis`, `denominator_source`): receita reconhecida do Relatório de Vendas; senão vendas brutas
   do Desempenho dos produtos — e aí o rótulo é "TACOS bruto", como na Evolução da conta,
   nunca o TACOS sobre receita líquida do catálogo. Mês parcial no relatório de visitas fica **indisponível
   com o motivo** (no arquivo real, o mês da exportação traz vendas incompatíveis com os meses fechados;
   dividir por isso fabricaria um TACOS de dezenas de pontos percentuais). Sem denominador, indisponível —
   nunca gasto ÷ receita de Ads.
6. **Macro → micro com fonte por nível**: o dashboard serve `levels` (conta → marca líder → campanha líder →
   anúncio líder), cada um com `source` e `period`. A participação (`share_pct`) é calculada **dentro da
   mesma fonte** do nível e rotulada (`da conta`, `das marcas`, `dos anúncios`): as exportações de Mercado
   Ads não fecham entre si e nenhum percentual mistura duas delas.
7. **Componentes de leitura** no design system, reutilizáveis: `Headline` (título-frase com o número), `Variation`
   (variação exata sobre strings decimais via BigInt em `variationMath.ts`, sem `Number` monetário),
   `Sparkline` (minigráfico decorativo; nulo quebra a linha, nunca vira zero) e `ActiveFilters` (chips dos
   filtros aplicados). Aplicados no Painel da loja: título-frase, TACOS, variações contra o mês anterior
   (`prev_kpis`), minigráficos por bloco e chips de marca/campanha.
8. **Menu renomeado pelo assunto**: Visão geral, Produtos, Publicidade, Financeiro, **Análises**, Dados.
   Nenhum `view` id nem endereço mudou (favoritos e F5 continuam valendo; teste de navegação atualizado).
9. **Área Análises por tipo**: quatro abas (Descritiva, Exploratória, Diagnóstica, Preditiva) abrem a mesma
   bancada já existente, inicializada no tipo (`initialType`), com um cartão por tipo (propósito, modelos
   prontos e atalho para a tela dedicada que processa os fatos importados naquele modo). A aba descritiva
   preserva o endereço antigo `/ferramentas/analise`.

## O que das referências NÃO foi aplicado, de propósito

- **Globo/painel regional e ranking de vendedores/gerentes/clientes**: o app é de um vendedor só, sem
  vendedores, clientes nem regiões de venda nas planilhas. Nada disso entra como enfeite.
- **"Faturamento lidera com X%" como título**: a frase-título aqui carrega o número que a tela de fato tem
  (gasto e retorno do mês), não uma liderança inventada.
- **Tema escuro como padrão único**: o claro continua existindo e é o padrão de quem não escolheu nada
  (salvo a preferência do sistema operacional). A troca é um botão no topo; a escolha fica no navegador.

## Consequências

- As 39 rotas foram capturadas nos dois temas com a base real: sem estouro horizontal e sem erro de JS;
  o texto por tela é o mesmo do tema claro (só muda a cor).
- Custo: o tema escuro dobra a superfície de tokens de cor (58 rampas nos dois blocos) e o espelho em
  `chartTheme.ts` precisa acompanhar — o teste falha se um lado esquecer.
- `backdrop-filter` em todos os cartões do escuro tem custo de GPU; por isso o blur é moderado (16–18 px)
  e fica restrito ao tema escuro. Telas muito longas (Anúncios) merecem atenção de desempenho.
- A preditiva pelos templates continua dependendo de série diária da fonte; com os relatórios atuais a
  resposta honesta é `insufficient_history`, e a projeção mensal segue na tela Projeção e meta.
- Reversão: remover `[data-theme='dark']` e o alternador volta tudo ao tema claro da ADR 0022 sem tocar
  nas telas; o TACOS e a escada macro→micro ficam (são dados, não estilo).
