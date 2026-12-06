# 04 — Motor analítico: descritivo, diagnóstico, preditivo e prescritivo

**Status:** documentação de referência para implementação.  
**Pré-requisitos:** `00`–`03`.  
**Fonte única de fórmulas:** `metrics/metric_catalog.yml`. Toda métrica exibida referencia `metric_id` + versão. Se o catálogo e o código divergirem, bloquear publicação e resolver a divergência com alteração versionada do catálogo/contrato; ADR é necessária quando a mudança altera uma decisão arquitetural. O compilador semântico central é um componente-alvo ainda não consolidado: hoje os cálculos estão distribuídos entre `metric_math.py`, `analysis_engine.py`, serviços analíticos e adaptadores de rota. Não criar uma segunda fórmula para preencher essa lacuna; consolidar antes de declarar paridade completa.

---

## 1. Contrato comum de execução

Toda execução persistida em `analysis_runs` contém: fingerprint, filtros, período, grão, moeda, fontes/lotes, versão dos catálogos, método, parâmetros, cobertura, qualidade e lineage.

```python
@dataclass(frozen=True)
class AnalysisResult:
    status: Literal["descriptive", "exploratory", "diagnostic", "predictive", "prescriptive"]
    grain: str
    currency_code: str | None
    coverage: dict[str, str]
    quality: dict[str, str]
    data_as_of: str | None
    calculated_at: str
    metric_catalog_version: str
    values: dict[str, Decimal | None]
    warnings: list[str]
```

Estados de dado (separados de frescor):

- `complete_actual`, `partial_actual`, `manual_completed`, `estimated`, `unavailable`.
- Frescor é metadado à parte: `fresh`, `stale`, `unknown`.

Nenhuma função retorna `0` para representar ausência. Razões com denominador ausente retornam `None`.

---

## 2. Motor descritivo — financeiro e unit economics

### 2.1 DRE gerencial (por período, conta, categoria, SKU)

```text
gross_revenue              = SUM(gross_line_amount)
returns_amount             = SUM(returns_amount)
seller_discount_amount     = SUM(seller_discount_amount)
effective_net_revenue      = gross_revenue - returns_amount - seller_discount_amount
cogs_amount                = SUM(cogs_amount)              # vigente na data do pedido
packaging_amount           = SUM(packaging_amount)
platform_fee_amount        = SUM(fee_percent_amount + fixed_fee_amount)
shipping_amount            = SUM(shipping_effective_amount)
tax_amount                 = SUM(tax_amount)
contribution_before_ads    = effective_net_revenue - (cogs + packaging + fees + shipping + taxes)
ads_spend                  = SUM(ads_spend_effective)
contribution_after_ads     = contribution_before_ads - ads_spend
```

`effective_net_revenue` é a base de comissão e imposto. `meli_cofunding_amount` não entra na receita do vendedor.

### 2.2 Razões (sempre entre somas)

```text
contribution_margin_percent = contribution_after_ads / effective_net_revenue * 100
acos_percent                = ads_spend / attributed_revenue_total * 100
tacos_percent               = ads_spend / effective_net_revenue * 100
roas                        = attributed_revenue_total / ads_spend
ads_revenue_share_percent   = attributed_revenue_total / gross_revenue * 100
```

TACOS padrão é de perfil e usa receita líquida total do mesmo perfil/período/moeda. TACOS por SKU exige gasto explicitamente mapeado ao SKU/listing e receita do mesmo SKU; separar `verified` de `estimated`. Nunca chamar gasto de campanha dividido por venda total de perfil de "TACOS da campanha".

`roi_percent_platform`, quando vier da fonte, segue `(receita atribuída - custo) / custo * 100`. É uma definição da plataforma e não entra em margem, POAS ou lucro contábil; exibir rotulado como "ROI do painel ML".

### 2.3 Capacidade de mídia (equilíbrio)

```text
break_even_spend       = max(contribution_before_ads, 0)
spend_above_break_even = max(ads_spend - break_even_spend, 0)
pre_ads_deficit        = min(contribution_before_ads, 0)
```

É aritmética de capacidade, **não** previsão de elasticidade nem recomendação de gasto.

ACOS de equilíbrio unitário:

```text
break_even_acos_percent = (unit_price - unit_variable_cost) / unit_price * 100
```

Este cálculo é unitário e pode não incorporar devoluções agregadas; quando a contribuição agregada do SKU for negativa e o break-even unitário positivo, a UI deve exibir a nota explicativa (já implementada na Central de SKUs).

### 2.4 Sinais por SKU

| Sinal | Regra |
|---|---|
| `pre_ads_deficit` | contribuição antes de Ads < 0 |
| `post_ads_deficit` | antes ≥ 0, depois < 0 |
| `break_even` | depois == 0 |
| `no_media` | gasto == 0 |
| `profitable` | depois > 0 |

### 2.5 Leitura unitária e total (obrigatória no cadastro manual)

Toda análise de SKU — manual ou importada — devolve dois blocos derivados dos mesmos componentes:

```text
UNITÁRIO:  net_price_unit, commission_unit, tax_unit, shipping_unit,
           cogs_unit, packaging_unit, contribution_before_ads_unit,
           ads_cost_unit, contribution_after_ads_unit,
           margin_before_ads_pct, margin_after_ads_pct, break_even_acos_pct

TOTAL:     gross_revenue_total, seller_discount_total, meli_cofunding_total,
           deductions_by_component_total (R$ e % sobre a receita),
           contribution_before_ads_total, ads_spend_total,
           contribution_after_ads_total
```

O total é `unitário × unidades` somente quando todas as premissas são constantes; com tarifa por faixa, imposto por NCM ou descontos distintos, o total é somado a partir das linhas. Nunca extrapolar margem unitária para o total quando as premissas divergirem.

### 2.6 Share de Lucro e "falsos campeões"

```text
revenue_share_percent = SUM(net_revenue_sku) / SUM(net_revenue_account) * 100
profit_share_percent  = SUM(contribution_after_ads_sku) / SUM(contribution_after_ads_account) * 100
```

Comparar as duas participações revela SKUs com alta receita e lucro baixo/negativo. Nenhum rótulo de "campeão" é atribuído apenas por faturamento.

### 2.7 Estatística descritiva adicional

- Mediana e percentis (P10/P50/P90) de margem por SKU — a média esconde outliers de frete.
- Desvio padrão e IQR de margem por categoria/logística.
- Curva ABC **multicritério**: faturamento, lucro líquido e giro; cada critério com peso declarado.
- Pareto de gasto Ads para identificar poucos anúncios que consomem a maior parte da verba.
- Feed **Live Action**: últimas vendas disponíveis com preço, tarifa, frete, custo e margem unitária. É um retrato da última carga (`data_as_of` + `freshness`), nunca "tempo real da fonte". Cada linha referencia `metric_id`.

---

## 3. Simulador de preço, promoção e volume

### 3.1 Nova margem após desconto

```text
new_price            = list_price * (1 - discount_percent/100)
new_net_revenue      = new_price * units * (1 - return_rate)
new_contribution     = new_net_revenue - costs - fees(new_price) - taxes(new_price)
new_margin_percent   = new_contribution / new_net_revenue * 100
```

Tarifas mudam por faixa/modalidade; a regra é temporal e versionada. Nunca usar uma taxa única para todas as faixas.

### 3.2 Break-even de volume

```text
target_total_contribution = current_total_contribution
required_units            = target_total_contribution / new_unit_contribution
volume_increase_percent   = (required_units / current_units - 1) * 100
```

Se `new_unit_contribution <= 0`, retornar `unavailable` com aviso: nenhum volume recupera margem unitária não positiva.

### 3.3 Score de elegibilidade promocional (0–100)

Componentes normalizados e pesos declarados:

```text
score = w1 * margin_after_promo_ok
      + w2 * stock_coverage_ok
      + w3 * historical_cvr
      + w4 * price_competitiveness
```

`margin_after_promo_ok` é 1 somente se a margem pós-desconto respeita o guardrail. Resultado: `enters_campaign` ou `blocked`, com motivo explícito. Nunca aprovar campanha que viole guardrail sem exceção humana registrada.

---

## 4. Motor diagnóstico

### 4.1 Ponte de lucro (decomposição de variância)

Comparar período atual contra baseline comparável (mesmo grão, moeda, janela e fonte):

```text
ΔProfit = Volume + Preço + Mix + Frete/Tarifa + Ads + Devoluções + Imposto
```

Cada termo é calculado com a substituição controlada de um fator por vez sobre o baseline (decomposição sequencial), e a soma dos termos fecha com `ΔProfit` dentro de tolerância `MONEY_QUANT`.

```python
def bridge(baseline: Facts, current: Facts) -> Bridge:
    """Cada efeito isolado; resíduo explícito, nunca distribuído silenciosamente."""
```

**Não afirmar causalidade** sem desenho/assunções documentadas. O resultado é "fatores contribuintes", não "causa provada".

### 4.2 LISB e LISAR

- `LISB` (Lost Impression Share by Budget): perda por orçamento esgotado.
- `LISAR` (Lost Impression Share by Rank): perda por posição/lance/relevância.

Regras de leitura:

| Condição | Interpretação |
|---|---|
| Margem alta + estoque saudável + LISB alto | verba reprimida; candidato a aumento |
| LISAR alto + ACOS bem abaixo do break-even | candidato a subir lance/ROAS alvo |
| LISB alto + margem abaixo do guardrail | não aumentar; corrigir margem antes |

Valores vêm da fonte; nunca inferidos de gasto ou impressões.

### 4.3 Anomalias

- Z-score robusto (mediana/MAD) por SKU para frete, CPC e CVR.
- Isolation Forest (`scikit-learn`) sobre vetor `(frete_unitário, cvr, devolução, cpc, impressões)` com seeds fixos e janela declarada.
- Saída: `anomaly_score`, `reason_codes`, `comparable_baseline`. Nenhum alerta sem baseline comparável.

### 4.4 Diagnóstico multi-fatorial de queda

Cruzar, com pesos/fatores declarados: perda de Buy Box, ruptura em itens Curva A, queda de CVR após avaliações negativas, qualidade de ficha, guerra de preços. Separar **causas de dados** (importação incompleta) de **causas operacionais**.

---

## 5. Motor preditivo

### 5.1 Regras obrigatórias

- Ordem cronológica preservada; **nunca embaralhar** série temporal.
- Split temporal walk-forward; validação com horizonte igual ao da previsão.
- Baseline ingênuo (última semana/mês) sempre comparado.
- Métricas de erro: MAE, RMSE, MAPE/sMAPE quando denominador válido, e WAPE.
- Intervalos de confiança (cenários conservador, realista, otimista).
- `insufficient_history` quando a janela mínima (padrão: 90 dias) ou a qualidade não são atendidas.

### 5.2 Forecast

```python
# StatsForecast — validar API atual com Context7 antes de escrever
model = StatsForecast(models=[AutoARIMA(), SeasonalNaive(season_length=7)], freq="D")
forecast = model.forecast(h=horizon, level=[80, 95])
```

Horizontes: 7, 15 e 30 dias. Sazonalidade semanal e tendência recente. Nenhuma previsão é apresentada como dado confirmado.

### 5.3 Ruptura de estoque

```text
daily_velocity     = forecast_units / horizon_days
coverage_days      = sellable_stock / daily_velocity   (somente se velocity > 0)
stockout_date      = last_stock_date + coverage_days
```

Estoque = Full + próprio, com datas de snapshot distintas. Sem velocidade válida, retornar `unavailable`. Guardrail: cobertura abaixo do lead time reduz/pausa Ads.

---

## 6. Motor prescritivo (proposta futura — não implementado, fora dos 4 tipos do catálogo)

### 6.1 Guardrails

Por SKU/categoria/curva, com vigência:

```text
contribution_margin_percent >= min_margin
acos_percent                <= break_even_acos_percent
coverage_days               >= lead_time_days
budget_spend                <= planned_budget
```

Violação gera bloqueio ou exceção humana; nunca execução silenciosa no MVP.

### 6.2 Otimizador de alocação de verba

Maximizar lucro esperado sujeito a:

```text
Σ allocation_i                 <= envelope
allocation_i                   >= 0
allocation_i                   <= cap_i
acos_i                         <= break_even_acos_i - safety_margin
coverage_days_i                >= lead_time_i
```

Resolver com `scipy.optimize` (SLSQP ou linprog quando linearizável). A função objetivo usa POAS/lucro esperado estimado, rotulado `estimated`. Entrega é um **plano**, não uma alteração na plataforma.

### 6.3 Simulador What-If

Operações locais: mudar preço, custo, desconto, verba e lance; recalcular margem, break-even, ACOS e cobertura. Toda simulação é marcada `estimated` e não persiste como fato.

### 6.4 Loop de impacto de 7 dias

1. `decision_logs` registra snapshot antes da decisão, métricas que a motivaram e impacto esperado.
2. Após 7 dias, buscar fatos posteriores do mesmo grão.
3. Calcular `realized_impact` com baseline comparável.
4. Exibir lucro gerado por otimizações, separando `verified` de `estimated`.

Sem baseline comparável, o impacto é `unavailable`, não zero.

---

## 7. Testes obrigatórios

- Invariantes matemáticas com Hypothesis: `direct + indirect == total`; razões entre somas; soma dos termos da ponte == Δ lucro.
- Idempotência: reprocessar o mesmo lote não altera Gold.
- Arredondamento: dinheiro com `Decimal`, `ROUND_HALF_UP`, duas casas.
- Zero, negativo, nulo, ausente e moeda mista.
- Walk-forward: nenhum dado futuro no treino.
- Paridade: Python, SQL (DuckDB), API, MCP e export retornam o mesmo valor para a mesma fixture.

```powershell
python -m pytest -q
python scripts/validate_metric_catalog.py
python scripts/validate_analysis_catalog.py
python -m scripts.validate_reference_fixture
```
