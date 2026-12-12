# Contrato: Rotina de análise por janela

Tela "Como estou › Rotina de análise" (`/rotina`). Rota
`GET /api/v1/management/routine?cadence=day|week|30|60|90&anchor=AAAA-MM-DD&align=weeks|days` (padrões: `week`, ontem,
`weeks`). Código: `backend/app/analytics/routine.py`. Decisão: ADR 0017.

## Janelas

| `cadence` | Janela | Comparação |
|---|---|---|
| `day` | dia da âncora | mesmo dia da semana nas 4 semanas anteriores (faixa, ≥ 3 dias cobertos) |
| `week` | última segunda a domingo até a âncora | a semana anterior |
| `30`/`60`/`90`, `align=weeks` | 4/9/13 semanas fechadas até o último domingo (28/63/91 dias) | as mesmas semanas imediatamente antes |
| `30`/`60`/`90`, `align=days` | N dias corridos até a âncora | os N dias antes |

A âncora nunca é hoje nem depois: o dia em curso não está completo. `align` só vale para 30, 60 e 90 (`null` nos outros).

## Resposta

- `window`, `baseline[]`: `{from, to, days}`. `window_note` explica a escolha da janela.
- `lanes[]`: uma por fonte (`trafego`, `vendas`, `ads_semana`, `ads_anuncio`, `desempenho_anuncio`, `precos`,
  `conta_mes`). Cada uma traz:
  - `label` e `description`, do glossário (`metrics/glossary.yml`, seção `fontes`).
  - `grain` (`dia`, `semana`, `mês`, `período`, `retrato`). A tela traduz para "um número por dia" etc.; não mostra
    "grão".
  - `status`: `complete`, `partial`, `none`, `stale` ou `not_applicable`.
  - `target` e `baseline`: `{status, days, days_covered, missing[]}`.
  - `last_date`, `note`.
  - `export`: `{menu, from, to}`, ou `null` quando completa, quando não se aplica ou quando exportar não resolve
    (pontas de semana em dias corridos, Ads por anúncio, fontes fora do diário).
- `readings[]`: cada leitura traz:
  - `id`, `lane`, `label`, `unit` (`money`, `count`, `percent` ou `multiple`) e `better` (`up`, `down` ou `null`).
  - `description` e `metric_id` (ou `null`), do glossário (seção `medidas`). `label` é sempre o nome do glossário.
  - `value` e `baseline`, como texto decimal ou `null`.
  - `change`: `{kind: pct|pp, value}`.
  - `band`: `{min, max, mean, n}`, só no diário.
  - `status`: `ok`, `outside_band` ou `unavailable`.
  - `reason`.
- `prices`: retrato mais recente até o fim da janela. Campos: `{captured_on, age_days, rows, listings,
  with_channel_price, above_channel, median_gap_pct}`, ou `null`.
- `checklist[]`: as `export` não nulas, com `lane`, `label` e `status`.
- `plan[]`: a rotina fixa (diária, semanal e mensal), com relatório, menu, período e `description` de cada
  exportação.
- `status`: `ok` se alguma leitura existe, senão `unavailable`. Traz também `data_as_of`, `calculated_at`,
  `currency` (BRL), `latest_complete_day` (último dia completo do relatório por dia) e `rules[]`.

## Leituras

| id | Fonte | Cálculo | Melhor |
|---|---|---|---|
| `gross`, `visits`, `sales` | relatório por dia | somas dos dias | subir |
| `conversion` | relatório por dia | Σ vendas ÷ Σ visitas × 100 | subir |
| `ticket` | relatório por dia | Σ vendas brutas ÷ Σ vendas | subir |
| `ads_spend` | Ads semanal | soma | sem juízo |
| `ads_revenue` | Ads semanal | soma da receita atribuída | subir |
| `acos` | Ads semanal | Σ gasto ÷ Σ receita × 100 | descer |
| `roas` | Ads semanal | Σ receita ÷ Σ gasto | subir |
| `cpc` | Ads semanal | Σ gasto ÷ Σ cliques | descer |
| `ctr` | Ads semanal | Σ cliques ÷ Σ impressões × 100 | subir |
| `tacos_gross` | cruzada | Σ gasto ÷ Σ vendas brutas da conta × 100 | descer |
| `ads_share` | cruzada | Σ receita de Ads ÷ Σ vendas brutas da conta × 100 | sem juízo |
| `sales_gross`, `orders` | planilha de vendas | só com completude (ADR 0015) | subir |

## Regras

- Leitura só com a fonte cobrindo todos os dias da janela. Comparação só com a janela anterior também coberta.
- Um dia ou campanha sem o valor deixa a janela sem ele; a soma nunca é feita só com o que existe.
- `tacos_gross` usa vendas brutas do ML, que incluem canceladas. Não é o TACOS do catálogo, que usa receita líquida.
- Ads semanal = relatório de campanha + campanhas e semanas que só "Campanhas por espaço" traz (`ads_weeks.merge`). Os
  dois nunca se somam para a mesma campanha × semana.
- Gasto semanal nunca é repartido por dia. No diário, Ads e cruzadas são indisponíveis por grão.
- O relatório por dia exclui o dia da exportação (`partial`). A versão mais nova de cada dia vale.

## Testes

`tests/test_routine.py`, `src/features/routine/RoutineView.test.tsx` (fixtures em
`src/features/routine/__fixtures__/`, geradas do seed sintético de `tests/test_routine.py`).
