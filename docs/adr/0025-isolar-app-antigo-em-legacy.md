# ADR 0025 — Isolar o aplicativo antigo em `legacy/`

- **Data:** 2026-12-13
- **Situação:** aceita
- **Contexto medido:** avaliação de qualidade de 2026-12-13

## Contexto

`backend/app/` continha dois sistemas no mesmo pacote: o app em execução (FastAPI +
SQLite + DuckDB, consumido por `src/`) e o aplicativo anterior (abas `tab_*`, módulo web
Pyodide, base de custos e Ads em pandas).

A medição mostrou o custo dessa convivência. Partindo de `backend/app/main.py`, dos testes
e dos scripts, **81 módulos eram inalcançáveis** — 18.662 linhas, 26% do backend, com 0%
de cobertura. Mais dois arquivos eram inalcançáveis por construção: os módulos hoje em
`legacy/app/api.py` e `legacy/app/core.py` ficavam sombreados pelos pacotes
`backend/app/api/` e `backend/app/core/`, porque em Python o pacote vence o módulo de
mesmo nome. Nenhum deles podia ser importado por ninguém, nunca.

Consequências práticas: a cobertura do backend media 63% quando o código que roda estava
em 74%; `mypy --strict` acusava 1326 erros quando o código vivo tem 217; o ruff contava
dívida em código que nunca executa; e qualquer varredura de `float()` em dinheiro apontava
para 504 ocorrências que não afetam nenhum número exibido ao usuário.

## Decisão

Mover para `legacy/` os 83 módulos, seus testes (hoje `legacy/tests/`), a ferramenta
`legacy/tools/build_web_data.py`, as planilhas de exemplo (`legacy/sample_data/`) e o
lançador antigo (`legacy/run.sh`, `legacy/requirements.txt`) — fora de qualquer pacote
importável, já que `[tool.setuptools.packages.find]` inclui apenas `backend*`.

`legacy/` fica excluído de ruff e mypy. O conteúdo é preservado com histórico (`git mv`),
porque ainda é a melhor fonte do que o app antigo resolvia.

## Consequências

- As medições de qualidade passam a descrever o código que roda.
- Portar regra do app antigo exige reescrever com `Decimal`, cobertura explícita,
  `analysis_run` e teste; copiar como está reintroduz `float` em dinheiro e `fillna(0)`.
- Nenhum comportamento do app muda: nada em `legacy/` era alcançável.

## Alternativas consideradas

- **Apagar.** Rejeitada: o inventário de `docs/AUDITORIA_SISTEMA_PROFISSIONAL.md` ainda
  aponta regras não portadas, e o histórico do Git não substitui a leitura do código.
- **Deixar onde estava e excluir só das ferramentas.** Rejeitada: a exclusão teria de ser
  repetida em cada ferramenta nova, e o sombreamento de `api.py`/`core.py` continuaria
  confundindo quem lê o diretório.
- **Mover só os `tab_*`.** Rejeitada: a dependência é um grafo fechado — os `tab_*`
  importam `custos`, `parsers`, `ctx`, `store`, `clock`, que não têm outro consumidor.

## Pendência aberta

`legacy/sample_data/*.xlsx` (10 arquivos) são planilhas derivadas da conta real,
versionadas no repositório desde antes desta decisão. Mover não altera o histórico do Git.
Remover de verdade exige reescrita de histórico (`git filter-repo`) e force-push, o que é
decisão do responsável pelo repositório.
