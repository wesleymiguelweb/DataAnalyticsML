# Camada de Inteligência — copiloto analítico com evidências

> **Estado:** v0 implementada e testada. Determinística, read-only e offline. Não conecta o Mercado Livre, não usa LLM externo e não altera dados financeiros.

## 1. Por que existe

A plataforma já calcula cockpit, DRE, rentabilidade de Ads, previsão e cobertura. Falta uma camada que transforme esses resultados em **respostas explicáveis** para o vendedor, sem criar um segundo motor de cálculo e sem permitir que uma IA invente números.

A arquitetura foi inspirada em agentes pessoais modernos (memória persistente, raciocínio ReAct, ferramentas/MCPs, Skills e subagentes), mas adaptada às regras do projeto:

- todo número vem de uma ferramenta determinística e vira **evidência**;
- toda ferramenta é read-only e allowlisted;
- ausência de dado é `unavailable`, nunca zero;
- memória é append-only e isolada por workspace/perfil;
- nenhuma resposta executa escrita no Mercado Livre, SQL livre ou shell.

## 2. Mapa conceitual

| Conceito da arquitetura de agentes | Implementação neste projeto |
|---|---|
| Memória em Markdown/JSON | `backend/app/intelligence/memory.py`: `events.jsonl` + uma nota `runs/<run_id>.md` por execução |
| Raciocínio ReAct | `backend/app/intelligence/react.py`: plano → ferramenta → observação → resposta; traço visível |
| Ferramentas | `backend/app/intelligence/tools.py`: cockpit, rentabilidade de Ads, previsão, catálogo e busca lexical |
| Skills | `backend/app/intelligence/skills/*.md`: playbooks por papel, carregados sob demanda |
| Subagentes | `backend/app/intelligence/agents.py`: `analista`, `diagnostico_ads`, `qualidade_dados`, `previsao` |
| Modelo/LLM | Ausente na v0; o raciocinador determinístico é o padrão. Um adaptador futuro continua obrigado a chamar ferramentas e citar evidências |
| Execução isolada | Mesmo `LocalStore`/workspace da aplicação; nenhuma credencial nova |

## 3. Fluxo de uma pergunta

```text
POST /api/v1/intelligence/ask
        │
        ├─ autentica principal e autoriza workspace
        ├─ carrega skill do papel (Markdown)
        ├─ planeja ferramentas allowlisted
        │     ├─ data_coverage
        │     ├─ cockpit_summary
        │     ├─ ads_profitability
        │     ├─ forecast
        │     ├─ metric_definition
        │     └─ knowledge_search
        ├─ executa cada ferramenta (read-only)
        ├─ registra TraceStep + Evidence (com status e origem)
        ├─ compõe resposta apenas com valores observados
        ├─ persiste execução em analysis_runs
        └─ grava memória local (opcional)
```

## 4. Ferramentas e limites

| Ferramenta | Fonte | Limite |
|---|---|---|
| `metric_definition` | `metrics/metric_catalog.yml` | não calcula; só explica fórmula, unidade, grão e nulos |
| `knowledge_search` | catálogos de métricas, análises e entrada manual + contratos (`docs/contracts/*.md`) + execuções salvas do mesmo workspace/perfil | RAG documental BM25: recupera trecho citável; sem embeddings, sem modelo generativo e sem linhas do vendedor |
| `data_coverage` | `silver_facts` + `ads_metrics_daily` | até 50.000 linhas por dataset; truncamento explícito |
| `cockpit_summary` | `build_cockpit` | agrega fatos publicados; TACOS exige receita total aprovada |
| `ads_profitability` | `build_ad_profitability` | grão de anúncio; sem custos, contribuição fica indeterminada |
| `forecast` | `build_forecast` | métricas e horizonte allowlisted; validação temporal; pode retornar `insufficient_history` |

Nenhuma ferramenta aceita SQL, Python, shell, URL, caminho de arquivo, tabela arbitrária ou escrita. Argumentos desconhecidos são recusados.

### RAG documental local sobre o corpus aprovado

A recuperação (`backend/app/analytics/knowledge_service.py`) é a camada **R** de um RAG sem modelo generativo:

- **Corpus:** documentos dos três catálogos semânticos (uma entrada por métrica/template/campo) + contratos de dataset/tela fatiados por seção e parágrafo (`contract:<arquivo>:<seção>:<n>`, com citação `docs/contracts/<arquivo>.md#<seção>`). Match de um termo genérico sozinho não basta: exige dois termos da pergunta ou um termo de identificação do documento — acima disso, o resultado é `insufficient_context`, nunca uma resposta plausível sem fonte.
- **Análises durante períodos:** execuções já salvas (`analysis_runs`) entram como documentos extras **somente do mesmo workspace/perfil** (`saved_run_documents`), para recuperar conclusões anteriores com a mesma pergunta. Execução sem escopo declarado nunca entra (fail closed); o endpoint público `/api/v1/analytics/knowledge/query` não recebe execuções, só o corpus global aprovado.
- **Geração:** continua determinística — a resposta cita apenas observações das ferramentas. Um adaptador local de embeddings/geração (ex.: PrivateGPT instalado na máquina) pode ocupar o ponto de recuperação atrás da mesma interface no futuro; enquanto não estiver configurado, avaliado e testado, fica desligado. Em nenhuma fase dado do vendedor sai da máquina por esta camada.

## 5. Papéis e Skills

| Papel | Skill | Ferramentas |
|---|---|---|
| `analista` | `cockpit_review` | todas as seis |
| `diagnostico_ads` | `ads_diagnosis` | cobertura, cockpit, rentabilidade, definição, conhecimento |
| `qualidade_dados` | `data_quality` | cobertura, definição, conhecimento |
| `previsao` | `forecast_review` | cobertura, previsão, definição, conhecimento |

O papel limita as ferramentas antes da execução. Uma pergunta de previsão feita ao papel `qualidade_dados` não executa `forecast`.

## 6. Contrato de resposta

`AgentAnswer` contém:

- `status`: `ok`, `partial` ou `unavailable`;
- `answer`: texto com os valores observados;
- `evidence[]`: id, ferramenta, status, resumo, origem e dados;
- `trace[]`: racional curto, ferramenta, argumentos e observação;
- `coverage`, `data_as_of`, `calculated_at` e `metric_catalog_version`;
- `warnings[]` e `memory_ref`.

Regras de composição:

- valor ausente vira `indisponível`, nunca `0`;
- não se calcula ACOS/TACOS/ROAS na resposta; copia-se o valor da ferramenta;
- contribuição sem custos é `indeterminada`, não prejuízo;
- previsão sempre declara incerteza e baseline;
- resposta de definição não consulta valores do vendedor.

## 7. Memória

Layout local (fora do banco financeiro):

```text
data/sqlite/intelligence/
└── <workspace_id>/
    └── <profile_id>/
        ├── events.jsonl          # append-only, uma linha por execução
        └── runs/
            └── <run_id>.md       # nota legível, com evidências
```

A memória guarda pergunta, resposta, status, cobertura e referências de evidência. Não guarda tokens, payloads brutos de pedidos, dados de compradores nem anexos. `workspace_id` e `profile_id` são validados contra path traversal. `INTELLIGENCE_MEMORY_DIR` permite trocar o diretório.

## 8. API

```http
POST /api/v1/intelligence/ask
Content-Type: application/json

{
  "question": "Por que o ACOS piorou?",
  "workspace_id": "ws_principal",
  "profile_id": "loja_oficial",
  "role": "diagnostico_ads",
  "persist_memory": true
}
```

```http
GET /api/v1/intelligence/runs/{run_id}
GET /api/v1/intelligence/skills
GET /api/v1/intelligence/memory?workspace_id=ws_principal&profile_id=loja_oficial&q=acos
```

A rota reutiliza `get_principal` e `authorize_workspace`; não cria autenticação paralela.

## 9. Testes

`tests/test_intelligence_layer.py` cobre:

- definição vem do catálogo e não calcula;
- cockpit usa fatos processados e mantém dinheiro como string decimal;
- base vazia retorna `unavailable` e não zero;
- anúncio sem custos é `indeterminate`, não prejuízo;
- papel `qualidade_dados` não executa previsão;
- previsão com histórico retorna modelo/incerteza e sem histórico retorna `insufficient_history`;
- memória é append-only e isolada por workspace;
- path traversal é recusado;
- argumento SQL é recusado.

## 10. Limites e próximos passos

Ainda não implementado:

- adaptador de LLM com tool calling (o raciocinador determinístico é o padrão);
- exposição como servidor MCP do produto (o contrato está em `docs/MCP.md`);
- painel React para conversar com o copiloto;
- avaliação automatizada de respostas (groundedness, citation accuracy);
- memória de longo prazo com sumarização e expiração;
- consumo de `analysis_runs` anteriores como contexto;
- execução assíncrona para perguntas longas.

Qualquer evolução deve preservar: read-only, evidência obrigatória, isolamento por workspace, `Decimal`, `null ≠ 0`, nenhuma escrita no Mercado Livre e nenhum SQL livre.

## 11. Dados reais de Product Ads (novembro/2026)

Além das fixtures, o repositório foi validado com um export real do Seller
Center (`ads_por_anuncio.xlsx`, 4.611 linhas, período 01–30/11/2026). O arquivo
fica em `samples/real/` e não é versionado. O importador dedicado preserva o
grão de período e não transforma o total mensal em série diária.

### Como reproduzir

```powershell
# 1. Importa o XLSX para um banco dedicado (não sobrescreve data/sqlite/app.db)
python scripts/import_real_ads_report.py `
  --xlsx samples/real/ads_por_anuncio_2026-11.xlsx `
  --db data/sqlite/real_nov_2026.db `
  --profile perfil_dataml_real `
  --data-source src_ml_ads_por_anuncio_2026_11 `
  --manifest data/sqlite/real_nov_2026_import.json `
  --reset

# 2. Gera cockpit, rentabilidade e previsão com os motores existentes
python scripts/analyze_real_workspace.py `
  --db data/sqlite/real_nov_2026.db `
  --profile perfil_dataml_real `
  --date-from 2026-11-01 --date-to 2026-11-30 `
  --granularity month `
  --json-out data/sqlite/real_nov_2026_analysis.json
```

O `--reset` é recusado no banco padrão do app; ele existe apenas para o banco
dedicado da amostra. O importador lê o arquivo em modo somente leitura, não faz
chamadas ao Mercado Livre e valida `receita direta + indireta = receita total`
e `vendas diretas + indiretas = vendas por publicidade` em cada linha.

### Resultado observado

| Item | Valor |
|---|---|
| Linhas lidas | 4.611 |
| Linhas com atividade persistidas | 2.148 |
| Linhas zeradas (não persistidas) | 2.463 |
| Códigos de anúncio únicos | 3.646 |
| Códigos em mais de uma campanha | 907 |
| Pares campanha + anúncio únicos | 2.148 |
| Impressões | 10.437.647 |
| Cliques | 20.618 |
| Investimento | R$ 7.210,43 |
| Receita atribuída | R$ 113.898,63 |
| Vendas por publicidade | 827 (664 diretas, 163 indiretas) |
| ACOS | 6,33% |
| ROAS | 15,80x |
| CTR | 0,20% (0,1975% sem arredondar) |
| CPC | R$ 0,35 |

O cockpit mensal reconcilia com os totais da fonte. Na granularidade semanal, os
2.148 fatos de período são excluídos com aviso — nunca rateados. A rota
`GET /api/v1/analytics/cockpit`, sem `granularity`, escolhe `month` quando só
existem totais de período e passa a declarar `ads_source="ads_period"`.

### O que permanece indisponível

- **TACOS:** o relatório não declara a receita total do perfil no mesmo
  período/moeda; a receita atribuída do Ads não é faturamento total.
- **Margem por anúncio:** os 2.148 anúncios ficam `indeterminate`; não há
  pedidos por linha com `listing_id`, CMV, tarifa, frete e imposto. O status
  agregado é `partial_actual`, não resultado completo.
- **Previsão diária:** `ads_spend`, `units_sold` e `net_revenue` retornam
  `insufficient_history`. O total mensal não sustenta uma série diária.
- **Janela/regra de atribuição:** o arquivo não as declara; permanecem `None`.
- **Moeda:** o arquivo não declara moeda; o importador exige a moeda do perfil
  e registra a decisão no manifesto (BRL neste caso).
- **Série diária de vendas:** `desempenho_produtos_diario.xlsx` existe, mas não
  tem `listing_id` e declara ARS em conflito com os demais relatórios BRL; não
  foi importada.

Os testes `tests/test_ml_ads_report.py` cobrem layout do XLSX, reconciliação,
idempotência, colisão de anúncio entre campanhas, cockpit mensal/semanal,
cobertura, previsão e a rota da API.
