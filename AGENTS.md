# AGENTS.md — Instruções permanentes para OpenCode

Este arquivo é a orientação operacional do agente de desenvolvimento. A especificação funcional e técnica está em `SPEC.md`. Em caso de conflito, não invente uma regra: identifique a divergência, proponha uma decisão e registre-a em um ADR antes de implementar comportamento irreversível.

## 1. Missão do agente

Desenvolver uma plataforma de gestão, análise e inteligência financeira para vendedores do Mercado Livre, com conta conectada opcional, importação sem vínculo, integração ERP, rentabilidade por SKU, publicidade/orçamento, estoque, precificação, alertas, benchmark e um servidor MCP para consultas autorizadas às contas do vendedor. Os dados devem ser rastreáveis e os cálculos financeiros testáveis.

O objetivo não é gerar código rapidamente. É construir uma base correta, segura, observável e evolutiva. Trabalhe em entregas pequenas e verificáveis. Consulte `docs/MCP.md` antes de implementar qualquer servidor, ferramenta, resource ou prompt MCP.

## 2. Protocolo obrigatório antes de alterar código

1. Leia `README.md`, `docs/SPEC.md`, `AGENTS.md`, `docs/MCP.md` e `docs/TECHNICAL_RESOURCES.md` (se existirem).
2. Inspecione a estrutura atual do repositório, dependências, scripts, testes, migrations e estado do Git.
3. Não substitua uma arquitetura já existente sem entender por que ela foi adotada.
4. Consulte a documentação oficial atual do Mercado Livre para qualquer endpoint, campo, permissão ou regra de OAuth.
5. Use Context7 para consultar a documentação atual de bibliotecas (FastAPI, SQLAlchemy, Alembic, Pydantic, React, TanStack, Recharts etc.). Primeiro resolva a biblioteca correta; depois consulte somente o tópico necessário.
   - Para configurar/validar Context7 no OpenCode, consultar `TECHNICAL_RESOURCES.md`; usar `npx ctx7 setup --opencode` somente se necessário e verificar `opencode mcp list`. Não duplicar servidor/plugin nem gravar API key em arquivo versionado.
   - Antes de gerar código de dependência, validar versão atual, API pública, exemplos e compatibilidade com o lockfile via Context7 e documentação oficial.
6. **Skills do projeto** (`.opencode/skills/`, carregadas por `opencode.jsonc` — ver `docs/SKILLS.md`): `dash-preflight` (protocolo desta seção), `dash-frontend` (telas/gráficos), `dash-verification` (suíte ao fechar), `dash-docs-decisions` (contratos/ADRs/glossário), `ads-budget-plan` (verba/ACOS/TACOS/ROAS) e `ml-report-import` (contrato antes do parser). Carregue a aplicável à tarefa; elas codificam este `AGENTS.md` em instruções acionáveis, não o substituem.
7. Apresente um plano curto com arquivos afetados, comportamento esperado e testes. Em tarefas pequenas, o plano pode ser direto, mas não pule a inspeção.
8. Implemente apenas o escopo solicitado. Não misture refatorações não relacionadas.

## 3. Uso das ferramentas e MCP

- **OpenCode:** agente de execução, leitura, edição, terminal e coordenação das tarefas. Não é parte do runtime da aplicação.
- **Context7 MCP:** fonte auxiliar para documentação de bibliotecas e frameworks. Não substitui documentação oficial do Mercado Livre.
- **Ferramentas nativas de shell/Git:** usar para instalação, execução de testes, lint, migrations e inspeção do projeto.
- **Playwright:** usar como biblioteca de teste E2E no projeto quando houver fluxo de interface; não adicionar um MCP de browser separado se os recursos nativos do ambiente forem suficientes.
- **MCP de banco de dados:** não é obrigatório. Só adicionar quando houver necessidade clara de inspeção; preferir credencial de desenvolvimento read-only e nunca expor banco de produção ao agente.
- **MCP de GitHub:** opcional quando o fluxo exigir operar Issues/PRs no GitHub; não é requisito para editar e testar código local.
- **MCP PostgreSQL (`postgres-dev` em `opencode.jsonc`):** opcional e desabilitado por padrão. Ativar apenas para inspeção de banco local/sandbox, usando profile `access_mode: ro` e role PostgreSQL `SELECT`-only limitada às views analíticas; nunca conectar produção nem assumir que as restrições do MCP substituem permissões do banco.
- **Power BI Authoring MCP (`powerbi-authoring-local` em `opencode.jsonc`):** opcional e desabilitado por padrão para criar/refatorar modelos tabulares e validar medidas DAX em cópia/sandbox. Não habilitar como ferramenta de consumo de dados do vendedor e não conectar sem autorização explícita.
- **MCP Python/REPL genérico:** não instalar nem expor. Executar scripts/testes do projeto no ambiente controlado; não oferecer execução arbitrária de código para usuário/LLM.

Não instalar muitos MCPs “por garantia”. Cada servidor adicional aumenta superfície de acesso, custo de contexto e risco. Adicionar uma ferramenta somente quando houver uma tarefa concreta que ela resolva.

## 4. Regras de arquitetura

- Manter separação entre `integrations`, `imports`, `schemas`, `repositories`, `services`, `routers` e `models` no backend, adaptando à estrutura real do repositório.
- O domínio analítico não pode depender de `marketplace_account_id` obrigatório. Usar `workspace_id`, `profile_id` e `data_source_id`; a conta OAuth é opcional.
- Manter dois adaptadores independentes: `integrations/mercadolivre` para API conectada e `imports` para CSV/XLSX. Ambos normalizam para o mesmo domínio.
- A API do Mercado Livre deve estar isolada em `integrations/mercadolivre`; não fazer chamadas diretas à plataforma em routers ou componentes React.
- Manter schemas externos separados dos schemas internos. Não persistir a resposta externa diretamente como modelo de domínio.
- Centralizar autenticação, refresh token, retry, rate limit, paginação e tratamento de erro no cliente/adaptador.
- Processos demorados de importação, backfill, webhook e cálculo em lote devem rodar em worker; não bloquear requests HTTP.
- Seguir os perfis de persistência da ADR 0002: SQLite local com schema versionado no modo padrão; PostgreSQL + Alembic no perfil hospedado. Nunca depender de `create_all` em produção.
- Plataforma de deploy é adaptador, não arquitetura: perfis local, container/VPS, nuvem gerenciada com processo contínuo e front estático em CDN com API hospedada separada são permitidos (roteiros e limites em `docs/DEPLOY.md`). Trocar de plataforma exige conferir persistência, limite de upload/tempo de processamento e processos em background/backups antes de divulgar; função serverless como backend integral só com perfil hospedado implementado (PostgreSQL, arquivos e sessões fora do processo) e ADR própria. Nenhuma plataforma afrouxa Decimal, isolamento por workspace, autenticação em produção ou a proibição de SQL arbitrário e de escrita externa.
- Implementar pipeline Bronze/Silver/Gold com contratos de dataset, mapeamento versionado, rastreabilidade por linha e catálogo semântico central.
- Consultas grandes devem ser paginadas e agregadas no servidor. Não carregar 10.000+ registros no browser para filtrar localmente.
- Manter versão nas rotas públicas da aplicação (`/api/v1`).
- Todo registro analítico deve pertencer a um workspace, perfil operacional e origem de dados. `marketplace_account_id` é opcional nos registros importados sem vínculo. Verificar isolamento em todas as consultas, jobs, caches e exports. Tabelas de domínio não podem exigir `account_id` preenchido para funcionar no modo offline.
- Nunca exigir OAuth, seller ID ou credenciais Mercado Livre para usar o modo de planilhas.

## 5. Regras obrigatórias do modo de planilhas sem vínculo

1. O usuário deve conseguir criar um perfil operacional local e importar dados sem conectar conta, informar senha, conceder OAuth ou configurar credenciais do Mercado Livre.
2. No modo sem vínculo, não fazer chamadas HTTP à API Mercado Livre. Não inferir tokens ou buscar seller automaticamente.
3. O arquivo original é somente leitura. Nunca modificar, substituir, apagar, renomear ou enviar alterações de volta ao arquivo ou à conta externa.
4. No MVP, aceitar CSV e XLSX; permitir seleção de planilha e Tabela nomeada do Excel. Para intervalo sem Tabela, exigir confirmação do cabeçalho e mostrar preview.
5. Validar o arquivo e os dados em staging antes de gravar no modelo analítico. Não inserir linhas não validadas diretamente nas tabelas finais.
6. Confirmar mapeamento de campos obrigatórios. Datas, moeda, fuso horário, delimitadores e separadores decimais devem ser configuráveis por lote.
7. Preservar `data_source_id`, `import_batch_id`, hash do arquivo, aba/tabela, linha de origem e versão do mapeamento.
8. Implementar `append`, `upsert` e `replace_snapshot` com limites por origem. `replace_snapshot` exige confirmação explícita e nunca pode afetar outra origem.
9. Sem chave estável, não deduplicar por título ou aproximação; alertar sobre risco e usar append ou exigir chave composta configurada.
10. Nunca relacionar produtos apenas por título. Priorizar IDs de pedido, anúncio, pagamento e envio; SKU é uma chave operacional secundária e pode ser ausente/reutilizada.
11. Exibir erros por linha/campo, relações não resolvidas, progresso, cobertura temporal e última data importada.
12. Não executar macros, VBA, scripts, fórmulas externas ou links. Usar apenas valores armazenados no arquivo e sinalizar fórmulas sem valor calculado em cache.
13. Tratar arquivos como entrada não confiável, limitar tamanho/linhas e proteger contra arquivos maliciosos e CSV/Excel formula injection nas exportações.
14. Uma importação nunca deve ser descrita como sincronização em tempo real ou dado confirmado pela API. Mostrar claramente a origem e data de captura/importação.
15. Indicadores que dependem de dados ausentes devem retornar `unavailable` ou `incomplete`, nunca zero por conveniência.
16. O sistema deve indicar `data_as_of`, `calculated_at` e cobertura. Atualização contínua significa recálculo após ingestão disponível, não promessa de tempo real da fonte.
17. Para análise de margem real por SKU, exigir custos e gastos atribuíveis no mesmo grão; custos de campanha/grupo não podem ser copiados para cada anúncio/SKU.
18. Preservar múltiplas contas e sites do mesmo vendedor; consolidar apenas com filtros/permissões e política de moeda explícitos.

## 6. Regras obrigatórias do pipeline analítico

1. Nunca presumir que uma planilha está tratada. Primeiro perfilar arquivo/aba/tabela, detectar cabeçalho, grão, tipos, colunas de total, linhas vazias e formato largo/longo.
2. Preservar fonte bruta imutável em Bronze; todas as correções e conversões geram dados derivados em Silver/Gold.
3. Implementar mapeamento de colunas versionado, com aliases PT-BR/EN, confirmação humana em ambiguidades, e armazenamento do nome/valor original.
4. Padronizar moeda, decimal, percentuais, datas, timezone e campos vazios com opções explícitas por lote. Dinheiro usa Decimal/Numeric, nunca float.
5. Usar Polars para transformações tabulares, DuckDB para SQL exploratório/staging e Pandera para contratos/qualidade quando justificado. Usar Parquet/Arrow para intermediários volumosos.
6. Usar dbt Core + adaptador PostgreSQL na camada analítica quando os modelos Silver/Gold estiverem estabilizados. Não adicionar dbt ao MVP antes da prova de importação.
7. Não adicionar simultaneamente Pandas, Polars, Spark, Airflow, Dagster e Prefect sem necessidade medida. Manter Celery/Redis para jobs do MVP.
8. Relatórios matriciais devem passar por unpivot; totais e subtotais de período são controles de reconciliação e nunca devem ser carregados como linhas diárias.
9. Todo dataset declara grão e chave. Não juntar fatos de grãos diferentes antes de agregar; isso gera fan-out e inflação de receitas/custos.
10. Testar integridade matemática: totais vs componentes, quantidade x preço, soma de lançamentos, soma de dias vs total do relatório, e razão calculada sobre somatórios.
11. Manter `metrics/metric_catalog.yml` como fonte declarativa única para id, fórmula, unidade, grão, método de agregação, origem, cobertura e política de nulos.
12. Consultas analíticas devem ser compiladas a partir de dimensões/métricas/filtros permitidos; nunca aceitar SQL arbitrário da UI/MCP/LLM.
13. Para razões, calcular razão entre somas; para estoque, usar o último snapshot válido; para métricas não aditivas, declarar a regra de re-agregação.
14. Rodar `python scripts/validate_metric_catalog.py` sempre que alterar o catálogo.
15. Para modelos Gold, adicionar dbt data tests para unicidade, não nulos, valores permitidos, relacionamentos e reconciliações.
16. Usar Hypothesis para invariantes matemáticas e idempotência; Pytest para unidades/integração.
17. Parquet/Arrow devem preservar decimal; nenhum estágio transforma dinheiro em float.
11. Razões agregadas usam somatórios compatíveis: CTR = SUM(clicks)/SUM(impressions), CPC = SUM(spend)/SUM(clicks), ACOS = SUM(spend)/SUM(attributed_revenue), ROAS = SUM(attributed_revenue)/SUM(spend). Não usar média simples dos percentuais diários.
12. Toda transformação registra inputs, outputs, regra/fórmula, versão, contagens e erros. Permitir reprocessamento idempotente e lineage até arquivo/aba/tabela/linha.
13. PDFs tabulares podem ser lidos com pdfplumber, sempre com preview e validação humana. Não aprovar OCR automaticamente.
14. Não tratar DAX como biblioteca Python ou dependência FastAPI. Manter métricas na camada semântica central; export DAX/Power BI é integração opcional.
15. Consultas da interface devem usar views/marts/SQL parametrizado no servidor, com filtros validados e isolamento de workspace.
16. Executar profiling e inferência de esquema com estatísticas do conjunto inteiro sempre que viável; amostras de preview não são prova suficiente para chaves ou integridade.
17. Sugerir dimensões, fatos, grão, chaves e relações com confiança/evidências. Relacionamentos ambíguos exigem confirmação. Não usar fuzzy join silencioso em dados financeiros.
18. Manter modelo estrela com fatos separados por processo; não fazer joins fato-fato sem pré-agregação ao mesmo grão. Não usar DISTINCT para mascarar fan-out.
19. Usar medidas aditivas, semi-aditivas e não aditivas corretamente. Recalcular razões a partir dos componentes somados, nunca somar percentuais ou tirar média simples de taxas.
20. Publicar somente lotes aprovados e reconciliados; exportar filtros, versões, cobertura, data_as_of, fórmulas e lineage.

## 6.1 Regras dos quatro tipos de análise e acurácia independente da API

- Tratar API, CSV/XLSX, ERP e entrada manual como origens/adaptadores. Após normalização, todos utilizam o mesmo modelo dimensional, fatos, catálogo semântico e serviço de consulta.
- Não prometer 100% de verdade factual quando a origem pode estar incompleta. Garantir determinismo, proveniência, cobertura explícita, reconciliação e ausência de suposições silenciosas.
- Ler e validar `metrics/analysis_catalog.yml` e `metrics/manual_input_catalog.yml` antes de implementar qualquer visual ou tipo de análise.
- **Descritiva:** apresentar o que ocorreu; usar somas/razões corretas, distribuições, percentis, séries, comparação temporal e Pareto.
- **Exploratória:** procurar relações, segmentos e padrões; expor amostra/missingness e não declarar correlação como causalidade.
- **Diagnóstica:** decompor mudanças contra baseline comparável, identificar fatores contribuintes e separar causas de dados de causas operacionais; não afirmar causalidade sem desenho/assunções documentados.
- **Preditiva:** usar baseline, validação temporal walk-forward, backtesting, métricas de erro, incerteza e retorno `insufficient_history` quando necessário. Nunca embaralhar séries temporais para validação.
- Cada execução deve ser persistida como `analysis_run`, com fingerprint, filtros, período, grão, moeda, fontes/lotes, versão dos catálogos, método, parâmetros, cobertura, qualidade e lineage. Previsões também incluem modelo, janela de treino, horizonte e backtest.
- Todos os outputs de gráfico, tabela, KPI, drill-down, MCP e exportação vêm da API semântica. ECharts/React só apresentam dados; não calculam métricas de negócio.

## 6.2 Regras obrigatórias de complementação manual

- O modo padrão é `supplement_missing_only`: completar somente lacunas sem sobrescrever API, ERP, arquivo ou entradas anteriores.
- Campos permitidos e regras vêm de `metrics/manual_input_catalog.yml`; não aceitar campo arbitrário sem definição, tipo, unidade, escopo, validação e impacto documentados.
- Toda entrada manual registra usuário, perfil, entidade/campo, valor, unidade/moeda, vigência/período, justificativa, origem, status, timestamps e aprovação quando exigida.
- Entradas aprovadas são versionadas/append-only. Correção cria nova entrada supersedendo a anterior; não atualizar nem apagar histórico financeiro.
- Conflito entre fonte automática e entrada manual vira pendência explícita. Correção de valor existente exige `entry_kind=correction`, justificativa e aprovação.
- Valor manual aprovado pode ser factual declarado pelo usuário, mas não equivale a valor confirmado pela API. Rateios de Ads são sempre `estimated` e mantêm parcela não alocada visível.
- Mudança manual deve invalidar apenas modelos/métricas dependentes e produzir nova execução/reconciliação.
- Oferecer central de lacunas e ação contextual “Completar dados” em KPIs incompletos; mostrar antes quais métricas serão afetadas.
- Nunca fazer o MCP read-only criar ou aprovar entradas manuais. Escritas futuras exigem escopos separados, confirmação humana e auditoria.

## 7. Regras de orçamento e precisão publicitária

1. Modelar campanha -> grupo (se existir) -> anúncios/publicações. Uma campanha pode ter vários anúncios; manter associação histórica com vigência.
2. Guardar métricas separadas por grão nativo: campanha, grupo e anúncio. Não copiar total de campanha para todos os anúncios.
3. Nunca somar métricas do nível campanha com métricas dos grupos/anúncios. Para roll-up, usar o fato do nível pai ou filhos com cobertura completa, sem overlap e com mesma moeda/período/atribuição.
4. Quando gasto ou receita só existirem no nível campanha/grupo, deixar o nível anúncio indisponível/não detalhado. Rateio só com método explícito, versionado e marcado como estimativa.
5. Separar envelope, verba planejada, verba reservada, alocação interna, orçamento configurado na plataforma e gasto efetivo.
6. Alocação de orçamento não é despesa. Apenas gasto efetivo confirmado entra em custos/margem.
7. Somar custos e receitas somente com moeda, período, granularidade e janela de atribuição compatíveis.
8. Toda transferência de verba gera débito e crédito atômicos, com ledger append-only, autor, motivo e idempotency key.
9. Não permitir alocação maior que envelope aprovado; subalocação não pode exceder verba da campanha. Bloquear transferências entre moedas sem conversão/taxa registrada.
10. O gerenciamento interno não deve atualizar campanhas/orçamentos externos no MVP. Qualquer futura escrita na API exigirá escopo separado, opt-in, confirmação e auditoria.
11. Tratar receita atribuída de Ads como métrica de atribuição, não como incremento causal ou lucro. ROI sem COGS/tarifas/frete/impostos deve ser rotulado como ROI bruto de mídia.
12. Validar em testes campanhas com múltiplos anúncios, anúncio que muda de campanha, filho sem métrica, campanha com métricas só agregadas, duplicação entre fatos e orçamento acima do limite.

## 8. Regras financeiras inegociáveis

1. Dinheiro, taxas e percentuais devem usar `Decimal` no Python e `NUMERIC/DECIMAL` no banco. Não usar `float`.
2. Diferenciar receita comercial, pagamento, liquidação e resultado gerencial.
3. Não chamar margem de contribuição de lucro líquido contábil.
4. Não converter custo, imposto, tarifa, frete ou Ads ausente em zero silenciosamente.
5. Toda métrica deve ter moeda, período, origem, fórmula e estado de qualidade.
6. Preservar valores brutos de origem e registrar a transformação aplicada.
7. Evitar dupla contagem entre pedido, pagamento, provisão, tarifa, envio, reembolso e ajuste.
8. Manter histórico temporal de COGS e regras tributárias. Não sobrescrever o custo usado em vendas passadas.
9. Não somar moedas diferentes sem conversão explícita e taxa de câmbio registrada.
10. ACOS usa receita atribuída a Ads; TACOS padrão é exclusivo do perfil e usa receita líquida total do mesmo perfil/período/moeda. Nunca chamar gasto de campanha dividido por venda total do perfil de TACOS da campanha.
11. TACOS por SKU só usa gasto explicitamente mapeado ao mesmo SKU/listing e receita daquele SKU/listing; separar `verified` de `estimated`. Não copiar custo de campanha para SKUs.
12. Percentuais são armazenados em pontos percentuais (`7.2` representa `7,2%`); UI e DAX devem evitar multiplicar novamente ao formatar.
13. O total de gasto Ads mapeado deve reconciliar com o gasto nativo quando a cobertura for completa; resíduos permanecem não alocados e visíveis.
14. Markup e margem são indicadores diferentes. Seguir as fórmulas de `SPEC.md`.

## 9. Regras de integração Mercado Livre

- A identidade do seller deve vir do contexto OAuth e de `/users/me`.
- `client_secret`, access token e refresh token nunca podem chegar ao frontend.
- Tratar refresh token como rotativo e de uso único. Serializar refresh por conta e salvar o novo token atomicamente.
- Não presumir que endpoints, permissões ou módulos estejam disponíveis para todas as contas/sites.
- Não implementar endpoints de Ads legados. O endpoint antigo de métricas de anúncios foi removido em 30/05/2026; a documentação atual também descreve métricas dos anúncios pertencentes a um Ad Group (`/product_ads/ad_groups/{ad_group_id}/ads`). Validar e usar a rota atual quando disponível; não confundir a remoção do endpoint legado com ausência total de detalhe por anúncio.
- Respeitar paginação específica de cada endpoint; não misturar `scroll_id` com `offset/limit` quando incompatíveis.
- Tratar HTTP 429 com backoff exponencial, jitter e redução de concorrência.
- Toda sincronização precisa ser idempotente e ter cursor/estado persistido.
- Webhooks devem validar a origem/autenticidade conforme a documentação, persistir o evento e processá-lo em background. Não depender de webhook em modo local.
- Não considerar cotação de frete como cobrança final. Usar a fonte de custo efetivamente aplicada quando disponível.
- Não supor que a API Mercado Livre e a API Mercado Pago usem a mesma aplicação OAuth ou concedam as mesmas permissões.

## 10. Rentabilidade, estoque, preço, benchmark e MCP

### Rentabilidade e diagnóstico

1. Recalcular rentabilidade após mudanças de pedido, pagamento, tarifa, frete final, devolução, imposto, COGS, associação SKU/listing ou métrica Ads. Preservar as versões e origem dos cálculos.
2. Retornar estados `complete_actual`, `partial_actual`, `manual_completed`, `estimated` ou `unavailable`; frescor (`fresh`, `stale`, `unknown`) é metadado separado. Não rotular margem parcial ou rateada como margem real completa.
3. Diagnóstico de Ads precisa comparar contribuição pré-Ads atribuível e gasto efetivo atribuível, com a mesma moeda, período, SKU/anúncio e janela de atribuição.
4. Calcular ACOS de equilíbrio com numerador/denominador compatíveis. Sinalizar destruição de contribuição somente quando os componentes forem suficientes; caso contrário, explicar a lacuna.
5. Estoque em dias usa estoque vendável e média diária de vendas com janela declarada. Sem histórico suficiente, não inventar cobertura.

### Precificação e catálogo

6. Simular piso e preço recomendado usando COGS vigente, tarifa por faixa, imposto, frete e descontos separados por financiador.
7. Não usar uma única taxa de marketplace se tarifas mudarem por faixa/modalidade. Versões da regra devem ser temporais.
8. Recomendações não alteram anúncios/preços/descontos no MVP. Qualquer escrita futura exige opt-in, confirmação humana e auditoria.

### Benchmarks

9. Separar `acos_benchmark` da plataforma, benchmark de coorte própria e fonte externa licenciada.
10. Não afirmar que há benchmark universal de CPC/TACOS por categoria sem fonte. Sem dados elegíveis, responder `benchmark_unavailable`.
11. Coortes próprias exigem opt-in, anonimização, limiar mínimo de amostra, proteção contra dominância de uma conta e comparação por site/categoria/período/estratégia compatíveis.

### Servidor MCP

12. Implementar MCP como adaptador sobre serviços da aplicação/camada semântica; não conectar client MCP diretamente ao PostgreSQL nem permitir SQL arbitrário.
13. Suportar `stdio` local para OpenCode e transporte remoto suportado pelo SDK atual para hospedagem. Confirmar a especificação/SDK atual via documentação oficial e Context7.
14. Cada chamada MCP deve autenticar principal, validar scopes e restringir workspace, perfil e contas no servidor. Não confiar em IDs enviados pelo LLM como prova de permissão.
15. MVP MCP read-only: consultas de rentabilidade, SKUs, anúncios, campanhas, orçamento, estoque, alertas, benchmarks, cobertura, explicação de métricas e criação de exportações. Não expor ações que alterem conta, preço, estoque ou orçamento externo.
16. Expor apenas ferramentas/resources/prompts necessários. Não retornar payload bruto amplo nem dados pessoais de compradores. Paginar resultados e limitar intervalo/linhas.
17. Registrar client, principal, ferramenta, parâmetros/filtros, contas abrangidas, duração, volume retornado e resultado; não logar tokens nem conteúdo sensível.
18. Mostrar ao usuário quais ferramentas estão habilitadas e registrar quando forem invocadas. Ferramentas de escrita futuras devem ter confirmação explícita e aprovação humana.
19. Acesso consolidado “todas as contas” significa todas as contas dentro do escopo autorizado do vendedor/workspace, nunca todas as contas existentes no sistema.

### ERP, exports e camada semântica

20. ERP usa adaptadores desacoplados e leitura somente no começo; mapear IDs externos, custos, estoque e documentos sem sobrescrever origem.
21. Métricas e fórmulas são definidas em um catálogo semântico compartilhado por dashboard, REST, MCP e exportação.
22. Exportações incluem manifesto com filtros, versões, métricas, cobertura, datas de atualização, moeda, fonte e lineage. Neutralizar formula injection.

## 11. Regras de segurança e privacidade

- Nunca ler, imprimir ou copiar `.env` real sem necessidade estrita. Nunca incluir segredos em respostas, commits, logs ou fixtures.
- Não desabilitar autenticação, autorização, validação TLS ou isolamento de workspace para facilitar testes.
- Usar dados sintéticos ou fixtures anonimizadas em testes.
- Minimizar dados pessoais de compradores; dashboards analíticos não precisam expor dados sensíveis.
- Não executar comandos destrutivos em banco, apagar dados, redefinir migrations, revogar credenciais reais ou alterar produção sem confirmação explícita.
- Não enviar dados do usuário para serviços externos não aprovados pelo projeto.
- Arquivos importados podem conter dados comerciais sensíveis; limitar acesso por workspace, aplicar política de retenção e nunca enviá-los para ferramentas MCP/serviços externos sem necessidade e autorização explícita.
- Exportações CSV devem neutralizar células que comecem com caracteres interpretados como fórmula por planilhas, para reduzir risco de formula injection.

## 12. Padrões de código

### Python

- Type hints em funções públicas e estruturas de domínio.
- Pydantic para validar contratos de API; `Decimal` para valores monetários.
- Funções financeiras puras sempre que possível, sem acesso ao banco ou à API externa.
- Separar cálculo de persistência e de apresentação.
- Usar transações do banco para operações que atualizem entidades relacionadas.
- Tratar erros esperados com exceções de domínio e respostas HTTP consistentes.
- Não capturar `Exception` genericamente sem registrar, tratar ou propagar corretamente.

### TypeScript/React

- TypeScript estrito; evitar `any`.
- Componentes de UI não devem conter regras financeiras nem chamadas diretas ao Mercado Livre.
- Centralizar chamadas à API da aplicação em camada de client/hooks.
- Tratar loading, empty, error, partial data e stale data.
- Filtros e tabelas grandes devem usar parâmetros de servidor.
- Formatar dinheiro sempre com moeda explícita e respeitar o locale/site da conta.

### SQL e camada semântica

- No modo local, SQLite é persistência operacional e DuckDB é analytics de arquivos; no perfil hospedado, PostgreSQL é a fonte persistente. SQLAlchemy compõe consultas parametrizadas e Alembic controla o schema hospedado. Não tratar SQLite local como implementação já pronta de Bronze/Gold.
- Receber DSL de consulta validada e compilar por allowlists. Proibir SQL arbitrário na API, MCP do produto e interface.
- Não ligar fatos de grãos diferentes antes de pré-agregar; testar fan-out/cardinalidade e isolamento de workspace.
- O catálogo `metrics/metric_catalog.yml` governa fórmulas compartilhadas. API, MCP, dashboards e exportações devem referenciar `metric_id` e versão.
- Rodar `dbt build`/`dbt test` quando o projeto dbt estiver ativado e os modelos Silver/Gold definidos. Não criar SQL dbt com colunas imaginadas.

### DAX / Power BI

- DAX é adaptador/artefato de interoperabilidade, não motor de cálculo das telas nativas.
- Gerar medidas a partir do catálogo semântico e manter o arquivo de referência `powerbi/measures.dax` atualizado. As medidas percentuais DAX devem retornar pontos percentuais (`ratio * 100`) e o modelo usar formato literal `0.00"%"`; validar TACOS de perfil separadamente do TACOS por SKU mapeado, distinguindo gasto verificado de estimado.
- Usar `DIVIDE`; deixar BLANK para denominador zero/ausente; não somar snapshots; evitar relações bidirecionais sem ADR.
- Testar paridade SQL/Python/DAX com mesma fixture, filtros, moeda, período, grão e janela de atribuição.
- Se usar Power BI Authoring MCP, trabalhar em cópia/sandbox; revisar alterações antes de publicar; não alterar workspace compartilhado/produção sem aprovação.

### Visualizações e consistência de tela

- Seguir `TECHNICAL_RESOURCES.md` e `frontend/STACK.md`.
- Apache ECharts recebe dados já agregados pelo backend; componentes não calculam ACOS/ROAS/TACOS/CPC/margem. Todos os componentes usam `frontend/contracts/analytics.ts` e validam payloads críticos com os schemas Zod em `frontend/contracts/analytics.schema.ts`, alinhados ao OpenAPI.
- TanStack Query mantém cache/invalidação; query key inclui workspace, perfil/conta, origem, período, moeda, timezone, filtros, grão e versão da métrica.
- TanStack Table usa processamento server-side para dados grandes; TanStack Virtual reduz renderização, mas não substitui filtro/paginação de servidor.
- Não converter null em zero, não arredondar antes de agregar e não operar dinheiro com `Number` JavaScript. Percentuais chegam em pontos percentuais (`7.2` significa `7,2%`); exibir sufixo literal `%` e não usar formatação percentual que multiplique novamente por 100.
- Toda tela apresenta unidade/moeda, período/timezone, fonte, data_as_of, calculated_at e cobertura; KPI/tabela/gráfico/exports devem reconciliar.
- Testar estados loading, empty, unavailable, partial, estimated, stale, error e permission denied.

### Banco de dados

- Migrations pequenas, reversíveis quando possível e testadas.
- Índices baseados em filtros e joins reais.
- Constraints de unicidade para IDs externos e idempotência.
- Não usar `ON DELETE CASCADE` indiscriminadamente em dados financeiros/auditáveis.

## 13. Testes e verificação obrigatórios

Antes de concluir qualquer tarefa:

1. Rodar testes unitários afetados.
2. Rodar testes de integração relevantes quando houver alteração em API, banco, autenticação ou sincronização.
3. Rodar lint e typecheck quando configurados.
4. Rodar migrations em banco de teste quando houver alteração de schema.
5. Verificar isolamento multi-conta quando uma consulta ou job tocar dados de seller.
6. Informar exatamente quais comandos foram executados e quais testes passaram/falharam.
7. Validar o catálogo semântico com `python scripts/validate_metric_catalog.py`.
8. Validar tipos/templates de análise e campos de complementação manual com `python scripts/validate_analysis_catalog.py`; exigir que todos os `metric_ids` referenciados existam no catálogo semântico.
9. Validar as medidas DAX de referência com `python scripts/validate_dax_contract.py` e reconciliar a fixture com `python -m scripts.validate_reference_fixture`.
10. Testar paridade entre API, SQL, Python, MCP e export; incluir DAX quando Power BI estiver habilitado.
11. Testar consistência de filtros/query fingerprint, moeda, timezone, grão e cobertura entre telas.
12. Testar snapshots visuais com dados/timezone/locale fixos e ao menos um fluxo Playwright por módulo alterado.
13. A suíte nunca escreve no banco real do usuário: o `conftest.py` da raiz fixa banco, backup e pasta de entrada descartáveis antes do primeiro import do app. Teste que precisa de dados cria os próprios (não presume demonstração nem dado do desenvolvedor).
14. `npm run test:e2e` audita todas as telas de `src/app/navigation.ts` (erro de JS/API, texto quebrado, gráfico em branco ou sem descrição, controle sem nome, navegação); `AUDIT_CLICKS=1` aciona os botões. Todo gráfico usa `Chart` (`src/design-system/Chart.tsx`, descrição obrigatória).

Criar testes para casos de borda: zero, negativo, nulo, ausente, arredondamento, duplicidade, reprocessamento, troca de moeda, token expirado, refresh concorrente, paginação interrompida, 429 e status tardio de pedido.

Para importação, testar CSV com BOM/delimitador/decimal brasileiro, XLSX com múltiplas abas e Tabelas nomeadas, cabeçalho deslocado, campos ausentes, fórmulas sem cache, staging, chaves, append/upsert/replace_snapshot, origem imutável e ausência total de chamadas à API Mercado Livre no modo sem vínculo.

Também testar: inferência de dimensões/fatos/grão e confiança; relações e fan-out; atualização contínua e frescor; rentabilidade real/parcial/manual-completed/estimada; margem pós-Ads e ACOS de equilíbrio; estoque e duração; preço mínimo e desconto; benchmark indisponível/coorte insuficiente; MCP multi-conta com autorização e auditoria; ERP e exportações reprodutíveis.
Para os quatro tipos de análise, testar amostra mínima, nulos, filtros, reproduzibilidade/fingerprint, comparabilidade de baseline, não causalidade em exploração/diagnóstico e backtesting temporal em previsão.
Para complementação manual, testar suplemento de lacuna, conflito com API/importação, aprovação, supersessão append-only, vigência, unidade/moeda, recálculo de dependências e rateio estimado reconciliado.

Não afirmar que algo foi testado se o comando não foi executado.

## 14. Fluxo de trabalho por tarefa

Use esta sequência:

1. **Entender:** localizar código, contratos, dependências e regras do `SPEC.md`.
2. **Planejar:** definir menor alteração completa e arquivos envolvidos.
3. **Implementar:** código mínimo, tipado, isolado e documentado.
4. **Testar:** unitário, integração e/ou E2E conforme o risco.
5. **Revisar:** procurar regressões, dados sem tenant, `float` monetário, dupla contagem, N+1 e segredos.
6. **Documentar:** atualizar README, API docs ou ADR se a decisão impactar manutenção futura.
7. **Relatar:** resumir o que foi feito, arquivos alterados, testes executados e limitações abertas.

## 15. Organização recomendada do repositório

Ajustar à realidade existente, sem recriar estrutura se já houver equivalente:

```text
project/
├── AGENTS.md
├── SPEC.md
├── MCP.md
├── TECHNICAL_RESOURCES.md
├── pyproject.toml
├── metrics/metric_catalog.yml
├── sql/
├── dbt/
├── powerbi/
├── frontend/STACK.md
├── scripts/validate_metric_catalog.py
├── opencode.jsonc
├── README.md
├── backend/
│   ├── app/
│   │   ├── api/v1/
│   │   ├── core/
│   │   ├── integrations/mercadolivre/
│   │   ├── imports/
│   │   │   ├── parsers/
│   │   │   ├── mappers/
│   │   │   ├── validators/
│   │   │   └── staging/
│   │   ├── pipelines/
│   │   │   ├── bronze/
│   │   │   ├── silver/
│   │   │   ├── gold/
│   │   │   └── contracts/
│   │   ├── advertising/
│   │   │   ├── budgets/
│   │   │   ├── metrics/
│   │   │   └── attribution/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── repositories/
│   │   ├── services/
│   │   ├── mcp_server/
│   │   │   ├── tools/
│   │   │   ├── resources/
│   │   │   ├── prompts/
│   │   │   └── auth.py
│   │   ├── integrations/erp/
│   │   ├── workers/
│   │   └── main.py
│   ├── alembic/
│   └── tests/
├── frontend/
│   ├── contracts/          # tipos e schemas Zod dos payloads (usados por src/)
│   └── STACK.md
├── src/                    # app em uso (Vite + React; ver docs/adr/0012)
│   ├── app/ api/ design-system/ features/ lib/
├── infra/
│   └── docker-compose.yml
└── docs/
    ├── adr/
    └── api/
```

## 16. Primeira tarefa recomendada para o agente

Não começar criando todos os módulos, dashboards e modelos preditivos.

Primeiro executar uma **Fase 0 de descoberta e prova de importação sem vínculo**:

1. Inspecionar o repositório e identificar o que já existe.
2. Validar configuração OpenCode + Context7.
3. Definir o modelo de workspace, perfil local, origem de dados, lote e proveniência.
4. Criar fixtures sintéticas CSV/XLSX/PDF digital tabular e um relatório matricial semelhante ao PDF de referência para pedidos, itens, produtos, pagamentos, custos e Ads.
5. Definir contratos de datasets, colunas canônicas, grão, chaves, validações e camadas Bronze/Silver/Gold.
6. Implementar uma prova vertical offline: criar perfil local, pré-visualizar arquivo/tabela, mapear colunas, normalizar formato largo para longo, validar em staging, confirmar importação e consultar os dados normalizados sem OAuth.
7. Testar idempotência, relações por IDs, reconciliação de totais, relatório de erros e garantia de que a fonte não é alterada e nenhuma chamada externa é feita.
8. Modelar uma campanha com pelo menos três anúncios e demonstrar alocação de verba, subalocação, gasto agregado, custo não alocado e proteção contra dupla contagem.
9. Validar o catálogo `metrics/metric_catalog.yml`, o SQL de exemplo e os DAX de referência; provar que valores do mesmo fixture coincidem para as métricas comparáveis.
10. Implementar um contrato de consulta comum para KPI, tabela, gráfico, drill-down e exportação, incluindo filtros, grão, moeda, freshness, cobertura e lineage.
9. Em trilha separada, validar configuração OAuth, `/users/me`, anúncios, pedidos e envios para a futura integração opcional.
10. Apresentar resultados, testes e limitações antes de avançar.
11. Demonstrar ao menos uma análise descritiva, exploratória, diagnóstica e preditiva quando houver histórico sintético adequado; a previsão deve exibir insuficiência quando não cumprir os critérios.
12. Demonstrar complementação manual aprovada para COGS/tributo/vínculo e comprovar que os resultados recalculados preservam o valor original, histórico e lineage.

**Não iniciar previsões, curva ABC ou dashboards complexos antes de provar a importação, a integridade dos relacionamentos e a cobertura dos dados. O modo sem vínculo é obrigatório; OAuth é opcional.**

## 17. Paridade Cargoos/AdMan a partir de planilhas (guia operacional)

Objetivo: entregar a inteligência financeira interna que Cargoos e AdMan oferecem (DRE/lucro real, performance de Ads, saúde de anúncios, simulador de preço, curva ABC) usando apenas planilhas do Mercado Livre. O passo a passo e os prompts prontos estão em `docs/OPENCODE_PLAYBOOK.md`.

Regras adicionais obrigatórias:

1. **Amostra antes do parser.** Ler `samples/README.md` e a amostra anonimizada do relatório; nunca inventar nome de coluna. Registrar o contrato em `docs/contracts/<dataset>.md` (grão, chave, aliases, moeda, nulos, reconciliação).
2. **Uma capacidade por entrega.** Não pedir "o sistema completo"; cada fase tem contrato de dados, regra de cálculo e critério de aceite verificável.
3. **Stack do repositório.** Polars/DuckDB para tabular (não Pandas), FastAPI + Pydantic, React/TS + design system + ECharts, SQLite local no perfil local e PostgreSQL + Alembic no perfil hospedado (ADR 0002). Não introduzir segunda stack de aplicação sem ADR medido; plataforma de deploy (CDN, container, nuvem) é adaptador e não é segunda stack.
4. **Vendas:** preservar todos os status; cancelado/devolvido/reembolsado não é receita líquida; tarifa, frete, imposto, desconto e CMV são componentes separados.
5. **Ads:** grão nativo declarado (campanha/grupo/anúncio); janela e regra de atribuição por fato; TACOS usa receita total do mesmo perfil/período/moeda; gasto de campanha nunca é copiado para anúncio; resíduo não alocado permanece visível.
6. **Saúde do anúncio:** semáforo Saudável/Em Risco/Prejuízo/Indeterminado só quando os componentes existirem; sem CMV/tarifa/frete, o estado é indeterminado com motivo.
7. **Preço:** tarifa versionada por faixa/modalidade/site com vigência; preço mínimo e preço-alvo são cenários, nunca realizado; não sobrescrever histórico de tarifa.
8. **Estoque:** snapshot não é soma; cobertura em dias exige janela de vendas declarada; sem histórico, `insufficient_history`.
9. **Limite de fonte:** não prometer concorrência, Buy Box, visitas em tempo real ou leilão; responder `unavailable` com o motivo.
10. **Privacidade:** `samples/` contém dados do vendedor, não versionar (exceto o README) e não enviar a serviço externo.

## 18. Referências de produto salvas + regras permanentes de dados e visualização

**Salvo:** 9 imagens anexadas pelo usuário em `docs/references/product-images/`; índice em `docs/references/product-reference-images.md`; **regras permanentes em `docs/references/PRODUCT_DATA_GUIDELINES.md`.**

**O modelo não suporta leitura de imagens.** Não afirmar que o conteúdo visual foi visto, OCR, transcrito ou extraído. Capacidades referidas: **Dashboard completo com pedidos; Visitas e vendas; Produtos, estoque e fornecedores; Calculadoras; Publicidade com lucro por campanha; DRE e relatórios financeiros; Pesquisa de EAN em lote.** Implementar somente capacidades verificadas; `unavailable`, `partial`, `estimated`, `unavailable_components`, `coverage`, `data_as_of`, `calculated_at`, `lineage`; nada inventado.

**Para todo desenvolvimento:**

- **Paginação:** server-side, `page`, `page_size`, `total`, `filtered_total`, `has_more`, `next_cursor`, `tie_breaker`, `sort`, `filters`; `page_size` com teto; sem carregar 10k+ no browser; `query key` completa.
- **Tratamento:** `Bronze` original imutável; `Silver/Gold`; `Decimal`, `no float`, `no null→0`, `no num→0`, `no fillna(0)`, `no arbitrary SQL`, `no fan-out`, `no title join`, `no duplicate`, `no external write`; `source`, `source_row`, `mapping_version`, `import_batch`, `data_source`, `workspace`, `profile`, `origin`, `currency`, `period`, `timezone`, `grain`, `status`, `metric_catalog`, `analysis_run`, `fingerprint`, `reconciliation`.
- **Visualização:** métrica + período + unidade + moeda + origem + cobertura; `bar`, `line`, `waterfall`, `funnel`, `histogram`, `pareto`, `scatter`, `ranking` quando adequado; **pizza não para categorias não exclusivas**; gráfico só apresenta; tabela/alternativa; `unavailable`, `partial`, `estimated`; `formatMoney`, `formatPercent`, `Decimal`; `ECharts` recebe dados prontos.
- **Calculadoras/produto:** `Cargoos`-style análise completa com `preço`, `CMV`, `taxas`, `frete`, `imposto`, `Ads`, `visitas`, `conversão`, `margem`, `lucro`, `ponto de equilíbrio`; `Decimal`, `estimated`, `unavailable`. **Implementado:** `backend/app/analytics/product_calculator.py` + `POST /api/v1/company/pricing/product-calculator` + `src/features/calculator/CalculatorView.tsx`; capturas em `docs/references/cargoos-calculator/` e transcrição em `docs/references/cargoos-calculator.md`. Frete/armazenagem/coleta são informados pelo usuário; vazio = `unavailable`, nunca zero; comissão/imposto são premissas editáveis. **Taxas por categoria:** ver `docs/references/ml-category-fees.md` (Clássico 10–14%, Premium 15–19% por categoria; regra por logística abaixo de R$ 79 desde 02/03/2026). A taxa exata da categoria é **derivada das planilhas** (`sale_fee` por moeda × categoria × tipo × faixa de preço) via `GET /api/v1/company/pricing/category-fees`; nunca presumir tabela oficial. Imagens de referência incorporadas em `docs/references/PRODUCT_DATA_GUIDELINES.md` §7.
- **Ads por campanha:** `contribution_after_ads`, `ACOS`, `TACOS`, `ROAS`, `CPC`, `CVR`, `CTR`, `break_even`, `metric_grain`, `ad_cost_allocation`, `origin`; **gasto de campanha não é rateado silenciosamente**; residual `unallocated`.
- **Estoque/fornecedores:** `inventory_quantity`, `inventory_coverage_days`, `seller_shipping`, `supplier`; `snapshot`, `valid_from`, `origin`; `unavailable`, `insufficient_history`.
- **EAN em lote:** `EAN`, `GTIN`, `SKU`, `listing_id`, `order_id`; **não vincular por título**; `sku_listing_relationship`, `source_row`, `duplicates`, `unmatched`, `pending`.
- **DRE:** `order`, `sku`, `profile`, `period`, `currency`, `gross`, `net`, `sale_fee`, `shipping`, `tax`, `COGS`, `refund`, `contribution_before_ads`, `ads_spend`, `contribution_after_ads`, `operating_profit`, `company_profit`, `cash`, `settlement`, `caixa realizado`.
- **Validações obrigatórias** antes de concluir qualquer tarefa + `tests`, `ruff`, `typecheck`, `lint`, `validate_metric_catalog`, `validate_analysis_catalog`, `validate_dax_contract`, `reference fixture`, `Playwright` para UI.
