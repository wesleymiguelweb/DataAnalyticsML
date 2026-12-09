# Contrato: Projeção e meta

Tela "Como estou › Projeção e meta". Rota `GET /api/v1/management/projection`; meta e margem por `PUT /api/v1/management/revenue-goal`.
Código: `backend/app/analytics/projection.py` (fechamento e meta), `ads_scenario.py` (cenário de Ads), `projection_service.py` (leitura dos dados publicados).

## Entrada

* Faturamento bruto **diário** (`vendas › faturamento_bruto` por dia), só de dias completos.
* O dia em curso (fuso America/Sao_Paulo) fica de fora: a planilha costuma ser exportada antes de ele terminar. O dia mais recente usado é `min(última venda, ontem)`.
* Dia sem registro dentro do intervalo observado é lacuna, nunca zero. Com lacuna, a resposta é `insufficient_history` com o motivo.
* Cenário de Ads: relatório semanal de campanha (`ml_campaign_week`), só semanas completas (segunda a domingo).

## Fechamento do mês

* Projeção = realizado do mês + média por dia da semana das últimas 8 semanas para os dias que faltam.
* Baselines: ritmo do mês (realizado ÷ dias passados × dias do mês) e repetir o mês anterior.
* **Backtest walk-forward**: para cada mês inteiramente observado e cada corte (dia 7, 14 e 21), projeta o mês usando só dados até o corte e compara com o total real. Exige 28 dias de treino antes do corte.
* O método do dia da semana só é usado se o erro médio (MAPE) dele for **menor** que o do ritmo do mês; empate não é vitória. Se não for, a projeção usa o ritmo do mês e a tela diz isso.
* Faixa = `central × (1 ± MAPE)`. É o erro médio medido, **não** intervalo de confiança; o pior erro medido aparece junto.
* Menos de 6 testes, histórico curto (< 28 dias) ou lacuna: `status = insufficient_history`, `projection = null`, e só o ritmo do mês, marcado `validated: false`.
* Avisos: datas promocionais (novembro e dezembro; o histórico tem menos de um ano), Black Friday dentro da janela de treino de dezembro, corte mínimo no dia 7.

## Meta e ritmo semanal

* A meta é digitada pelo usuário, por mês (`ads_setting` nome `meta_faturamento`, chave `AAAA-MM`; append-only, vale a última versão). O app não inventa meta.
* Semanas são segunda a domingo, só com os dias que faltam; a semana parcial é marcada. O necessário por semana reparte o que falta para a meta **na proporção do projetado**, e a soma é exatamente o que falta (centavos).
* Sem projeção validada: `sem_projecao` e nenhuma semana inventada. Meta ≤ 0 é tratada como sem meta. Meta já batida: `meta_batida`.
* Margem de contribuição mínima: padrão 3% (editável, `margem_minima_contribuicao`). O estado é `unavailable` enquanto o custo do produto não cobrir o faturamento; o motivo traz a cobertura atual. Nunca é calculada com custo ausente tratado como zero.

## Cenário de Ads (teto otimista)

* Linha = campanha-semana com perda por orçamento ≥ 15 pontos (mesmo limite de `campaign_share`).
* Impressões extras = impressões ganhas × perda por orçamento ÷ participação ganha; gasto e receita extras mantêm a eficiência da própria semana.
* É um **teto**: a impressão marginal costuma converter pior e a classificação pode mudar. Receita atribuída é bruta, não é lucro nem efeito causal.
* Linha sem participação calculada ou com participação ganha zero fica fora e é contada. Participação nunca é média entre campanhas.
* `extra_*_above_target` separa campanhas cujo ROAS já passou do ROAS objetivo; é o único recorte que o diagnóstico recomenda.
* Também informa a fatia do gasto que ocorreu em campanhas-semana limitadas por orçamento: mostra se a verba é de fato o gargalo.

## O que a tela não afirma

* Não chama a faixa de intervalo de confiança nem a projeção de meta.
* Não prevê efeito de mudar verba, preço ou objetivo.
* Não calcula contribuição nem lucro sem custo do produto.

## Testes

`tests/test_projection.py` (cálculo, sem vazamento do futuro, lacunas, meta), `tests/test_ads_scenario.py`, `tests/test_projection_api.py` (rota, dia em curso, dados antigos, meta por mês, validação), `src/features/management/ProjectionView.test.tsx`.
