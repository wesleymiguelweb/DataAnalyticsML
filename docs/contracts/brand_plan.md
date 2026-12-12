# Contrato do plano de verba por marca (`/api/v1/management/brand-plan`)

Tela **Onde investir › Verba por marca › Plano do mês** (`/ads/marcas`, chave interna
**Regras | Plano do mês**). Pergunta: com a verba desta marca neste mês, onde aplicar, quanto
esperar de cliques/vendas/receita, qual ROAS objetivo configurar e qual ROAS real é necessário?

Decisão: `docs/adr/0021-plano-de-verba-por-marca.md`. Código:
`backend/app/analytics/brand_plan.py` (cálculo puro + serviço),
`backend/app/core/local_db.py` (`brand_plan`, `brand_plan_line`, `ads_action`),
`backend/app/api/v1/management.py` (rotas), `src/features/management/BrandPlanPanel.tsx` (tela).

## Fontes e grão

| Dado | Fonte | Grão/regra |
|---|---|---|
| Verba do mês | Regra da marca (`brand_budget_rule.cap_amount` vigente no mês), a mesma da aba **Regras** | Uma por marca/mês. Não há segunda verba: simular outro valor é prévia e **não** é o que salva |
| Gasto, receita, cliques, impressões, pedidos das campanhas próprias | Relatório de campanha (`ml_campaign_summary.md`), períodos inteiros dentro do mês | campanha × mês (soma das semanas do relatório) |
| Histórico para provar ROAS | Semanas em `ml_campaign_placement.md`, com preferência sobre o relatório de campanha na mesma semana (sem somar as duas fontes) | campanha × semana, até 16 semanas antes do fim do mês |
| Campanhas compartilhadas | Fatos por anúncio (`product_ads.md`) com a marca resolvida pelo resolvedor de marcas da aba Regras | campanha compartilhada × marca, pelo anúncio — nunca pelo título |
| Configuração | `latest_campaign_config` (orçamento diário, ROAS objetivo, status da exportação mais recente) | campanha, retrato da data da exportação |
| ACOS | `ads_efficiency_target`: campanha primeiro, depois a da conta (`__conta__`); a simulação da tela vem antes dos dois | percentual em pontos percentuais |

Campanha **própria** da marca = a que traz a marca antes do colchete no nome (`Rofer [A]` → Rofer),
comparada sem acento/caixa. Toda campanha do mês que não é própria é tratada como compartilhada para
a marca: só entra o gasto dos anúncios cuja marca resolvida é a dela. Gasto compartilhado sem marca
não entra em verba nenhuma e aparece em `unmapped_shared` (na tela e no aviso).

Grão do plano: `workspace_id + profile_id + month + brand + mode` (+ parâmetros simulados no cálculo).
Linha: uma por campanha própria. Dinheiro e percentuais trafegam como **strings decimais** (`Decimal`
no servidor); ausente é `null`/`unavailable`, nunca zero. Nada é escrito no Mercado Livre.

## Verba disponível, reserva e ritmo

```
dias_no_mes, dias_cobertos (done), dias_restantes = dias_no_mes − done
reserva_compartilhada = gasto_compartilhado_da_marca ÷ done × dias_restantes   (só a reta final)
disponível (allocatable) = verba − gasto_total_da_marca_no_mês − reserva_compartilhada
ritmo_futuro (baseline) = gasto_da_campanha ÷ done × dias_restantes
```

`done` conta os dias cobertos pelos relatórios de campanha e pelos fatos de Ads dentro do mês;
`data_to` é o último dia coberto (limitado ao fim do mês). Cobertura incompleta é avisada: projeção e
plano da reta final são estimativas. Se o gasto já passou da verba, `over_budget` mostra o excesso e o
plano futuro fica em zero — o plano não desfaz gasto feito.

## Piso de ROAS, prova e capacidade

- Modo **retorno**: piso = `100 ÷ ACOS alvo`. Modo **escala**: piso = `100 ÷ ACOS máximo`.
  ACOS por campanha (informado ou da tabela de metas) substitui o do modo **só naquela campanha**;
  campanha sem ACOS nenhum fica `sem_piso`, fora da distribuição, com explicação. Sem piso em nenhuma
  campanha, o estado é `sem_acos`.
- **Prova pelo histórico, não pelo mês corrente:** faixa de 80% do ROAS semanal por bootstrap das
  semanas com gasto (400 reamostras, semente fixa por campanha; menos de 3 semanas não forma faixa).
  Exige histórico com gasto ≥ R$ 30. Classificação contra o piso da campanha:
  `prova_acima` (faixa inteira acima), `incerta` (cruza), `prova_abaixo` (faixa inteira abaixo),
  `amostra_insuficiente`, `sem_gasto`, `sem_piso`. O ROAS do mês continua na linha como realização,
  separado do ROAS histórico usado na prova.
- **Capacidade** de uma campanha no mês: ritmo projetado (`gasto ÷ done × dias_no_mes`) multiplicado
  por `1 + % perdidas por orçamento ÷ % ganhas`, limitado a `[1, 4]`. As participações são médias das
  semanas ponderadas por impressões (somar percentuais de semanas diferentes compararia tamanhos
  diferentes). Sem participação no relatório, a capacidade é só o ritmo — verba nova não é prometida
  onde não há perda por orçamento declarada. Se a maior perda é por classificação (posição), a linha
  e as alavancas dizem isso.

## Distribuição

- Verba **acima** do ritmo: o extra vai só para `prova_acima`, do maior ROAS histórico para o menor,
  até a capacidade de cada uma. O que sobra vira `leftover` (“sobra sem destino”), nunca gasto forçado
  abaixo do piso. As alavancas (`levers`) nomeiam o caminho: reavaliar campanha incerta, perda por
  posição (não por verba) ou manter como reserva.
- Verba **abaixo** do ritmo: corta do menos eficiente para o mais eficiente (prova abaixo → incerta/
  sem piso → amostra insuficiente → sem gasto → provado acima; dentro do grupo, menor ROAS primeiro,
  desempate pelo nome) até o futuro caber no disponível.
- Sem verba ou sem ACOS: o plano mantém o ritmo atual e explica a lacuna (`sem_verba`/`sem_acos`).

## Esperado, cliques por venda e ROAS necessário

Por campanha, sobre o mês (realizado + futuro planejado), com `null` quando a base não sustenta:

- `CPC = gasto ÷ cliques`; `CVR = pedidos ÷ cliques` só com ≥ 30 cliques (senão `null`), com faixa de
  Wilson de 80%; ticket de Ads = receita ÷ pedidos.
- Futuro: `cliques = gasto_futuro ÷ CPC`, `pedidos = cliques × CVR`, `receita = receita_atual + pedidos × ticket`.
  Se faltar CPC/CVR/ticket, o esperado fica `null` — nunca zero.
- Cliques por venda = `1 ÷ CVR`, com faixa invertida da faixa de Wilson; orçamento por venda =
  cliques por venda × CPC. A tela mostra também o agregado da marca (`clicks_per_sale`, `budget_per_sale`).
- **ROAS objetivo sugerido** a configurar = piso ÷ rendimento, com rendimento = ROAS histórico ÷
  ROAS objetivo atual da exportação, limitado a `[0,3; 1,5]` (a mesma regra clampada de `cpc_control`).
  Por campanha, o “necessário real” é o piso dela. Com meta de faturamento, o topo mostra
  `required_roas = meta ÷ verba`, pedidos/cliques/verba necessários pelos agregados da marca e o
  estado `alcancavel` / `conflita_com_piso` / `nao_alcancavel` contra a receita esperada.

## Persistência (append-only, com lápide)

- `brand_plan`: cabeçalho versionado por `plan_id` (marca, mês, modo, verba calculada, ACOS/meta
  usados, `status` rascunho/aprovado/arquivado, observação, autor, `supersedes`). `payload` guarda o
  cálculo inteiro mostrado ao salvar — reimportar relatório não muda o plano salvo.
- `brand_plan_line`: uma linha por campanha daquela versão (planejado mês/dia, ROAS sugerido e
  necessário, esperado, `why`).
- `ads_action`: diário manual do que foi aplicado (ou planejado) no Mercado Ads — tipo, campanha,
  valor, data efetiva, observação, situação planejada/aplicada, autor. É registro local.
- Excluir grava versão nova com status `excluido`/`excluida` (lápide): sai das listas, o histórico
  continua legível por `GET /brand-plan/{plan_id}`. Toda gravação entra na trilha de auditoria
  (`brand_plan.save`, `ads_action.save`) e exige papel `admin`/`manager`.

## Rotas

| Rota | Uso |
|---|---|
| `GET /api/v1/management/brand-plan` | Cálculo corrente. Query: `month` (padrão: mês da verba), `brand` (obrigatório), `mode=retorno\|escala`, `target_acos`, `max_acos`, `goal_revenue`, `budget` (simulado, só nesta prévia). Devolve o plano + `unmapped_shared` + `saved` (versões do mês/marca) |
| `POST /api/v1/management/brand-plan` | Salva versão. O servidor **recalcula** e ignora números do cliente; aceita `plan_id` para versionar, `status`, `note`. A verba simulada **não** é persistida: salvar usa a verba da regra |
| `GET /api/v1/management/brand-plan/saved` | Última versão de cada plano (filtros `month`/`brand`) |
| `GET /api/v1/management/brand-plan/{plan_id}` | Snapshot (`plan.payload` + `lines`) e `comparison` plano × realizado |
| `DELETE /api/v1/management/brand-plan/{plan_id}` | Lápide do plano |
| `GET/POST /api/v1/management/brand-actions` · `DELETE .../{action_id}` | Diário de ações. POST com `action_id` corrige (versão nova) |

Comparação (`compare_plan`): por campanha, planejado do mês (snapshot), ritmo até a data
(`planejado × dias_cobertos ÷ dias_no_mes`), gasto/receita/ROAS reais do mês e receita esperada do
snapshot. É **associação, não prova de causa** — o texto vai na tela e no payload.

## Limites declarados (vão para a tela em `limits`/`warnings`)

- Orçamento diário, ROAS objetivo e status são os da **data da exportação**, repetidos em todos os
  períodos: não há histórico de mudança de meta, e a razão realizado ÷ meta não é afirmação histórica.
- A faixa semanal é estimativa estatística com semente fixa; o Mercado Ads ajusta CPC sozinho.
- Receita de Ads é bruta e não é lucro: os relatórios não trazem CMV, tarifa nem frete aqui.
- Campanha pausada na exportação é avisada; seus números são do período em que esteve ativa.

Identidades para testar: `planned_total = gasto_total + futuro_próprio + reserva`;
com verba e sobra, `planned_total + leftover = verba`; com corte, o futuro fecha no disponível.
Testes: `tests/test_brand_plan.py` (cálculo puro) e `tests/test_brand_plan_api.py` (rotas, versões,
lápide, comparação, diário) + `src/features/management/BrandBudgetView.test.tsx` (tela).
