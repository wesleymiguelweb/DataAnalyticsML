# ADR 0013 — Laboratório de dados: SQL somente leitura sobre tabelas de análise

**Status:** Aceito.  
**Data:** 2026-12-09.  
**Relacionado:** `AGENTS.md` §6 (itens 5 e 12), §12 (SQL e camada semântica), §6.1 (análise exploratória); ADR 0002 (SQLite local, DuckDB para SQL exploratório); ADR 0006 (controle no servidor).

## Contexto

O dono do app, único usuário no modo local, pediu consultas SQL sobre as bases importadas, com perfil dos dados (EDA), visão por dia, semana e mês e filtros livres, para fazer mineração e modelagem. A "Consulta livre" existente compila dimensões e métricas de listas fechadas e atende às perguntas padrão, mas não permite cruzar tabelas nem criar uma coluna.

O `AGENTS.md` proíbe "SQL arbitrário da UI/MCP/LLM" (§6 item 12 e §12). A razão da regra é proteger o banco operacional, o isolamento de workspace e o catálogo semântico. A mesma regra permite "DuckDB para SQL exploratório" (§6 item 5). A divergência é real e precisa de decisão explícita.

## Decisão

1. **SQL livre existe só no Laboratório SQL**, uma tela em Dados (o nome leva "SQL" para não se confundir com a área de análises do menu antigo). Telas, KPIs, exportações oficiais, MCP e agentes continuam compilando consultas de listas fechadas. O Laboratório não é exposto ao MCP nem a nenhuma ferramenta de LLM.
2. **O SQL do usuário nunca toca o SQLite operacional.** A cada mudança nos dados publicados, o servidor monta um banco DuckDB **em memória** com cópias de leitura de tabelas de análise (`vendas_itens`, `ads_campanha_semana`, `anuncios_desempenho`, `negocio_mes`…), já com os nomes e tipos documentados. Tabelas de operadores, segredos, auditoria, custos manuais e lotes não entram.
3. **Defesa em camadas.** (a) Só uma instrução, e só `SELECT` (a árvore sintática vem do próprio DuckDB, `json_serialize_sql`, que recusa outro tipo de comando). `DESCRIBE` e `SUMMARIZE` valem só sobre tabelas de análise; `SHOW` e `EXPLAIN` são recusados. (b) Toda tabela citada tem de ser uma tabela de análise ou um CTE da própria consulta; esquemas do sistema, funções de leitura de arquivo, `duckdb_*`, `pragma_*` e `query*` são recusados. (c) `enable_external_access=false`, `temp_directory=''` (sem transbordo em disco) e `lock_configuration=true`: o motor não lê nem grava arquivo, não instala extensão e não aceita `SET`. (d) Memória (1 GB), linhas devolvidas (50.000) e tempo (10 s) limitados; texto com mais de 2.000 caracteres por célula é cortado (…) e a resposta, o perfil e o CSV avisam quantas células foram cortadas. **Limite conhecido:** uma única chamada de função que o DuckDB não consegue interromper no meio (por exemplo, `repeat('x', 1000000000)`) pode passar de 10 s antes de o limite de tempo agir; a resposta continua pequena e agregações grandes caem no limite de memória. O risco aceito é o de um uso pessoal local, sem usuário hostil.
4. **Chave de anúncio.** `anuncio_num` (só dígitos, vazio se o código não tiver formato de anúncio) existe nas três tabelas com anúncio, porque cada relatório escreve o código de um jeito. Não há junção por título.
5. **Sem dado pessoal de comprador.** As tabelas não têm nome, documento, endereço nem rastreio, porque o app não os lê. O número do pedido é exposto porque `COUNT(DISTINCT pedido)` é a definição de pedidos.
6. **Valores são os da importação.** Dinheiro em `DECIMAL(18,2)`; razões em `DOUBLE`. As telas oficiais continuam sendo a fonte dos números do negócio: o Laboratório é exploratório, não calcula KPI para outra tela, e cada resposta traz fonte, `data_as_of`, cobertura e a regra "correlação não é causa".
7. **Rastro.** Cada execução devolve o `fingerprint` (consulta + versão dos dados). O perfil de dados é gravado como `analysis_run` exploratório.

## Consequências

- Quem tem acesso à tela pode ler tudo o que as tabelas de análise contêm (o mesmo que já vê nas telas). Por isso a rota exige o mesmo principal e workspace das demais, e a tela fica atrás do login quando `LOCAL_AUTH_ENABLED`.
- Hospedagem multiusuário (ADR 0011) exige revisão desta ADR antes de ligar o Laboratório para vários operadores: o isolamento aqui é por workspace e perfil na montagem das tabelas.
- Modelos de classificação e regressão não fazem parte desta ADR; entram em entrega própria, com baseline, validação temporal e `insufficient_history` (§6.1).
