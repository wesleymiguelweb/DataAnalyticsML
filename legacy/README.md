# Aplicativo antigo — somente consulta

Este diretório guarda o aplicativo anterior (abas `tab_*`, módulo web Pyodide, base de
custos e Ads em pandas) que **não faz parte do app em execução**. Nada aqui é importado
por `backend/app/main.py`, pelos testes (`tests/`) ou pelos scripts (`scripts/`).

## Por que está fora de `backend/`

Enquanto esses 83 módulos moravam em `backend/app/`, eles entravam em toda medição e
atrapalhavam a leitura da qualidade do código que roda:

| Medida | Antes | Depois |
|---|---|---|
| Cobertura do backend | 63% | 74% (mesmos testes) |
| Erros de `mypy --strict` | 1326 | 217 |
| Linhas sem nenhuma cobertura | 18.662 | — |

Dois arquivos eram **impossíveis de importar**: `app/api.py` e `app/core.py` ficavam
sombreados pelos pacotes `backend/app/api/` e `backend/app/core/` (em Python o pacote
vence o módulo de mesmo nome). Estão aqui como `legacy/app/api.py` e `legacy/app/core.py`.

## Como usar

Serve como fonte de lógica a portar — a leitura do que o app antigo já resolvia continua
valendo. O que **não** vale é copiar código daqui como está:

- dinheiro em `float` (504 chamadas de `float()`) — no app atual é `Decimal`;
- `fillna(0)` e afins, que transformam dado ausente em zero — no app atual, ausente é
  `unavailable`/`partial`, nunca zero;
- pandas como motor de transformação, fora da stack declarada do projeto.

Portar significa reescrever a regra com `Decimal`, cobertura explícita, `analysis_run` e
teste. Ver `docs/AUDITORIA_SISTEMA_PROFISSIONAL.md` para o inventário do que o app antigo
cobria e `docs/adr/0025-isolar-app-antigo-em-legacy.md` para a decisão.

`sample_data/` são as planilhas de exemplo que o app antigo lia.
