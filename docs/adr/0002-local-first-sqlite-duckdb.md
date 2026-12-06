# ADR 0002 — Persistência local-first com SQLite e Parquet/DuckDB

**Status:** Aceito para o perfil de uso local diário; parcialmente implementado. SQLite está em uso; Bronze Parquet e Gold/DuckDB ainda estão pendentes. Perfil hosteado permanece futuro.  
**Data:** 2026-11-24.  
**Relacionado:** `AGENTS.md` §4 (perfis local e hosted), `docs/00-MASTER-ARCHITECTURE-AND-INFRA.md` §1.3.

## Contexto

As primeiras versões dos padrões de desenvolvimento definiam PostgreSQL + Alembic sem separar perfis de execução. O produto é executado localmente pelo próprio vendedor com `npm run dev`, sem servidor, sem nuvem e sem exposição de rede. Exigir PostgreSQL e Alembic nesse perfil criaria infraestrutura que o usuário não possui e tornaria a operação diária dependente de um serviço que não existe. Esta ADR fixa SQLite versionado para o perfil local e PostgreSQL + Alembic para o perfil hospedado; os documentos operacionais foram alinhados a essa decisão.

A especificação também exige que dados sejam rastreáveis e que correções não apaguem histórico. Persistir apenas em memória viola essa expectativa: reiniciar o processo perde perfil financeiro, metas, logs e execuções.

## Decisão

1. **Perfil `local` (padrão):** SQLite em `data/sqlite/app.db` para dados de configuração e auditoria (perfil da empresa, execuções de análise, metas, guardrails, logs de decisão, orçamento e fatos Silver publicados); Parquet imutável para Bronze e DuckDB embutido para consultas analíticas são os próximos estágios, ainda não implementados integralmente. Nenhum serviço externo é necessário.
2. **Perfil `hosted` (futuro, opcional):** PostgreSQL + Alembic + Celery/Redis, preservando os mesmos contratos de domínio e o mesmo catálogo semântico. A troca de adapter não altera regras de negócio.
3. **DDL local versionado:** cada tabela local declara `schema_version` em `local_schema_meta`; mudanças de schema são explícitas e auditáveis. O uso de `CREATE TABLE IF NOT EXISTS` é restrito ao banco local e nunca substitui Alembic no perfil hosteado.
4. **Imutabilidade:** correções financeiras criam nova versão/entrada; nenhuma linha é apagada. `analysis_runs` são append-only.
5. **Segurança:** o arquivo fica em diretório local protegido; nenhum token é gravado em texto claro. Variáveis de ambiente não são versionadas.

## Consequências

- Perfil, análises CRUD, planejamento, ledger, lotes Silver e fatos diários nativos de Ads sobrevivem a reinícios no SQLite local. Fatos de Ads ainda não integram Silver/Gold; Bronze Parquet, marts DuckDB e jobs duráveis continuam pendentes. Não anunciar persistência analítica ponta a ponta até esses estágios estarem prontos.
- A regra de `AGENTS.md` continua válida para o perfil hosteado; esta ADR documenta a exceção consentida para o uso local.
- Testes devem cobrir persistência entre instâncias do repositório e a ausência de chamadas externas.

## Alternativas rejeitadas

- **Somente memória:** perde configuração e auditoria a cada reinício.
- **PostgreSQL obrigatório localmente:** exige serviço que o usuário não tem e contradiz o requisito de custo zero.
- **Arquivo JSON único:** sem transações, índices nem concorrência segura.
