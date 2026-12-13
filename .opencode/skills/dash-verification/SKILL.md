---
name: dash-verification
description: Roda a verificação completa do Dash Analytics antes de concluir ou commitar (pytest, ruff nos arquivos alterados, Vitest, build, lint e validadores de catálogo/DAX/glossário). Use ao fechar qualquer tarefa ou antes de um commit.
---

# Dash Verification

Suíte proporcional ao risco, com resultado **literal** no relatório final. Nunca afirme teste que não executou.

## Ordem enxuta durante o desenvolvimento

Rode primeiro só o foco da mudança, por exemplo:

```powershell
python -m pytest tests/test_brand_plan.py tests/test_brand_plan_api.py -q -p no:cacheprovider --tb=short --basetemp "$env:TEMP\dash-bt"
npx vitest run src/features/management/BrandBudgetView.test.tsx
npx tsc -b
```

## Antes de concluir (tarefa com código)

```powershell
python -m pytest -q -p no:cacheprovider --tb=short --basetemp "$env:TEMP\dash-bt-final"
python -m ruff check <arquivos-python-alterados>
npm test
npm run build
npm run lint
npm run test:e2e
python scripts/validate_metric_catalog.py
python scripts/validate_analysis_catalog.py
python scripts/validate_dax_contract.py
python -m scripts.validate_reference_fixture
python -m scripts.build_glossary --check
```

Notas honestas do estado atual do repo:

- O pytest não escreve no banco real: `conftest.py` da raiz fixa `LOCAL_DB_PATH` (e desliga backup/pasta de entrada) antes do import do app. Se um teste passa na sua máquina e falha numa instalação limpa, ele presumia dado do desenvolvedor — faça o teste criar os próprios dados.
- `npm run test:e2e` também audita todas as telas (`e2e/screens-audit.spec.ts`); `AUDIT_CLICKS=1` aciona os botões. Gráfico novo usa `Chart` (`label` obrigatório).
- `--basetemp` é necessário (fixtures com caminhos longos no Windows). Sem ele, falhas de coleta podem ser do111 ambiente, não do código.
- `ruff` no repo inteiro tem dívida pré-existente grande: rode nos **arquivos alterados** e deixe os arquivos novos limpos (inclui `FURB157` — `Decimal(30)`, não `Decimal("30")` — e `B023` em closures de loop). Não “arrume o mundo” no mesmo diff.
- `npm run lint` (oxlint) pode mostrar warnings pré-existentes em outros arquivos; garanta zero aviso **nos arquivos novos/alterados** (ex.: sem `setState` em efeito — ajuste estado na renderização quando a prop muda).
- Se uma suíte falhar, distinga causa sua de pré-existente com evidência (rode o teste isolado; confira contra o commit anterior se precisar). Corrija o que é seu; o resto, reporte.

## Fechamento

- `git diff --check` e revisão do diff: sem segredo, sem `float` monetário, sem dado do vendedor, sem arquivo scratch versionado.
- Commit **local** só quando o usuário pedir, com `git commit --no-gpg-sign -m "<título>"`. Push somente com confirmação explícita.
- Relatório final em português: o que foi feito, arquivos, comandos exatos executados com contagens (ex.: “1063 passed”), o que **não** foi testado (ex.: jornada visual no navegador) e limitações abertas.
