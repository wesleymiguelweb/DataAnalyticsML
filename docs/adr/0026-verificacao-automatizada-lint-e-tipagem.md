# ADR 0026 — Verificação automatizada: CI, régua de lint e dívida de tipagem

- **Data:** 2026-12-13
- **Situação:** aceita
- **Contexto medido:** avaliação de qualidade de 2026-12-13

## Contexto

O projeto exigia, em `AGENTS.md`, rodar testes, lint, typecheck e validadores antes de
concluir qualquer tarefa — mas nada disso era verificado automaticamente. Não havia
`.github/workflows`: todo gate dependia de alguém lembrar de executá-lo na própria máquina.

Duas consequências apareceram na medição:

1. **A régua de lint não estava escrita.** `[tool.ruff]` declarava apenas `line-length` e
   `target-version`, sem `select`, então valia o conjunto padrão do ruff — que muda a cada
   release. Com a régua clássica (E4/E7/E9/F) o backend tinha 110 erros; com o padrão do
   ruff 0.17 o mesmo código tinha 1918. A dívida mudava sozinha.
2. **`strict = true` do mypy nunca tinha sido executado.** O pacote nem estava instalado
   no ambiente. Na primeira execução: 226 erros em 60 arquivos.

## Decisão

**CI.** `.github/workflows/ci.yml` com três jobs: backend (ruff, mypy, pytest e os sete
validadores de catálogo, glossário, fixture e CSS), frontend (`tsc -b`, oxlint, Vitest,
build) e e2e (Playwright com Chromium próprio, trace anexado na falha). As ferramentas de
verificação ficam fixadas em `requirements-dev.txt`.

**Régua de lint escrita** em `[tool.ruff.lint]`: `E4/E7/E9`, `F`, `I`, `UP`, `B`, `SIM`,
`ISC`, `BLE`, `RUF`. Cada exceção está justificada no próprio arquivo — as que valem
registro:

- `FURB157`: `Decimal("0.00")` é intencional em dinheiro; a string preserva a escala e
  deixa explícito que valor monetário não nasce de `float`.
- `UP042`: trocar `(str, Enum)` por `StrEnum` muda o que `str(x)` e `f"{x}"` produzem, e
  esses valores viajam em payload e exportação. Exige revisão caso a caso.
- `RUF001-003`: o produto é escrito em português; acento e travessão são conteúdo.
- `B008` não é desligada: `Depends`, `Query`, `File`, `Form` e a fábrica `require_role`
  entram em `extend-immutable-calls`, que é como o FastAPI usa esses defaults.

**Dívida de tipagem explícita.** Em vez de relaxar `strict` ou deixar o gate vermelho, os
60 arquivos que ainda não passam estão listados em `[[tool.mypy.overrides]]` com
`ignore_errors = true` e o número de erros de cada um. A regra: arquivo novo nasce fora da
lista, e quem mexe num arquivo listado o tira da lista. A lista só encolhe.

**Trava de não-piora para tamanho de função.** `C901` (complexidade 40) e `PLR0915`
(150 instruções) entram na régua. Quatro funções herdadas estão acima — `month_story`
(275 instruções, complexidade 68), `build_forecast`, `calculate_product_scenario` e o
plano de verba — e ficam em `per-file-ignores` com o número medido ao lado.

Elas **não** foram quebradas nesta passagem: reduzi-las é mexer em regra de negócio sem
defeito conhecido, o que pede trabalho dirigido e teste, não refatoração em massa. Nota
sobre a medição: `local_db.initialize` é a função mais longa em linhas (582), mas não é
complexa — são 40 `CREATE TABLE` sequenciais. Contar instruções e ramos, em vez de linhas,
aponta para os casos que realmente custam manutenção.

## Consequências

- O gate é real: `ruff check .` sai limpo e `mypy backend scripts` sai limpo, então
  qualquer regressão aparece como falha, não como número crescente que ninguém lê.
- A dívida de tipagem fica contável e localizada, em vez de invisível.
- Trocar a versão do ruff deixa de alterar a dívida medida.
- O custo é manter `requirements-dev.txt` alinhado com o ambiente local.

## Alternativas consideradas

- **Gate não bloqueante (`continue-on-error`).** Rejeitada: um gate que não reprova é um
  relatório, e relatório ninguém lê.
- **Relaxar `strict` para o nível que o código já cumpre.** Rejeitada: perderia a
  verificação nos 107 arquivos que já passam no strict.
- **Corrigir os 226 erros antes de ligar o gate.** Rejeitada por risco: 42 `arg-type` e 37
  `operator` apontam `Decimal | None` entrando em aritmética — mexer nisso em lote, sem
  entender cada caso, é exatamente como se transforma ausente em zero por acidente.

## Pendência aberta

O job de E2E não pôde ser exercitado na máquina de desenvolvimento: a política de Controle
de Aplicativo do Windows bloqueia o `chrome-headless-shell.exe` do Playwright. No runner
Linux o navegador é instalado pelo próprio job; o primeiro run precisa ser observado.
