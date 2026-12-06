# SQL e consultas analíticas

- No perfil padrão (local-first), SQLite versionado em `data/sqlite/app.db` é a persistência operacional; PostgreSQL é a fonte persistente somente no perfil hospedado, conforme `docs/adr/0002-local-first-sqlite-duckdb.md`.
- DuckDB é usado para inspeção e analytics local de CSV/Parquet/Arrow.
- SQLAlchemy gera consultas parametrizadas para a API.
- dbt Core organiza transformações SQL e testes de modelos quando Silver/Gold estiverem estáveis.

## Segurança

Nunca aceite SQL bruto do frontend ou de prompts MCP. A API deve receber uma consulta semântica limitada, validar dimensões/métricas/filtros contra allowlists e gerar SQL parametrizado.

Para investigar o banco com um MCP de PostgreSQL, use somente uma base local/sandbox e um usuário com `SELECT` nas views analíticas necessárias. Não conecte credenciais de produção ao agente. O servidor é um gateway e executa com as permissões do usuário PostgreSQL; portanto, a proteção principal deve estar no próprio banco.

## Exemplo

Consulte `semantic_query_example.sql`. Ele demonstra ACOS/ROAS por campanha e TACOS em consulta separada de perfil, sempre por razão entre somas e pré-agregando fatos antes de joins. O exemplo usa parâmetros bind e um mart de publicidade que não mistura totais de campanha com métricas de grupos/anúncios.

## dbt

`../dbt/` guarda o projeto de transformação. Não habilitar modelos de produção antes de criar sources e staging com base no schema real descoberto pelo pipeline.
