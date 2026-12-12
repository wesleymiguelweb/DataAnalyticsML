---
name: dash-docs-decisions
description: Documenta datasets, telas, métricas e decisões no Dash Analytics (contratos em docs/contracts, ADRs numerados, glossário antes da tela, índices e guias). Use ao criar/alterar relatório importado, métrica, regra de negócio ou nome visível ao usuário.
---

# Dash Docs & Decisions

Documentação é parte da entrega (`AGENTS.md` §14): o próximo agente precisa reconstruir o porquê sem depender da conversa.

## Onde cada coisa mora

| Conteúdo | Lugar |
|---|---|
| Contrato de dataset/análise (grão, chave, aliases, nulos, reconciliação) | `docs/contracts/<dataset>.md` + linha em `docs/contracts/README.md` |
| Decisão de arquitetura/regra irreversível ou cara de reverter | `docs/adr/NNNN-<slug>.md` (próximo número livre; nunca reusar) |
| Nome/explicação de fonte, dimensão ou medida na tela | `metrics/glossary.yml` **antes** da tela; gere a cópia com `python -m scripts.build_glossary` (nunca edite `frontend/contracts/glossary.ts` à mão) |
| O que exportar, de onde, para que período | `docs/GUIA_PLANILHAS.md` |
| Rotina/operação e nomes de tela | `README.md`, `docs/DEPLOY.md` quando aplicável |

## Regras

- Termo novo no glossário: nome curto (≤ 32 caracteres), sem parênteses, único, com descrição. Nome antigo em `evitar` não pode **aumentar** na tela/código (ratchet `tests/test_glossary.py::test_legacy_names_only_go_down`): use o nome canônico (ex.: “Receita de Ads”, não “Receita atribuída”). Se trocar um nome, rode `python -m scripts.build_glossary --debt` para baixar a linha de base — nunca suba a base para fazer o teste passar.
- Métrica nova/alterada entra em `metrics/metric_catalog.yml` (fórmula, unidade, grão, agregação, origem, nulos) e roda `python scripts/validate_metric_catalog.py`; template/campo manual novo roda `python scripts/validate_analysis_catalog.py` e exige `metric_id` existente.
- ADR registra: contexto, decisão numerada e consequências — incluindo o que **não** foi prometido. Se a implementação divergir da spec, nomeie a divergência no ADR em vez de ajustá-la em silêncio.
- Contrato novo cita código e testes reais (`backend/app/...`, `tests/test_*.py`, tela em `src/features/...`). Não documente endpoint/campo que não existe.
- Mudou nome de tela/aba: confira `src/app/navigation.ts` + `navigation.test.ts`, `docs/DEPLOY.md` e qualquer teste que asserte o rótulo antigo.

## Verificação mínima

```powershell
python -m pytest tests/test_docs_references.py tests/test_glossary.py -q -p no:cacheprovider --basetemp "$env:TEMP\dash-bt-docs"
python -m scripts.build_glossary --check
```

Se nenhum código mudou, declare isso no relatório em vez de rodar a suíte inteira sem necessidade.
