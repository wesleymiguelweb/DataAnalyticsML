# Evidências de utilização de IA — Dash Analytics

**Propósito:** documentar de forma verificável como a inteligência artificial participou da produção deste projeto, o que ela fez, o que ficou sob responsabilidade humana e como reproduzir as verificações.
**Versão:** 1.0 · **Revisão:** 25/11/2026

---

## 1. Ferramentas de IA utilizadas

| Ferramenta | Papel na produção |
|---|---|
| **OpenCode** (agente de código) | Execução das tarefas: leitura/edição de arquivos, execução de testes, lint, build, validadores e coordenação das entregas |
| **Modelo do ambiente** (via OpenCode) | Especificação, arquitetura, implementação de backend/frontend, redação de documentação e decisões de domínio registradas em ADRs |
| **Context7 MCP** | Consulta de documentação atual de bibliotecas (FastAPI, SQLAlchemy, Pydantic, React, TanStack, ECharts etc.) antes de gerar código de dependência — exigido pelas regras do projeto (`AGENTS.md`) |
| **Navegador do ambiente** | Verificação de comportamento em tempo real (ex.: evento SSE `analyses.updated` recebido por `EventSource` sem erro de console) |

## 2. Método de produção assistido por IA

O projeto foi produzido com abordagem **spec-first**, para que a IA trabalhasse sobre regras fixas e não sobre improviso:

1. **Regras permanentes do agente** em `AGENTS.md`: precedência das camadas (dados → semântica → telas → integrações), proibição de `float` em dinheiro, obrigação de testar antes de afirmar, uso de Context7 para dependências, isolamento de workspace.
2. **Especificação canônica** em `docs/SPEC.md` + sequência `docs/00`–`docs/08` (arquitetura, dependências, modelo de dados, ETL, motores, API/SSE, frontend, visualizações, exportação).
3. **Decisões registradas como ADR** quando irreversíveis: `docs/adr/0001` (orçamento e atribuição de Ads) e `docs/adr/0002` (local-first SQLite/DuckDB).
4. **Catálogos semânticos versionados** (`metrics/*.yml`) como fonte única de fórmulas, consumidos por API, telas, exports e DAX — evitando que a IA inventasse regra em cada tela.
5. **Portões de verificação automática**: testes, validadores de catálogo e build obrigatórios antes de considerar uma entrega concluída.
6. **Documentos de estado**: `docs/PROJECT_ASSESSMENT.md` (o que existe vs. o que falta) e `docs/PRODUCT_VALUE_PLAN.md` (direção de valor) — a IA e o usuário revisam o estado real antes de priorizar.

## 3. Evidências concretas de execução

### 3.1 Verificações executadas (24/11/2026)

| Comando | Resultado |
|---|---|
| `python -m pytest -q` | **203 passed**, 1 warning de depreciação do FastAPI (sem falhas) |
| `npm run build` | **OK** (2.931 módulos, bundle gerado em ~0,9 s; aviso de tamanho de chunk pré-existente) |
| `npm run lint` | 4 avisos pré-existentes, nenhum novo |
| `python scripts/validate_metric_catalog.py` | OK — 40 métricas validadas |
| `python scripts/validate_analysis_catalog.py` | OK — 4 tipos, 9 templates, 9 campos manuais |
| `python scripts/validate_dax_contract.py` | OK — contrato estático de 7 medidas obrigatórias |
| `python -m scripts.validate_reference_fixture` | OK — 7 dias reconciliados; CTR, CPC, ACOS, ROAS e ROI bruto conferidos; TACOS corretamente `None` (indisponível) |

### 3.2 Cobertura de testes gerada com auxílio da IA

40 arquivos de teste em `tests/` cobrindo: fluxo de importação, commit/rollback de lote, matemática de métricas, catálogos, contrato DAX, paridade da fixture, motor de análises, desvios, orçamento/Ads, atribuição, perfil/DRE, precificação, SKU, planejamento, autenticação local, mascaramento, administração/persistência, eventos SSE e jobs.

Exemplos de casos de borda cobertos (como exigido por `AGENTS.md`): valor zero/negativo/nulo, duplicidade e idempotência, moeda divergente (409 em vez de soma), janela/regra de atribuição incompatível, token/escopo de workspace, escopo de gasto errado, plano substituído (`superseded`), transferência de verba já gasta bloqueada e ausência de dado convertida em indisponibilidade (nunca zero).

### 3.3 Verificação de comportamento em tempo real

Conexão ao stream SSE (`EventSource('/api/v1/events/stream')`) no navegador, criação de uma análise e recebimento do evento:
`analyses.updated → {"action":"analysis.create","analysis_id":"..."}` — confirmando atualização da UI sem refresh manual e sem erros de console.

## 4. Artefatos produzidos com auxílio da IA

- **Código:** `backend/app/*` (API, serviços, motores, imports, orçamento, core) e `src/*` (React, design system, contratos, lib).
- **Testes:** `tests/*` (203 casos).
- **Catálogos e validadores:** `metrics/*.yml`, `scripts/validate_*.py`.
- **Documentação:** `docs/00`–`docs/08`, `docs/SPEC.md`, `docs/ANALYSIS_AND_ACCURACY.md`, `docs/PRODUCT_VALUE_PLAN.md`, `docs/PROJECT_ASSESSMENT.md`, ADRs 0001/0002, `README.md`, `AGENTS.md`.
- **Entregas deste ciclo:** `PRD_SPEC.md`, `TECH_SPEC.md`, `TASKS_SPEC.md`, este documento e `docs/DEMO_GUIDE.md`.

## 5. Exemplos de decisões auxiliadas pela IA (registradas nos documentos)

1. **DRE da empresa × imposto do canal:** a IA identificou o risco de dupla contagem e a regra adotada é substituição (imposto efetivo da empresa substitui o do canal), nunca soma — coberta por `tests/test_company_dre.py`.
2. **Percentuais em pontos percentuais:** convergência de UI, API e DAX para `7.2` = 7,2%, evitando multiplicação dupla na formatação.
3. **Razões sobre somatórios:** CTR = Σcliques/Σimpressões etc., em vez de média de percentuais diários — verificado pela fixture de referência.
4. **Cache por fingerprint:** chave derivada das bases mutáveis, eliminando invalidação manual frágil.
5. **Escopo de orçamento:** a IA mapeou a cadeia envelope → plano → alocação → anúncio para garantir que toda leitura valide o workspace antes de acessar a entidade.
6. **Reconciliação gasto interno × gasto nativo:** valores comparados, nunca somados; resíduo não alocado permanece visível.

## 6. O que NÃO foi feito pela IA

- Decisões de produto e priorização (do usuário): foco em frete/devoluções/Ads/margem, descarte de OTIF/OTD, direção de praticidade da consulta.
- Publicação em GitHub e criação de contas/credenciais — adiada por decisão do usuário.
- Qualquer afirmação de teste não executado: cada resultado acima corresponde a comando rodado neste ambiente.

## 7. Como reproduzir as verificações

```powershell
# na raiz do projeto (Python ≥ 3.11, Node ≥ 20)
python -m pytest -q
npm install ; npm run build ; npm run lint
python scripts/validate_metric_catalog.py
python scripts/validate_analysis_catalog.py
python scripts/validate_dax_contract.py
python -m scripts.validate_reference_fixture
```

Execução da aplicação (2 terminais):

```powershell
python -m uvicorn backend.app.main:app --reload --port 8000
npm run dev   # http://localhost:5173 · API: http://localhost:8000/docs
```

## 8. Integridade e limites

- Nenhum dado do usuário é enviado a serviços externos pela aplicação no modo sem vínculo; a IA (agente) opera apenas sobre os arquivos deste repositório.
- Os números de teste/build/validadores refletem o estado do repositório na data deste documento; qualquer alteração posterior exige novo ciclo de verificação (§7).
- A IA assisiste na produção, mas as regras financeiras permanecem declaradas em catálogos versionados e validadas por testes — não em "memória" do modelo.
