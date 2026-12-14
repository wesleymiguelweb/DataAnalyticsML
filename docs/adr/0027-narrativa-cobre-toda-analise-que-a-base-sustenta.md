# ADR 0027 — A narrativa cobre toda análise que a base sustenta

- **Status:** aceita
- **Data:** 2026-12-14
- **Contexto:** `backend/app/analytics/story.py` (`period_story`), `src/features/management/PeriodStory.tsx`

## Problema

`period_story` tinha **um portão único**: a série mensal de `account_trend`, que vem do relatório
*Desempenho dos produtos*. Sem esse relatório, a função devolvia, na primeira linha útil:

```
status: unavailable
headline: "Ainda não há período para contar"
chapters: [ { id: "faltas", ... } ]
```

A docstring afirmava que "a narrativa também serve quando a planilha de vendas não foi importada,
porque nenhum capítulo depende dela". O código contradizia a própria docstring.

Medido contra a base de Ads do vendedor (`ads_metrics_daily`, 2.148 linhas no grão de anúncio,
1.989 anúncios em 11 campanhas), com o perfil correto:

| fonte | status medido | a narrativa contava? |
|---|---|---|
| `ad_profitability` | `partial_actual` — 2.148 itens | não |
| `conversion_funnel` | `partial_actual` — 6 estágios | não |
| `cockpit` | `partial_actual` — 6 destaques | não |
| `source_reconciliation` | **`ok`** | só como "próximo passo" |
| `account_trend` | `unavailable` | era o portão |
| `business_intelligence` | `empty` | — |
| `forecast` | `insufficient_history` | não |

Quatro análises existiam e nenhuma era contada: a tela dizia que não havia período, com
R$ 7.210,43 de investimento e R$ 113,9 mil de receita atribuída na base.

## Decisão

**Cada capítulo responde pela própria fonte.** A história é `unavailable` como um todo apenas quando
nenhum capítulo tem fonte; caso contrário é `partial`, com cada capítulo declarando o que mede.

Dez capítulos, na ordem da análise:

| capítulo | fonte | o que afirma |
|---|---|---|
| `aconteceu` | `account_trend` | vendas brutas, vendas e visitas dos meses fechados |
| `composicao` | `account_trend` (LMDI-I) | separa a variação em visitas, conversão, unidades e preço |
| `ads` | `business_intelligence` | gasto, TACOS bruto e vazamentos |
| `funil` | `conversion_funnel` | impressão → clique → venda atribuída, com intervalo de Wilson nas taxas |
| `atribuicao` | `conversion_funnel.paid` | rateio direta/indireta da receita atribuída |
| `rentabilidade` | `ad_profitability` | quantos anúncios a base permite julgar, e o que falta nos outros |
| `concentracao` | `business_intelligence` | onde o dinheiro se concentra |
| `previsao` | `forecast` | projeção validada walk-forward, ou o motivo de não haver |
| `conferencia` | `source_reconciliation` | quantos cruzamentos de fonte fecham |
| `faltas` | — | quantos capítulos têm fonte e o que libera o resto |

Regras que a decisão preserva:

1. **Nenhum número novo.** Todo capítulo repete agregação que a fonte já calculou. Nenhuma razão é
   recomputada em `story.py`.
2. **Ausência é declarada, não omitida.** Capítulo sem fonte sai como `unavailable` com o motivo.
   Nunca zero, nunca estimativa silenciosa.
3. **Status normalizado** (`_chapter_status`): as fontes falam dialetos diferentes
   (`partial_actual`, `complete_actual`, `empty`, `insufficient_history`) e a tela só dá selo a
   `partial` e `unavailable` — um `partial_actual` cru passaria como se fosse completo.
4. **Previsão que não supera o método ingênuo é cenário base**, marcada `partial`, não previsão.
5. **Atribuição não é incrementalidade.** O capítulo `atribuicao` diz que o relatório não publica o
   critério que separa direta de indireta, e que nenhuma das duas prova que a venda veio do anúncio.

## Consequências

- `_load_ads_facts`, `_filter_facts_by_date` e `_has_period_facts` saíram do router de analytics para
  `backend/app/analytics/fact_loading.py`. Eram regra de domínio ("qual fonte de Ads vale, e em que
  grão") vivendo na camada de transporte; a narrativa precisa da mesma escolha para narrar os mesmos
  números que as telas mostram, e duas cópias divergiriam na primeira mudança. Seis endpoints
  seguem usando, agora por importação.
- Base parcial produz vários capítulos indisponíveis. Na tela eles ficam **recolhidos** atrás de um
  resumo contável ("3 capítulos sem fonte nesta base"), presentes no DOM: a história que existe é
  lida de ponta a ponta sem um paredão de "Indisponível" no meio.
- `receita_direta_ads` e `receita_indireta_ads` entraram em `metrics/glossary.yml` antes de aparecer
  na tela, descritas pelo que o relatório sustenta — a aritmética (`direta + indireta = total`), não
  um critério que a fonte não publica.
- Com esta base, a manchete passou de "Ainda não há período para contar" para
  "Ads: R$ 7.210,43 investidos e R$ 113,9 mil de receita atribuída (15,80× de retorno)".

## Alternativas descartadas

- **Manter o portão e só melhorar a mensagem.** Trocaria uma frase vazia por outra: as quatro
  análises continuariam calculadas e não contadas.
- **Narrar os Ads dentro do capítulo `ads` existente.** Ele depende de `business_intelligence`, que
  também exige o relatório da conta; e misturaria funil, atribuição e rentabilidade num parágrafo só.
- **Deixar a tela filtrar os capítulos vazios.** Esconderia a lacuna em vez de declará-la, contra a
  regra de `unavailable` com motivo.

## Defeito que esta mudança introduziu e o teste que o trava

A primeira versão de `_chapter_forecast` fazia `backtest.get("mape")`. `forecast["backtest"]` é uma
**lista de dobras** (`model`, `label`, `mae`, `rmse`, `mape_percent`, `skill`, `n_test`), não um
objeto: o Resumo respondia **500** assim que a previsão ficava disponível. Nenhum teste unitário
pegou — a auditoria E2E das 41 telas pegou. `tests/test_period_story.py::
test_forecast_chapter_reads_the_real_backtest_shape` trava a forma real, inclusive a escolha da dobra
do modelo selecionado em vez da primeira da lista.
