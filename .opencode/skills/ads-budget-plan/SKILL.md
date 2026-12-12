---
name: ads-budget-plan
description: Trata verba, orçamento e eficiência de Ads do Mercado Livre (teto por marca/campanha, plano de verba, ACOS/ROAS/TACOS/CPC, campanhas compartilhadas e atribuição). Use em qualquer mudança de brand_budget, brand_plan, cpc_control, budgets ou diagnóstico de campanhas.
---

# Ads Budget Plan

Regras de domínio de Ads deste projeto (`AGENTS.md` §7, §8 e §10; decisões em `docs/contracts/brand_plan.md`, `docs/contracts/campaign_diagnosis.md` e ADR 0021). Em conflito, o contrato/ADR vence a memória.

## Verdades que não se negociam

- Hierarquia **campanha → grupo → anúncio** com métrica separada por grão nativo. Nunca some pai com filho, nunca copie gasto/receita da campanha para os anúncios e nunca use `DISTINCT` para mascarar fan-out. Roll-up = pai **ou** filhos com cobertura completa, mesma moeda/período/atribuição.
- Razões sobre **somas compatíveis**: CTR = Σcliques÷Σimpressões, CPC = Σgasto÷Σcliques, ACOS = Σgasto÷Σreceita atribuída, ROAS = Σreceita÷Σgasto. Nunca média simples de percentuais diários.
- Envelope, verba planejada/alocada, orçamento configurado na plataforma e **gasto efetivo** são coisas diferentes. Só gasto efetivo entra em custo/margem.
- Receita atribuída é métrica de atribuição, não lucro nem incremento causal. Sem COGS/tarifa/frete/imposto no mesmo grão, o resultado é parcial/indeterminado — nunca “margem real”.
- Ausente é `unavailable`/`partial`, nunca zero. Dinheiro em `Decimal`; percentuais em pontos percentuais.
- Nada escreve no Mercado Livre: plano salvo e diário de ações são registros locais append-only (com lápide e auditoria).

## Plano de verba por marca (resumo operacional)

- Verba do mês = `cap_amount` da regra da marca vigente (fonte única). Simular outro valor é prévia; salvar recalcula no servidor com a verba da regra.
- Campanha própria = marca antes do colchete no nome. Nas compartilhadas, o gasto da marca vem do anúncio resolvido e a reserva cobre só os dias restantes; gasto sem marca fica visível em `unmapped_shared`.
- Prova de ROAS pelo **histórico semanal** (bootstrap 80%, semente fixa), não pelo mês corrente; capacidade pela perda de impressões por orçamento ponderada por impressões. Modo retorno usa ACOS alvo; escala usa ACOS máximo; ACOS por campanha substitui só naquela campanha.
- Verba sem destino provado vira **sobra nomeada** com alavancas — nunca force gasto abaixo do piso. Corte, quando a verba é menor que o ritmo, começa pelo menos eficiente.
- Antes/depois de ação aplicada é **associação**, não prova de causa; o texto vai para a tela e para o payload.

## Arquivos e testes

- Cálculo puro: `backend/app/analytics/brand_budget.py`, `brand_plan.py`, `cpc_control.py`; rotas em `backend/app/api/v1/management.py`; persistência em `backend/app/core/local_db.py`.
- Testes obrigatórios para mudança de regra: `tests/test_brand_plan.py`, `tests/test_brand_plan_api.py`, `tests/test_cpc_control.py` — incluindo campanha multi-anúncio, anúncio que muda de campanha, filho sem métrica, campanha só agregada, duplicação entre fatos, orçamento acima do limite, zera/negativo/nulo e isolamento por workspace/perfil.
- Se a fórmula mudar, atualize o contrato correspondente e o catálogo semântico (`metrics/metric_catalog.yml`) e rode os validadores (skill `dash-verification`).
