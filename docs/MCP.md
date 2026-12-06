# MCP.md — Contrato do servidor MCP para vendedores

> **Estado: contrato-alvo, não implementado.** Nenhuma tool, resource ou prompt está disponível no MVP local. Este documento define o contrato futuro sobre os serviços semânticos.

**Objetivo:** permitir que o vendedor consulte dados de todas as contas e perfis que ele está autorizado a acessar, por meio de clients compatíveis com Model Context Protocol (MCP), incluindo OpenCode.

## 1. Princípios

- MCP é uma camada de acesso para IA, não um segundo motor de negócio. Todas as métricas vêm dos serviços/catálogo semântico da aplicação.
- O servidor respeita a mesma autenticação, RBAC, isolamento por workspace, origem e conta usada pela aplicação web.
- “Todas as contas” significa todas as contas Mercado Livre/ERP/perfis importados que o principal autenticado está autorizado a consultar naquele workspace.
- O servidor não acessa PostgreSQL diretamente com credenciais abrangentes e não aceita SQL arbitrário.
- MVP read-only. Nenhuma ferramenta poderá alterar preço, estoque, anúncio, campanha, orçamento da plataforma, pedido ou conta externa.
- Dados importados sem OAuth também podem ser consultados; a resposta deve declarar se a fonte é `file_import`, `erp` ou `marketplace_api`.
- Cada resposta indica filtros, período, moeda, grão, `data_as_of`, `calculated_at`, cobertura, proveniência resumida e avisos de qualidade.

## 2. Transporte e implantação

- **Local/OpenCode:** servidor `stdio`, iniciado pelo client com comando configurado localmente. Usar token de sessão curta/perfil local protegido; não gravar segredo em `opencode.jsonc` versionado.
- **Hospedado:** transporte remoto suportado pelo SDK MCP atual, preferencialmente Streamable HTTP, com TLS e autenticação. Revalidar versão e requisitos do protocolo no momento da implementação.
- Ambos os transportes chamam os mesmos casos de uso e política de autorização.
- Não misturar a porta MCP com endpoints internos administrativos. Rate limit, timeout e limites de tamanho próprios.

## 3. Autenticação, escopos e contexto

Escopos lógicos iniciais:

- `analytics:read`: ler dashboards e métricas.
- `profitability:read`: consultar rentabilidade detalhada.
- `catalog:read`: ler catálogo, SKUs e anúncios.
- `advertising:read`: ler campanhas, grupos e anúncios.
- `budgets:read`: ler envelopes, planos e alocações internos.
- `inventory:read`: ler estoque e cobertura.
- `benchmarks:read`: consultar benchmarks elegíveis.
- `exports:create`: solicitar exportação de relatórios.

O servidor resolve principal, workspaces, perfis e contas a partir da identidade autenticada. `workspace_id`, `account_id`, `profile_id` ou `seller_id` enviados como argumento são filtros solicitados, nunca concessão de autorização. O servidor deve rejeitar ou filtrar qualquer valor fora do conjunto permitido.

Para consulta consolidada de várias contas:

1. Validar que todas pertencem ao escopo do principal.
2. Manter site, moeda e origem em cada resultado.
3. Impedir soma entre moedas incompatíveis sem taxa de câmbio e política explícitas.
4. Devolver uma visão consolidada somente quando as medidas e granularidades forem comparáveis; caso contrário, separar subtotais por moeda/site/origem.

## 4. Ferramentas MCP read-only do MVP

As ferramentas devem ser documentadas com JSON Schema estrito (`additionalProperties: false` sempre que possível), validação de datas, limites de paginação e output estruturado.

| Tool | Objetivo | Parâmetros principais |
|---|---|---|
| `list_accessible_workspaces` | Listar workspaces autorizados | filtros de status opcionais |
| `list_accessible_accounts` | Listar contas Mercado Livre, perfis importados e conectores ERP autorizados | `workspace_id` opcional |
| `get_data_freshness` | Ver última importação/sincronização por origem e dataset | `workspace_id`, `profile_id`, `account_ids` |
| `explain_metric` | Explicar fórmula, grão, agregação e origem de um KPI | `metric_id` |
| `get_metric_catalog` | Listar métricas publicadas e suas versões | categoria, domínio, versão |
| `get_metric_lineage` | Explicar fontes, transformações, grão, filtros e cobertura da métrica | `metric_id`, período, perfil |
| `query_analytics` | Executar consulta semântica controlada por catálogo, sem SQL arbitrário | métricas, dimensões, filtros, período, paginação |
| `list_analysis_types` | Listar tipos, templates, requisitos e métodos suportados | tipo, domínio, período |
| `run_analysis` | Executar template descritivo/exploratório/diagnóstico/preditivo validado; previsões podem retornar job | tipo, template, métricas, dimensões, filtros, período |
| `get_analysis_run` | Consultar resultado, metodologia, qualidade, cobertura e lineage de uma execução | `analysis_run_id` |
| `get_manual_data_gaps` | Consultar lacunas manuais por entidade/campo e impacto nas métricas | perfil, entidade, período |
| `get_manual_data_catalog` | Consultar campos permitidos, unidades e regras de complementação | domínio, entidade |
| `get_profitability_summary` | Consolidar rentabilidade por conta/perfil/período | período, contas, moeda, filtros |
| `get_sku_profitability` | Consultar margem e componentes por SKU | SKU, produto, conta, período, página |
| `diagnose_unprofitable_ads` | Identificar anúncio/grupo/campanha com contribuição negativa ou ACOS acima do equilíbrio | período, contas, categoria, limiar |
| `get_campaign_performance` | Consultar campanhas, métricas e atribuição | campanha(s), período, contas |
| `get_ad_group_performance` | Consultar grupos e anúncios associados quando disponíveis | grupo/campanha, período |
| `get_ad_performance` | Consultar métrica do anúncio no grão nativo disponível | listing/ad IDs, período |
| `get_budget_status` | Consultar envelope, planos, alocações, gasto, saldo e pacing | período, campanhas, contas |
| `simulate_budget_reallocation` | Simular distribuição interna sem persistir nem alterar plataforma | valores/alocações pretendidos, período |
| `get_stock_coverage` | Consultar estoque, giro, cobertura e risco de ruptura | SKU/produto, conta, janela |
| `get_pricing_recommendations` | Consultar simulações/preços mínimos já calculados | SKU/produto, margem alvo |
| `compare_category_benchmark` | Comparar referência válida e declarar indisponibilidade quando não houver | categoria, métricas, período, site |
| `list_alerts` | Consultar alertas e seus fundamentos | severidade, status, entidade, período |
| `create_analytics_export` | Solicitar exportação de uma análise autorizada | tipo, filtros, formato, métricas |

Não aceitar prompts SQL, nomes arbitrários de tabelas, comandos shell, caminho de arquivo, URL externa ou código Python como argumento de ferramentas analíticas. `run_analysis` aceita somente tipos/templates/métricas/dimensões/filtros allowlisted. O MCP de consulta permanece read-only; não cria/aprova complementos manuais.

## 5. Resources e prompts

Resources read-only possíveis:

- `meli://workspace/{id}/metric-catalog` — catálogo de métricas acessível.
- `meli://workspace/{id}/data-coverage` — datasets, origem, atualização e lacunas.
- `meli://workspace/{id}/account-summary` — contas/perfis visíveis, sem tokens.
- `meli://workspace/{id}/business-glossary` — significado dos campos canônicos.
- `meli://workspace/{id}/analysis-catalog` — tipos de análise, templates, métodos e limites de interpretação.
- `meli://workspace/{id}/manual-data-gaps` — pendências e campos que podem ser completados, sem expor dados fora do escopo.

Prompts de referência:

- `analyze_profitability` — analisar contribuição e cobertura por SKU.
- `diagnose_ads` — diagnosticar campanhas/anúncios com baixo retorno de contribuição.
- `review_inventory` — identificar risco de ruptura/excesso.
- `review_pricing` — comparar preço atual, piso e simulações.
- `compare_benchmarks` — comparar apenas métricas e coortes compatíveis.
- `explore_performance_patterns` — procurar relações e segmentos, sem declarar causalidade.
- `explain_performance_change` — decompor variações contra baseline compatível e separar fatores contribuintes de causas comprovadas.
- `review_forecast` — explicar previsão, baseline, backtest, horizonte e incerteza.

Resources e prompts não podem contornar permissões das tools.

## 6. Resposta padronizada

Toda ferramenta analítica deverá retornar conteúdo estruturado equivalente a:

O envelope deve seguir o contrato compartilhado por dashboard/API/exportação: `query_fingerprint`, `metric_catalog_version`, `grain`, `currency`, `timezone`, `data_as_of`, `calculated_at`, `coverage`, `quality`, `lineage`, `filters_applied` e `warnings`. Valores monetários não podem perder precisão na serialização.

```json
{
  "status": "ok | partial | unavailable",
  "workspace_scope": "authorized_scope",
  "filters_applied": {},
  "period": {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"},
  "currency": "BRL",
  "grain": "sku_day",
  "data_as_of": "ISO-8601",
  "calculated_at": "ISO-8601",
  "coverage": "complete_actual | partial_actual | manual_completed | estimated | unavailable",
  "metric_catalog_version": "version",
  "sources": [],
  "data": [],
  "warnings": []
}
```

O schema final será Pydantic/JSON Schema e não texto livre. O exemplo acima é ilustrativo; o servidor deve usar campos tipados adequados a cada ferramenta.

## 7. Segurança e auditoria

- Isolar chamadas por principal e workspace; teste obrigatório contra acesso cruzado.
- Não logar tokens, secrets, PII ou linhas brutas completas. Registrar ferramenta, client, principal, filtros normalizados, contas abrangidas, duração, volume e status.
- Aplicar limites de intervalo temporal, tamanho de resposta e paginação para evitar extração massiva indevida.
- Oferecer revogação de client, rotação de credencial, expiração e rate limit.
- Permitir ao usuário visualizar e revogar clients e escopos autorizados.
- Mostrar indicadores de uso/chamada no produto e manter humano no controle.
- Qualquer futura tool de escrita exige escopo novo, confirmação humana contextual, operação idempotente, pré-visualização e auditoria de antes/depois.

## 8. Testes de aceitação MCP

1. Um vendedor com várias contas autorizadas consegue consultar visão consolidada sem receber dados de outro workspace.
2. Um usuário só com `analytics:read` não consegue chamar rentabilidade detalhada ou orçamento restrito.
3. Conta não autorizada enviada por argumento é recusada ou removida do filtro conforme política explícita; nunca retorna dados.
4. Multi-moeda não é somada como uma única quantia sem conversão registrada.
5. Métricas retornam a mesma fórmula/valor da API web para filtros iguais.
6. Dados importados sem OAuth são acessíveis e identificados como importados.
7. `get_ad_performance` não fabrica valor quando a API/exportação só possui agregado de campanha/grupo.
8. `simulate_budget_reallocation` não altera o plano ativo nem orçamento externo.
8.1 `run_analysis` aceita apenas templates/tipos de análise permitidos e grava `analysis_run` reproduzível.
8.2 `get_manual_data_gaps` só expõe pendências do workspace autorizado e não escreve complementos.
9. Todas as chamadas são auditadas e clients revogados perdem acesso imediatamente.
10. Não existe tool de SQL arbitrário, shell ou alteração de conta no MVP.
11. `query_analytics` aceita apenas IDs de métricas/dimensões e filtros publicados; nunca recebe SQL, Python ou DAX arbitrário.
12. O mesmo request semântico retorna os mesmos valores da API web para o mesmo workspace, perfil, período, grão, moeda e versão de catálogo.

## 8.1 Relação com ferramentas de desenvolvimento

O servidor MCP definido neste documento é a interface de dados do vendedor. Não é o mesmo que os MCPs usados pelo OpenCode durante desenvolvimento:

- Context7 serve documentação de bibliotecas.
- PostgreSQL MCP é opcional para inspeção de sandbox e exige role read-only do banco.
- Power BI Authoring MCP é opcional para autoria/refatoração de modelo tabular e validação DAX em sandbox.
- Não expor Python REPL, shell, SQL arbitrário ou DAX arbitrário no MCP do produto.

As ferramentas do produto chamam serviços da aplicação e o catálogo semântico. Assim, a IA não cria uma fórmula alternativa nem ignora filtros/RLS.

## 9. Referências

- Model Context Protocol — [Especificação 2026-07-28: Tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)
- Model Context Protocol — [Especificação 2026-07-28: Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- MCP Python SDK — [Documentação v2](https://py.sdk.modelcontextprotocol.io/) e [releases](https://github.com/modelcontextprotocol/python-sdk/releases)
- OpenCode — [MCP Servers](https://opencode.ai/docs/mcp-servers/)
- OpenCode — [Configuration](https://opencode.ai/docs/config/)

Revalidar versão MCP/SDK antes de implementar. A arquitetura não deve depender de um protocolo draft ou de comportamento específico de um único client.
