# 01 — Dependências, versões e padrão de importações

**Status:** documentação de referência para implementação; a stack **proposta** aqui pode divergir da stack **instalada**. Para o que está efetivamente instalado, consulte `package.json`, `pyproject.toml` e `TECH_SPEC.md`. Módulos e dependências sem marcação de entrega são alvo, não implementação atual.  
**Data da validação das versões:** 2026-11-24 (PyPI e npm registry consultados diretamente).  
**Pré-requisito:** `00-MASTER-ARCHITECTURE-AND-INFRA.md`.

> Versões abaixo são as atuais nos registros na data indicada. Antes de gerar código de dependência, confirmar com Context7 (`resolve-library-id` → `query-docs`) a API pública do tópico específico e atualizar o lockfile. Não usar `*` nem intervalos largos em produção.

---

## 1. Matriz de versões validadas

### 1.1 Python (runtime e desenvolvimento)

| Pacote | Versão alvo | Papel |
|---|---|---|
| fastapi | `0.165.0` | API REST e contratos OpenAPI |
| uvicorn | `0.54.0` | servidor ASGI local |
| pydantic | `2.14.4` | validação de contratos |
| pydantic-settings | `2.16.3` | configuração tipada via `.env` |
| httpx | `0.28.1` | cliente HTTP para API do Mercado Livre |
| python-multipart | `0.0.34` | upload de arquivos |
| cryptography | `50.0.2` | Fernet para tokens em repouso |
| aiosqlite | `0.22.1` | persistência local assíncrona |
| polars | `2.1.0` | transformação tabular/DataFrame |
| fastexcel | `0.21.0` | leitura rápida de `.xlsx` |
| openpyxl | `3.1.5` | compatibilidade/inspeção de planilhas |
| duckdb | `2.0.1` | SQL analítico embutido sobre Parquet |
| pyarrow | `26.0.1` | Parquet/Arrow com decimal preservado |
| pandera | `0.36.0` | contratos de DataFrame (`pandera[polars]`) |
| numpy | `2.5.5` | álgebra para diagnóstico |
| scipy | `1.18.1` | otimização e estatística |
| scikit-learn | `1.9.1` | anomalias (Isolation Forest) |
| statsforecast | `2.1.1` | previsão de séries temporais |
| xlsxwriter | `3.3.4` | exportação `.xlsx` multi-abas |
| jinja2 | `3.1.6` | relatório HTML autocontido |
| loguru | `0.8.0` | logs estruturados locais |
| diskcache | proposto (não instalado) | alternativa de cache; o perfil local usa `query_cache` em SQLite |
| sqlalchemy | `2.1.9` | camada de persistência (perfil hosteado) |
| alembic | `1.20.1` | migrations (perfil hosteado) |
| psycopg | `3.3.9` | driver PostgreSQL (perfil hosteado) |
| redis | `8.2.0` | fila (perfil hosteado) |
| celery | `5.7.0` | workers (perfil hosteado) |
| PyYAML | `6.0.4` | catálogos semânticos YAML |
| pytest | `9.2.0` | testes unitários/de integração |
| hypothesis | `6.170.17` | invariantes matemáticas |
| ruff | `0.17.6` | lint Python |
| mypy | `2.4.1` | typecheck Python |
| opentelemetry-api/sdk | `1.45.2` | observabilidade opcional e local |
| mcp | validar no registro | servidor MCP read-only (`mcp[cli]`) |
| dlt | `1.32.0` | opcional: ingestão incremental com estado e detecção de mudança de schema |
| sse-starlette | `3.7.1` | opcional: SSE com retomada por `Last-Event-ID` |
| sqlmodel | `0.0.50` | opcional: ORM local sobre SQLite/aiosqlite |

### 1.2 Node / TypeScript

| Pacote | Versão alvo | Papel |
|---|---|---|
| react / react-dom | `19.3.1` | UI |
| typescript | `7.0.2` | tipagem estrita |
| vite | `8.3.8` | dev server e build |
| @vitejs/plugin-react | `6.3.0` | plugin React |
| @tanstack/react-query | `5.108.4` | cache/invalidação de consultas |
| @tanstack/react-table | `9.3.1` | grid server-side |
| @tanstack/react-virtual | `3.14.28` | virtualização de milhares de linhas |
| clsx / tailwind-merge | `2.1.1` / `3.7.1` | opcionais se Tailwind for adotado no design system |
| echarts | `6.1.0` | visualizações |
| echarts-for-react | `3.1.0` | integração React |
| zod | `4.6.7` | validação de contratos no cliente |
| zustand | `5.1.0` | estado global de filtros |
| axios | `1.21.1` | cliente HTTP do frontend |
| tailwindcss | `4.3.5` | utilitários de estilo (opcional ao design system) |
| lucide-react | `1.79.0` | ícones |
| concurrently | `10.0.7` | subir Vite + FastAPI juntos |
| cross-env | `10.1.0` | variáveis de ambiente por script |
| oxlint | `1.95.0` | lint TS/JS |
| eslint | `10.15.0` | regras adicionais quando necessário |
| prettier | `3.10.1` | formatação |

**Linha de base JavaScript registrada no lockfile:** use `package-lock.json` como fonte das versões efetivamente instaladas; diferenças entre a matriz acima e esse lockfile precisam ser corrigidas aqui antes de implementar uma API nova. **Python ainda não tem lockfile versionado** e `pyproject.toml` declara dependências sem limites compatíveis com a matriz; portanto, a matriz Python é uma proposta, não uma base reprodutível aprovada. Gere e valide um lockfile Python antes de chamar uma versão de runtime de suportada.

### 1.3 Por que estas versões, e não as do plano externo

O plano recebido fixava FastAPI 0.115, React 18, Vite 5, DuckDB 1.1, Polars 1.12, NumPy 1.26 e TanStack Table 8. Essas versões estão desatualizadas em 24/11/2026 e foram substituídas pelas versões reais dos registros. `dlt`, `sse-starlette` e `sqlmodel` entram apenas como extras opcionais — o núcleo continua enxuto, sem servidor de fila, sem nuvem e sem agente de IA.

**Nunca** adotar `float` para dinheiro nem formato percentual do Excel/JS que multiplique por 100: o catálogo semântico manda em pontos percentuais.

---

## 2. `pyproject.toml` completo (perfil local como padrão)

```toml
[project]
name = "mercado-livre-analytics"
version = "0.1.0"
description = "Plataforma local de analytics financeiro para vendedores do Mercado Livre"
requires-python = ">=3.11"
dependencies = [
  "fastapi==0.165.0",
  "uvicorn[standard]==0.54.0",
  "pydantic==2.14.4",
  "pydantic-settings==2.16.3",
  "httpx==0.28.1",
  "python-multipart==0.0.34",
  "cryptography==50.0.2",
  "aiosqlite==0.22.1",
  "polars==2.1.0",
  "fastexcel==0.21.0",
  "openpyxl==3.1.5",
  "duckdb==2.0.1",
  "pyarrow==26.0.1",
  "pandera[polars]==0.36.0",
  "numpy==2.5.5",
  "scipy==1.18.1",
  "scikit-learn==1.9.1",
  "statsforecast==2.1.1",
  "xlsxwriter==3.3.4",
  "jinja2==3.1.6",
  "loguru==0.8.0",
  # "diskcache==5.6.3",  # proposto; o perfil local usa query_cache em SQLite
  "PyYAML==6.0.4",
]

[project.optional-dependencies]
hosted = [
  "sqlalchemy==2.1.9",
  "alembic==1.20.1",
  "psycopg[binary]==3.3.9",
  "redis==8.2.0",
  "celery==5.7.0",
]
observability = [
  "opentelemetry-api==1.45.2",
  "opentelemetry-sdk==1.45.2",
]
incremental = ["dlt[duckdb]==1.32.0"]
sse = ["sse-starlette==3.7.1"]
local_orm = ["sqlmodel==0.0.50"]
mcp = ["mcp[cli]"]
dev = [
  "pytest==9.2.0",
  "pytest-cov",
  "pytest-asyncio",
  "hypothesis==6.170.17",
  "ruff==0.17.6",
  "mypy==2.4.1",
]

[tool.pytest.ini_options]
testpaths = ["backend/tests", "tests"]
addopts = "-ra"

[tool.ruff]
line-length = 100
target-version = "py311"

[tool.mypy]
python_version = "3.11"
strict = true
warn_unused_configs = true

[build-system]
requires = ["setuptools>=68"]
build-backend = "setuptools.build_meta"

[tool.setuptools.packages.find]
where = ["."]
include = ["backend*"]
```

**Lockfile:** gerar e versionar `uv.lock` (ou `requirements-lock.txt` equivalente). Reprodutibilidade é requisito; nunca instalar dependência sem lock em ambiente profissional.

---

## 3. `package.json` completo

```json
{
  "name": "dash_analytics",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "concurrently -k -n web,api -c cyan,magenta \"npm:dev:web\" \"npm:dev:api\"",
    "dev:web": "vite",
    "dev:api": "python -m uvicorn backend.app.main:app --reload --port 8000",
    "build": "tsc -b && vite build",
    "lint": "oxlint",
    "typecheck": "tsc -b --pretty false",
    "test": "python -m pytest -q"
  },
  "dependencies": {
    "@tanstack/react-query": "5.108.4",
    "@tanstack/react-table": "9.3.1",
    "@tanstack/react-virtual": "3.14.28",
    "axios": "1.21.1",
    "echarts": "6.1.0",
    "echarts-for-react": "3.1.0",
    "lucide-react": "1.79.0",
    "react": "19.3.1",
    "react-dom": "19.3.1",
    "zod": "4.6.7",
    "zustand": "5.1.0"
  },
  "devDependencies": {
    "@types/node": "24.19.2",
    "@types/react": "19.3.0",
    "@types/react-dom": "19.3.0",
    "@vitejs/plugin-react": "6.3.0",
    "concurrently": "10.0.7",
    "cross-env": "10.1.0",
    "eslint": "10.15.0",
    "oxlint": "1.95.0",
    "prettier": "3.10.1",
    "tailwindcss": "4.3.5",
    "typescript": "7.0.2",
    "vite": "8.3.8"
  }
}
```

`package-lock.json` é versionado. `npm ci` é o comando de instalação reproducível.

---

## 4. Padrão de importações

### 4.1 Backend

- Absolutas a partir da raiz: `from backend.app.domain.analysis import OperationalAnalysis`.
- Nunca `import *`. Nunca dependência de módulo de nível superior em domínio puro.
- Sentido permitido: `api → services → analytics/repositories/schemas → domain`; `integrations/*` e `imports/*` normalizam para o domínio.
- `core` não importa `api`, `analytics` nem `integrations`.
- `backend/app/analytics/semantic_layer.py` é o único módulo que compila fórmulas do `metrics/metric_catalog.yml`. Nenhuma rota, gráfico, exportador ou worker repete uma fórmula de margem.
- Nenhum módulo de `domain` importa Polars, DuckDB, FastAPI ou httpx.
- `Decimal` em toute função monetária; conversão para string decimal somente na borda HTTP.

```python
from decimal import Decimal
from backend.app.domain.money import Money, PercentPoints
from backend.app.analytics.statistics.unit_economics import calculate_unit_contribution
```

### 4.2 Frontend

- Alias `@/*` para `src/*` configurado em `tsconfig.app.json` e `vite.config.ts`.
- Contratos de API em `frontend/contracts/analytics.ts` e validação em `analytics.schema.ts`; todo payload crítico passa por Zod antes de virar dado de gráfico.
- Componentes não importam `integrations`, não chamam `fetch` direto e não calculam métrica financeira.
- `src/lib/format.ts` é o único formatador de dinheiro/percentual da nova UI.

```ts
import { api } from '@/lib/api'
import { skuPortfolioSchema } from '@/features/skus/schema'
import { Money } from '@/design-system/primitives'
```

### 4.3 Regras proibidas

- `float` para dinheiro em Python ou TypeScript.
- `Number(value)` para converter dinheiro vindo da API.
- `as any` para driblar contrato; usar `unknown` + validação.
- `null` convertido em zero por conveniência.
- SQL arbitrário recebido de UI, MCP ou LLM.

---

## 5. Configuração de ambiente por frente

| Frente | Insuto | Resultado |
|---|---|---|
| `resolve-library-id` | nome + o que consultar | ID `/org/project` |
| `query-docs` | ID + **um conceito** | exemplos e API atual |
| PyPI/npm | versão publicada | travamento no lockfile |
| Documentação oficial ML | endpoint/campo/permissão | verdade sobre a plataforma |

Sequência obrigatória antes de escrever código de dependência:

1. Confirmar versão no lockfile.
2. Consultar Context7 sobre o conceito exato (ex.: `polars` + `unpivot`, não "polars tudo").
3. Conferir assinatura pública no código do projeto.
4. Escrever teste que usa a API real da biblioteca.
5. Rodar `ruff`, `mypy`, `pytest`, `npm run build`.

---

## 6. Verificação de consistência de dependências

```powershell
python -m pip check
npm ci
npm run typecheck
npm run lint
python -m pytest -q
python scripts/validate_metric_catalog.py
python scripts/validate_analysis_catalog.py
```

Se qualquer comando falhar, corrigir antes de avançar para `02-DATA-MODEL-AND-READINESS-GATES.md`. Não acumular dívida de dependência entre documentos.
