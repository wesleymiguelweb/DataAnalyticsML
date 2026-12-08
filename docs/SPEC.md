# SPEC.md — Plataforma de Gestão, Performance e Inteligência Financeira para Mercado Livre

**Status:** especificação inicial orientada à implementação  
**Produto:** ferramenta de análise e gestão para vendedores do Mercado Livre  
**Idioma da interface inicial:** português (Brasil), com arquitetura preparada para outros sites, idiomas e moedas  
**Princípio central:** todos os indicadores devem ser rastreáveis até os dados de origem e devem distinguir valores reais, estimados e indisponíveis.

---

## 1. Visão do produto

Construir uma aplicação que transforme dados operacionais, comerciais, financeiros, logísticos e publicitários do Mercado Livre em uma visão gerencial confiável. O produto deve oferecer dois modos equivalentes de entrada de dados: (1) conexão opcional de conta via OAuth, em modo somente leitura por padrão; e (2) operação sem vínculo com a conta, por importação de arquivos e planilhas exportadas pelo usuário. Os dois caminhos devem alimentar o mesmo modelo analítico normalizado.

A aplicação deve permitir ao vendedor responder, com filtros e detalhamento:

1. Quanto vendi, quanto efetivamente recebi e quanto cada venda contribuiu para o resultado?
2. Quais produtos, anúncios, categorias e campanhas geram mais receita e contribuição?
3. Quais produtos vendem muito, mas deixam pouca margem?
4. Quanto pago em tarifas, frete, impostos estimados, publicidade, devoluções e outros custos variáveis?
5. Onde existem quedas de conversão, ruptura de estoque, mudanças de preço ou anomalias?
6. Quais ações devem ser priorizadas para melhorar margem, giro, conversão e resultado financeiro?

O sistema não deve ser apenas um painel de gráficos. Deve funcionar como uma camada de gestão: integrar dados, relacioná-los, calcular indicadores de forma consistente, permitir auditoria e apresentar informações que apoiem decisões. Deve incluir um módulo de rentabilidade por SKU, gestão de publicidade e orçamento, catálogo, estoque, precificação e descontos, alertas, benchmark de mercado, integrações ERP e um servidor MCP controlado para que o vendedor consulte os dados autorizados de todas as suas contas por meio de assistentes de IA.

### 1.1 Resultado de produto e capacidades prioritárias

A proposta de valor deve ser entendida como um ciclo operacional: detectar oportunidade ou risco, quantificar o impacto, explicar evidências e lacunas, orientar uma ação e acompanhar seu resultado. A referência de capacidades inclui dashboard, visitas e vendas, produtos/estoque/fornecedores, calculadoras, contribuição por campanha e DRE/relatórios financeiros. A paridade é uma meta de produto; não deve ser descrita como entregue enquanto cada jornada não cumprir seus critérios de aceite.

Priorizar as decisões que ajudam o vendedor a identificar contribuição negativa por SKU/campanha, conversão abaixo do esperado, ruptura/excesso de estoque e preço/promoção incompatíveis com sua meta. Cada decisão depende de dados compatíveis e deve exibir período, moeda, fonte, cobertura e premissas. A ordem de entrega e os critérios de aceite estão em [`docs/PRODUCT_VALUE_PLAN.md`](./PRODUCT_VALUE_PLAN.md); o estado observado do código permanece em [`docs/PROJECT_ASSESSMENT.md`](./PROJECT_ASSESSMENT.md).

## 2. Objetivos e limites

### 2.1 Objetivos

- Oferecer conexão opcional de diferentes vendedores por OAuth, sem exigir compartilhamento de senha.
- Oferecer modo independente de conta, sem OAuth e sem chamadas à conta Mercado Livre, permitindo importar bases e planilhas exportadas.
- Suportar várias contas conectadas e vários conjuntos de dados importados no mesmo workspace, mantendo suas origens separadas.
- Preparar o modelo de dados para diferentes sites, países, moedas e fusos horários.
- Sincronizar anúncios, catálogo, pedidos, itens vendidos, envios, visitas e dados de Product Ads quando disponíveis para a conta.
- Permitir cadastro e histórico de custo de aquisição (COGS), alíquotas tributárias e custos adicionais que não estejam disponíveis por API.
- Produzir cálculos financeiros auditáveis por pedido, item, SKU, anúncio, campanha e período.
- Oferecer dashboards, tabelas relacionais, filtros combináveis, drill-down e exportação.
- Oferecer um pipeline de dados capaz de receber bases sem tratamento, reconhecer layouts tabulares/matriciais, padronizar campos, validar dados, criar relacionamentos, calcular métricas e publicar modelos analíticos.
- Gerenciar envelopes financeiros de publicidade, planos de orçamento e alocações para múltiplas campanhas, grupos e anúncios, separando verba planejada, verba comprometida, gasto efetivo e receita atribuída.
- Oferecer rentabilidade por SKU com recálculo contínuo após novas vendas, custos, tarifas, devoluções, dados de Ads ou alterações de premissas; exibir frescor e cobertura de cada resultado.
- Diagnosticar anúncios, grupos e campanhas cuja contribuição pós-publicidade seja negativa ou inferior à meta.
- Gerenciar catálogo, estoque, duração de estoque, precificação, descontos e alertas operacionais/financeiros.
- Comparar ACOS, TACOS e CPC com benchmarks cuja origem, amostra, categoria, período e método sejam verificáveis; não fabricar referências ausentes.
- Integrar mais de uma conta Mercado Livre por vendedor/workspace e oferecer conectores de ERP desacoplados, prioritariamente somente leitura.
- Expor dados autorizados por um servidor MCP próprio, permitindo consultas consolidadas e filtradas entre as contas autorizadas do vendedor.
- Exportar análises e dados detalhados com filtros, fórmulas, dicionário, cobertura, proveniência e totais de reconciliação.
- Suportar volume inicial de pelo menos 10.000 anúncios/SKUs, com paginação no servidor e agregações no banco.
- Permitir execução local no ambiente de desenvolvimento e implantação hospedada no futuro sem reescrever o domínio da aplicação.

### 2.2 Fora do escopo do MVP

- Contabilidade fiscal oficial, apuração tributária ou substituição de ERP/contador.
- Garantia de lucro líquido contábil a partir apenas dos dados do Mercado Livre.
- Alteração automática de preços, estoque, anúncios ou campanhas sem aprovação humana.
- Promessas de previsão precisa de demanda antes de existir histórico confiável e validação retrospectiva.
- Integração completa com todos os serviços do ecossistema Mercado Livre/Mercado Pago na primeira entrega.

A interface deve chamar o resultado financeiro calculado de **margem de contribuição** ou **resultado estimado**, conforme a cobertura dos dados. Não rotular como “lucro líquido” sem que custos fixos, despesas operacionais, encargos e demais componentes contábeis estejam efetivamente modelados.

## 3. Princípios de produto e de engenharia

1. **Dois modos desde o início:** dados podem entrar por conta conectada ou por importação manual. Nenhum dos modos deve ser obrigatório para usar o núcleo analítico.
2. **Isolamento por workspace e origem:** cada registro deve pertencer a um workspace e a uma origem identificável. `marketplace_account_id` é obrigatório apenas para dados obtidos por OAuth e fica nulo nos dados importados sem vínculo.
3. **Fonte da verdade:** preservar valores originais da API ou do arquivo importado, com origem, data de captura, versão do mapeamento e rastreabilidade.
4. **Sem números inventados:** ausência de custo, imposto, frete ou métrica não pode ser convertida silenciosamente em zero.
5. **Real versus estimado:** cada métrica precisa informar sua origem, período, moeda, método e nível de confiança/cobertura.
6. **Idempotência:** reprocessar o mesmo pedido, evento ou arquivo não pode duplicar vendas ou despesas.
7. **Histórico:** custo, preço, imposto e configuração devem ter vigência temporal sempre que puderem mudar.
8. **Separação de responsabilidades:** API externa, importação/normalização, domínio financeiro, analytics e interface não devem ficar acoplados.
9. **Evolução incremental:** primeiro provar ingestão, relacionamentos e reconciliação; depois ampliar análises; por último introduzir modelos preditivos.
10. **Documentação atual:** endpoints e campos do Mercado Livre devem ser confirmados na documentação oficial antes de cada implementação. Não copiar exemplos antigos sem validar se continuam suportados.
11. **Decisões explicáveis:** o usuário deve conseguir abrir um indicador e ver quais registros, lançamentos e premissas formaram o valor.

### 3.1 Contrato de acurácia independente da origem (obrigatório)

A precisão do motor analítico não pode depender da conexão OAuth. API, CSV, XLSX, ERP e preenchimento manual são adaptadores de entrada; depois da normalização, todos devem alimentar o mesmo domínio, fatos, dimensões, catálogo de métricas e serviços de análise.

**O que o sistema deve garantir tecnicamente**

- Para a mesma entrada canônica, versões de mapeamento, fatos/dimensões, filtros, moeda, timezone, período, grão e versão de fórmula, os resultados devem ser determinísticos e iguais, qualquer que seja o adaptador de origem.
- Toda métrica publicada deve ter definição única e versionada, cálculo Decimal/NUMERIC quando monetário, grão compatível, política de agregação, linhagem e status de cobertura.
- Não transformar ausência em zero; não inferir relações ambíguas; não dividir métricas agregadas por período em dias ou anúncios sem informação temporal/fato nativo ou rateio explicitamente aprovado.
- Não publicar um lote com erro crítico de chaves, fan-out, moeda, período ou reconciliação sem resolução ou aprovação documentada.
- Reconciliar totais de origem e destino por controles, declarando tolerância e explicando diferenças de arredondamento, janela de atribuição e escopo.
- KPI, gráfico, tabela, drill-down, alerta, MCP e exportação devem consumir a mesma consulta semântica para filtros equivalentes.

**Limite de precisão factual:** não é tecnicamente possível prometer 100% de verdade se a fonte tiver erros, omitir campos ou não possuir granularidade. O produto deve perseguir 100% de determinismo e cobertura de linhagem para os resultados publicados, e declarar explicitamente a completude factual de cada métrica. Um valor manual aprovado complementa uma lacuna; não prova automaticamente que o dado original da plataforma estava correto.

**Estados independentes**

- `value_origin`: `api`, `imported`, `manual`, `derived`, `estimated`.
- `validation_status`: `valid`, `warning`, `invalid`, `unresolved`.
- `coverage_status`: `complete_actual`, `partial_actual`, `manual_completed`, `estimated`, `unavailable`.
- `freshness_status`: `fresh`, `stale`, `unknown`.

A cobertura é calculada pelos componentes exigidos pela fórmula e pelas entidades elegíveis. Não usar uma média genérica de células preenchidas para declarar uma margem completa.

### 3.2 Estabilidade do modelo e variação temporal

O modelo lógico canônico deve ser comum aos modos API, planilha e ERP, mas não se deve presumir que todos os vendedores tenham os mesmos atributos, IDs, permissões ou recursos de origem. Dimensões e relacionamentos podem mudar com vigência: anúncio pode trocar de campanha/grupo, SKU pode ser associado a outro produto, custos e alíquotas mudam e categorias/preços podem ser atualizados. Usar `valid_from`/`valid_to`, snapshots e versões de esquema/mapeamento quando necessário.

A alteração do período selecionado deve filtrar os fatos correspondentes, não modificar a fórmula ou redefinir o grão do fato. Se a origem só fornecer um total do período, manter `period_start`/`period_end` e seu grão de período; nunca inventar fatos diários.

## 4. Usuários, workspaces e contas

### 4.1 Conceitos

- **Usuário da aplicação:** pessoa que acessa o sistema.
- **Workspace:** ambiente de gestão, que pode conter uma ou mais contas do Mercado Livre.
- **Conta conectada (seller account):** autorização OAuth de um vendedor para determinado site/conta.
- **Site:** mercado regional do Mercado Livre, identificado por código de site (por exemplo, MLB). O site determina moeda, regras e particularidades da API.
- **Produto interno:** cadastro unificado mantido pelo sistema, quando o vendedor deseja agrupar variações ou anúncios diferentes.
- **Anúncio/listing:** publicação externa no Mercado Livre, identificada pelo ID do item.
- **SKU:** identificador operacional do vendedor. Não presumir que SKU, produto de catálogo e ID do anúncio sejam a mesma coisa.

### 4.2 Regras para contas conectadas

- A conta deve ser identificada pela resposta autenticada de `/users/me`, não por um seller ID digitado livremente como forma de autenticação.
- Todo dado obtido por API deve carregar `workspace_id`, `profile_id`, `marketplace_account_id` e identificador externo. Dados importados sem vínculo devem carregar `workspace_id`, `profile_id`, `data_source_id` e `import_batch_id`, sem exigir `marketplace_account_id`.
- Criar unicidade composta para API, por exemplo `(marketplace_account_id, external_order_id)`. Para arquivos, usar `(data_source_id, dataset_type, source_key)` ou outra chave estável aprovada para aquele dataset.
- Uma conta não pode consultar dados de outra conta sem pertencer ao mesmo workspace e ter permissão explícita.
- O sistema deve permitir desconectar uma conta e eliminar ou anonimizar credenciais conforme a política de retenção.
- Nunca assumir que todos os vendedores têm os mesmos módulos, endpoints, permissões ou dados históricos disponíveis.

### 4.3 Modos de operação e ingestão de dados

O sistema deve apresentar a escolha de modo na criação do ambiente de trabalho e permitir adicionar outras origens posteriormente.

**Modo A — Conta conectada (opcional)**
- O usuário autoriza uma conta pelo OAuth oficial.
- A integração será somente leitura por padrão. O produto não pode alterar preço, estoque, anúncios, pedidos, campanhas ou configurações da conta.
- Qualquer futura capacidade de escrita deve ser um módulo separado, explicitamente opt-in, com permissões mínimas, confirmação humana e auditoria. Não faz parte do MVP.

**Modo B — Planilhas e bases importadas (sem vínculo)**
- Não solicitar login, senha, token, autorização OAuth ou permissão de acesso ao Mercado Livre.
- Não chamar endpoints do Mercado Livre e não tentar identificar ou acessar a conta do vendedor automaticamente.
- O usuário fornece arquivos exportados e seleciona a qual perfil operacional local pertencem. Esse perfil é apenas uma referência interna do workspace; não comprova identidade nem cria conexão com o seller.
- O sistema trabalha sobre uma cópia interna dos dados importados. Nunca editar, sobrescrever, mover ou enviar alterações de volta ao arquivo original ou à conta Mercado Livre.
- O modo deve funcionar mesmo que nenhuma conta esteja conectada e nenhum seller ID tenha sido informado.
- A disponibilidade de indicadores depende dos campos existentes nos arquivos. Não preencher lacunas com estimativas silenciosas nem declarar que um dado foi obtido diretamente do Mercado Livre.

**Modelo comum:** os dois modos devem converter os dados para entidades normalizadas compartilhadas. Toda consulta analítica precisa funcionar por workspace, perfil operacional, origem e período, sem depender de OAuth.

### 4.4 Perfis operacionais locais e origens de dados

- `marketplace_accounts` representa exclusivamente uma conexão OAuth real.
- `marketplace_profiles` representa um contexto operacional local, que pode ser criado pelo usuário no modo sem vínculo. Campos sugeridos: `id`, `workspace_id`, `display_name`, `site_id` opcional, `currency`, `timezone`, `seller_reference` opcional e `connection_status` (`not_connected`, `connected`). `seller_reference` é metadado informado pelo usuário e nunca autenticação.
- `data_sources` identifica a origem: `marketplace_api`, `csv_import`, `xlsx_import` ou `manual_entry`. Deve registrar `workspace_id`, `profile_id`, `marketplace_account_id` opcional, nome, tipo, hash do arquivo quando aplicável, data de captura e estado.
- Um perfil local pode existir sem `marketplace_account_id`. Uma conexão OAuth pode ser associada a um perfil após confirmação explícita do usuário, mas o sistema não deve fundir históricos automaticamente.
- Não combinar dados de origens diferentes por coincidência de SKU, título ou data. A associação entre origens deve ser explícita e auditável.

## 5. Arquitetura proposta

> **Estado:** as seções 5.1 e 5.2 descrevem o perfil **hospedado/alvo**. O perfil padrão segue a ADR 0002: SQLite versionado em `data/sqlite/app.db`, frontend Vite + React, ECharts e cache em SQLite — sem Docker ou Recharts na entrega local (o roteamento por endereço foi adotado na ADR 0012).

### 5.1 Visão em camadas

```text
Frontend React + TypeScript
        |
        v
API de aplicação — FastAPI
        |
        +---- Autenticação/autorização do workspace
        +---- Centro de importação CSV/XLSX (sem OAuth)
        +---- Adaptador Mercado Livre API (opcional, OAuth)
        +---- Serviços de domínio e cálculos financeiros
        +---- Consultas analíticas, filtros e exportações
        +---- Camada semântica única de métricas
        +---- Servidor MCP (tools/resources/prompts) com autorização do vendedor
        +---- Adaptadores ERP (opcionais, somente leitura no início)
        |
        v
SQLite local (padrão) / PostgreSQL + Workers + Redis (hospedado)
    ^                    ^
    |                    +---- Parser, validação e normalização de arquivos
    +---- Modelo analítico comum
    ^
    +---- API Mercado Livre (somente quando o usuário conectar uma conta)
```

### 5.2 Stack recomendada

| Camada | Tecnologia recomendada | Responsabilidade |
|---|---|---|
| Frontend | React + TypeScript + Vite | Interface, dashboards, filtros e tabelas |
| Roteamento | React Router (endereço por tela, código dividido por rota; ADR 0012) | Navegação por módulos |
| Dados no frontend | TanStack Query | Cache, estados de carregamento e atualização de consultas |
| Tabelas | TanStack Table | Tabelas com paginação, ordenação e filtros no servidor |
| Gráficos | Apache ECharts (implementado) | Séries temporais, barras, dispersão e funis |
| Backend | Python + FastAPI | API, autenticação, regras e orquestração |
| Validação | Pydantic | Contratos de entrada e saída |
| Persistência | SQLite versionado (padrão) / PostgreSQL (hospedado) | Dados relacionais, transações e agregações |
| ORM e migrações | SQLAlchemy 2 + Alembic | Persistência e evolução do esquema |
| Cliente HTTP | HTTPX | Integração com API externa |
| Tarefas assíncronas | Celery + Redis (ou alternativa equivalente validada) | Sincronizações, webhooks e cálculos demorados |
| Processamento tabular | Polars (preferencialmente Lazy API) | Leitura, limpeza, transformação, unpivot/pivot e agregações em lote; usar streaming quando suportado |
| SQL analítico local | DuckDB | Inspecionar e consultar CSV/Parquet/Arrow e conjuntos intermediários sem carregar tudo em memória |
| Interoperabilidade | PyArrow + Parquet | Formato colunar intermediário, eficiente para staging e reprocessamento |
| Leitura Excel | openpyxl + fastexcel quando compatível | Descobrir abas, Tabelas nomeadas, intervalos e valores das células; não executar macros |
| Leitura de PDF tabular | pdfplumber | Extrair tabelas de PDFs digitais; toda extração deve passar por pré-visualização e validação humana |
| Qualidade de dados | Pandera (backend Polars) + Pydantic | Validar esquemas, tipos, regras entre colunas e contratos de API |
| Transformações analíticas | dbt Core + adaptador PostgreSQL (fase 2) | Modelos SQL modulares, dependências, testes de dados e documentação/linhagem; não obrigatório na primeira prova vertical |
| Camada semântica | `metrics/metric_catalog.yml` + serviços de domínio | Definição única e versionada de fórmulas, unidades, grão, agregação e cobertura para todas as telas/APIs/MCP/exports |
| SQL de consulta | PostgreSQL + SQLAlchemy 2 + DuckDB | PostgreSQL para persistência/transações; DuckDB para profiling e analytics local sobre arquivos |
| Qualidade analítica | Pandera + dbt data tests + Hypothesis | Contratos, integridade referencial, propriedades matemáticas e prevenção de regressões |
| Visualização | Apache ECharts + TanStack Query/Table/Virtual | Gráficos interativos, filtros/cache, tabelas server-side e virtualização |
| Precisão no frontend | Decimal strings na API + `decimal.js` apenas quando necessário | Evitar perda de precisão monetária e impedir cálculos independentes em componentes |
| Observabilidade | OpenTelemetry + backend OTLP; Prometheus/Grafana opcional | Traces, métricas e correlação de API, banco, workers e pipeline |
| Interoperabilidade BI | Exportador Power BI/DAX (opcional) | Gerar modelo tabular, relacionamentos e medidas a partir do catálogo semântico |
| Análise estatística | NumPy/SciPy e scikit-learn quando necessário | Estatística e previsões; não usar `float` para cálculos monetários |
| Testes | Pytest + testes TypeScript + Playwright | Unidade, integração e ponta a ponta |
| Ambiente local | Dois processos locais (uvicorn + Vite); Docker Compose no perfil hospedado | PostgreSQL, Redis e serviços de desenvolvimento |

A escolha final de bibliotecas deve ser confirmada com Context7 e documentação oficial no momento da implementação. Evitar adicionar dependências se a funcionalidade puder ser entregue com a stack já instalada.

### 5.3 Local-first e hospedagem

O núcleo deve ser independente do ambiente de execução. A aplicação deve poder funcionar localmente e em hospedagem. O modo de planilhas precisa ser plenamente utilizável sem configurar credenciais do Mercado Livre, callback público ou OAuth. A conexão de conta é uma capacidade opcional, não pré-requisito para iniciar o workspace.

Há uma diferença operacional importante:

- **Modo local:** importar CSV/XLSX sem internet ou credenciais externas; executar análises sobre os dados locais. Sincronizações por polling só existem se houver conta conectada. Webhooks públicos exigem endpoint alcançável pelo Mercado Livre.
- **Modo hospedado:** disponibilizar armazenamento privado de arquivos, callback OAuth opcional, endpoint HTTPS de notificações e workers para importação/sincronização.
- O modo por arquivos não pode falhar nem exibir bloqueios por ausência de configuração OAuth.

### 5.4 Pipeline de dados e camadas analíticas (obrigatório)

O pipeline deve transformar fontes heterogêneas e frequentemente sem tratamento em dados confiáveis. Não assumir que o usuário entregará uma planilha limpa, normalizada ou com nomes padronizados.

**Arquitetura Bronze / Silver / Gold**

| Camada | Alvo físico lógico | Responsabilidade | Regra de mutabilidade |
|---|---|---|---|
| Bronze | `raw_files`, `raw_sheets`, `raw_rows` / payloads originais | Preservar exatamente o arquivo, aba/tabela, colunas e valores recebidos, com hash e localização de origem | Imutável; nova importação gera novo lote/versão |
| Silver | `stg_*`, `int_*` e entidades normalizadas | Corrigir tipos, padronizar datas/moedas, limpar espaços, normalizar chaves, resolver duplicidades e relacionar entidades | Reprocessável e versionada, sem alterar Bronze |
| Gold | `dim_*`, `fact_*`, `mart_*` e views analíticas | Fatos e dimensões prontos para consultas, KPIs, orçamento e dashboards | Recalculável a partir da Silver, com versão de regra |

**Pipeline obrigatório, com etapas auditáveis**

1. **Descoberta/profiling:** identificar arquivo, abas, Tabelas nomeadas do Excel, cabeçalho, tipos prováveis, linhas/colunas vazias, datas em colunas, colunas de total, valores mesclados e formato largo ou longo.
2. **Ingestão Bronze:** guardar cópia imutável ou referência privada ao arquivo, hash SHA-256, tamanho, origem, usuário, data, perfil, lote e metadados de extração.
3. **Mapeamento:** sugerir sinônimos de colunas (ex.: `Custo`, `Gasto`, `Investimento` -> `ad_spend`), mas exigir confirmação quando houver ambiguidade, grão incompatível ou unidade desconhecida. Salvar versão do mapeamento.
4. **Parsing e padronização:** converter decimal brasileiro (`R$ 1.234,56`), porcentagens, números, datas, fuso horário, moeda e campos vazios segundo opções explícitas do lote. Preservar texto original e valor parseado.
5. **Reestruturação:** converter relatórios matriciais (datas em colunas e métricas em linhas) para formato longo/fato diário; separar linhas de total/resumo das linhas de observação para impedir dupla contagem.
6. **Validação estrutural e semântica:** aplicar contratos de dataset, tipos, chaves, regras entre colunas, faixas plausíveis, unicidade, integridade referencial e reconciliações matemáticas.
7. **Deduplicação e relacionamentos:** usar IDs estáveis e chaves compostas aprovadas; resolver associações pedido-item-anúncio-SKU-campanha-grupo; enviar ambiguidades para fila de resolução manual.
8. **Transformações Silver:** normalizar entidades, padronizar nomes/categorias/status, gerar chaves internas, registrar qualidade e conservar origem/linha original.
9. **Transformações Gold:** materializar fatos e dimensões com grão explícito; calcular indicadores derivados por fórmulas versionadas e construir agregações para período, campanha, anúncio e produto.
10. **Reconciliação e publicação:** comparar totais de origem e destino, emitir diferenças, publicar apenas lotes aprovados e atualizar dashboards/consultas.
11. **Observabilidade e reprocessamento:** guardar duração, contagens, erros, avisos, métricas de qualidade, versões de parser/mapeamento/fórmulas e dependências; permitir reprocessar sem duplicar ou perder histórico.

**Alvos de dados analíticos mínimos**

- Dimensões: `dim_date`, `dim_profile`, `dim_source`, `dim_product`, `dim_listing`, `dim_campaign`, `dim_ad_group`, `dim_currency`.
- Fatos: `fact_order`, `fact_order_item`, `fact_payment`, `fact_financial_entry`, `fact_ad_campaign_daily`, `fact_ad_group_daily`, `fact_ad_daily` (somente quando existir fonte no nível anúncio), `fact_visits_daily`, `fact_inventory_snapshot`, `fact_budget_allocation_daily`.
- Modelos de negócio: `mart_sales`, `mart_product_profitability`, `mart_campaign_performance`, `mart_ad_group_performance`, `mart_ad_performance`, `mart_budget_pacing`, `mart_financial_reconciliation`.
- Controle do pipeline: `pipeline_runs`, `pipeline_steps`, `dataset_contracts`, `column_mapping_versions`, `data_quality_issues`, `relationship_resolution_events`.

**Relações e regras matemáticas**

- Declarar o grão de cada dataset antes de juntar tabelas: uma linha por pedido, por item do pedido, por pagamento, por lançamento, por campanha/dia, por grupo/dia ou por anúncio/dia. Não fazer join entre fatos de grãos diferentes sem agregação prévia; isso multiplica valores e cria dupla contagem.
- Usar IDs de negócio preferencialmente. SKU não é chave universal e pode ser reutilizado, estar vazio ou mudar. Guardar relações com vigência quando um anúncio troca de campanha ou SKU.
- Toda coluna derivada deve registrar nome da regra, fórmula, versão, campos de entrada e estado (`real`, `derived`, `estimated`, `unavailable`).
- Somar componentes aditivos (cliques, impressões, custo, unidades, receita) antes de calcular razões. Não tirar média simples de CTR, CPC, ACOS, ROAS, conversão ou CPA diário para criar um total do período.
- Calcular percentuais em cima dos totais compatíveis: CTR = soma(cliques)/soma(impressões); CPC = soma(gasto)/soma(cliques); ACOS = soma(gasto)/soma(receita atribuída); ROAS = soma(receita atribuída)/soma(gasto).
- Manter definições distintas para conversão por visita, conversão por clique, pedidos por clique e unidades por clique. Não converter unidade vendida em pedido nem clique em visita.
- Não aceitar uma linha `Total do período` como outro dia. Ela deve ser tratada como controle de reconciliação; comparar o total com a soma dos dias e registrar diferença.
- Não converter ausência em zero. Zero explícito é dado; nulo/ausente é falta de informação.

**DAX e camada semântica**

DAX não deve ser dependência do backend FastAPI. É uma linguagem de fórmulas para modelos semânticos Power BI/Analysis Services. O produto terá uma camada semântica própria e única, com catálogo de métricas, fórmula, unidade, dimensão temporal, grão, filtros válidos, regra de agregação, origem e versão. Implementar cálculos de negócio em SQL/dbt e/ou serviços Python compartilhados, nunca duplicar uma fórmula diferente no React. Uma futura exportação/conexão Power BI poderá fornecer medidas DAX equivalentes como artefato de integração, sem tornar Power BI obrigatório para operar o produto.

**Bibliotecas recomendadas por função**

- `polars`: parser e transformações tabulares; preferir Lazy API para otimização e processamentos maiores.
- `duckdb`: consultas exploratórias e SQL sobre CSV/Parquet/Arrow na etapa de staging.
- `pyarrow`/Parquet: armazenamento intermediário colunar e troca eficiente entre componentes.
- `openpyxl`/`fastexcel`: leitura e descoberta de arquivos Excel; nenhuma macro deve ser executada.
- `pdfplumber`: extração de tabelas de PDFs digitais. PDFs escaneados exigem OCR opcional e conferência humana, não aprovação automática.
- `pandera`: contratos e validações de DataFrames; `pydantic` continua validando contratos HTTP.
- `dbt-core` + `dbt-postgres`: introduzir quando houver modelos analíticos Silver/Gold suficientes para justificar transformações SQL versionadas, testes e documentação.
- `Celery` + Redis já propostos: executar importações e etapas demoradas em background. Não adicionar Airflow/Dagster/Prefect no MVP; só reconsiderar se a operação exigir orquestração multi-pipeline mais avançada.

**Prévia local de vendas e histórico de COGS por SKU**

O fluxo de teste `POST /api/v1/imports/sku-cost-preview` recebe um arquivo de itens de venda e outro com histórico de custo unitário. Exige mapeamento confirmado de SKU, data, quantidade, valor da linha (ou preço unitário) e COGS com `valid_from`; pode validar moeda por linha quando a coluna estiver presente. O relacionamento é por SKU exato, com espaços externos aparados e comparação sensível a maiúsculas/minúsculas. Para cada item, aplica-se o último custo cuja vigência começou na data ou antes da venda. Duas entradas do mesmo SKU na mesma data tornam o histórico inválido.

O fluxo é offline, temporário, sem persistência e sem chamada à API Mercado Livre. Linhas sem SKU/custo elegível permanecem sem custo associado. Todos os status das vendas são preservados; cancelamentos/devoluções não são filtrados automaticamente. O cálculo `valor bruto das linhas - COGS` é um subtotal parcial, nunca margem ou lucro: não contempla política de devolução, liquidação, tarifas, frete, impostos ou Ads. Não pode ser publicado como `mart_product_profitability` nem alimentar recomendações financeiras completas.

### 5.5 Descoberta automática de esquema, semântica e relacionamentos (obrigatório)

A importação deve funcionar mesmo quando o vendedor entrega arquivos sem tratamento, com nomes de colunas variados, cabeçalhos deslocados, várias abas, tabelas em formato matricial ou bases misturadas. O sistema não deve apenas tentar adivinhar e gravar: deve executar descoberta, sugerir um modelo, mostrar evidências e exigir confirmação nos pontos ambíguos.

**Etapa A — Perfil estatístico e estrutural da fonte**

- Examinar nomes de abas, Tabelas nomeadas, intervalos utilizados, cabeçalhos candidatos, células mescladas, linhas vazias, totais/subtotais, fórmulas, formatos de célula e áreas desconectadas.
- Criar amostras determinísticas do início, meio e fim, além de estatísticas sobre todas as linhas quando o custo permitir. A amostra visual não substitui os controles de qualidade calculados sobre o conjunto inteiro.
- Inferir tipo físico e semântico das colunas: texto, inteiro, decimal monetário, percentual, data, timestamp, identificador, categoria, status, unidade, quantidade, moeda, chave provável, medida aditiva, medida não aditiva ou atributo descritivo.
- Detectar locale e padrões como `R$ 1.234,56`, `1.234,56`, `1,234.56`, datas `dd/mm/aaaa`, percentuais em número ou texto e valores negativos entre parênteses.
- Identificar layout `long/tidy`, `wide/matricial`, relatório de cruzamento, tabela de cadastro, fato transacional, snapshot ou demonstrativo agregado.
- Detectar colunas totalmente nulas, constantes, duplicadas, códigos com zeros à esquerda, fórmulas sem valor em cache e colunas possivelmente derivadas.
- Calcular cardinalidade, unicidade, nulos, domínios, frequência de valores, duplicidades e padrões de atualização por coluna.

**Etapa B — Mapeamento para o dicionário canônico**

- Manter dicionário extensível em português, inglês e nomes comuns de exportações de marketplace/ERP. Exemplos: `SKU`, `Código do vendedor`, `Seller SKU`; `Investimento`, `Gasto`, `Custo Ads`; `Faturamento`, `Receita`, `Vendas`.
- Sugerir mapeamento por combinação de nome, tipo, amostra, domínio dos valores, contexto da aba/tabela e relações com outros datasets. Não decidir apenas por similaridade textual.
- Atribuir confiança e evidências a cada sugestão: alta, média ou baixa. Campos financeiros, datas, IDs, quantidade e medidas de atribuição exigem confirmação quando houver mais de uma interpretação plausível.
- Diferenciar termos semanticamente próximos: valor do pedido, receita liquidada, receita atribuída a Ads, custo de Ads, custo do produto, margem, lucro, visita, clique, pedido, item vendido e unidade vendida.
- Permitir ao usuário criar aliases reutilizáveis para próximas importações e salvar `mapping_version`, perfil, origem, dataset, locale e opções de parsing.
- Nunca converter automaticamente um campo desconhecido em receita, custo ou chave de relacionamento. Campos desconhecidos permanecem disponíveis no raw/staging e aparecem como não mapeados.

**Etapa C — Inferência do grão e identificação de fatos/dimensões**

- Propor o grão por dataset: uma linha por pedido, item de pedido, lançamento financeiro, SKU, anúncio, campanha/dia, grupo/dia, anúncio/dia, estoque/SKU/data, observação de preço ou movimentação de orçamento.
- Identificar possíveis chaves primárias e compostas com testes de unicidade. Um conjunto de colunas só pode ser aceito como chave após validação no dataset inteiro.
- Classificar atributos descritivos como dimensões candidatas e valores mensuráveis como fatos/medidas candidatas. Não confundir coluna de valor com fato independente: a entidade fato é o evento mensurável em um grão declarado.
- Distinguir fatos transacionais (vendas, pagamentos, lançamentos, devoluções, gasto Ads) de snapshots (estoque/preço) e dimensões descritivas (produto, conta, categoria, anúncio, campanha, calendário).
- Detectar linhas de total, subtotal ou resumo; armazená-las como controles de reconciliação, nunca como fatos aditivos junto com as linhas detalhadas.
- Sugerir dimensões compartilhadas entre datasets e fatos separados por processo de negócio. Não achatar vendas, pagamentos, custos e Ads em uma única tabela larga que multiplique valores em joins.

**Etapa D — Inferência e validação de relacionamentos**

- Detectar candidatos a chave estrangeira por nomes, domínios, taxas de correspondência, unicidade e compatibilidade de tipos.
- Classificar cardinalidade provável: 1:1, 1:N ou N:N; registrar taxa de correspondência, órfãos, duplicidades e colisões.
- Relacionar por identificadores estáveis: order_id, order_item_id, payment_id, shipment_id, listing/item_id, seller_sku, campaign_id, ad_group_id, product_id e identificadores do ERP.
- SKU é uma chave operacional, não uma identidade global garantida. Um SKU repetido em contas/fornecedores ou reutilizado no tempo não deve gerar união automática sem contexto do perfil e vigência.
- Associações por título, marca, descrição ou similaridade podem ser sugeridas, mas exigem confirmação explícita; nunca executar fuzzy join silencioso em dados financeiros.
- Para relacionamentos N:N, criar bridge tables com vigência, origem, regra e estado de validação.
- Se o anúncio ou SKU mudou de produto/campanha, manter histórico temporal e relacionar o fato à dimensão vigente no momento do evento.

**Etapa E — Preview do modelo proposto e aprovação**

Antes de publicar, mostrar: datasets detectados; grão proposto; dimensões; fatos; medidas; chaves candidatas; relações e cardinalidade; campos não mapeados; linhas rejeitadas; suspeitas de total duplicado; cobertura temporal; reconciliação; nível de confiança. O usuário poderá corrigir mapeamentos e associações.

O commit ocorre somente após validação e confirmação. Se a inferência for incerta, preservar dados na Silver sem publicar medidas financeiras dependentes daquela interpretação.

### 5.6 Modelo dimensional e camada semântica única

A Gold deve ser organizada preferencialmente em modelo dimensional estrela, com fatos independentes por processo e dimensões conformadas. O sistema pode criar views e marts específicos, mas cada modelo precisa declarar seu grão e regras de agregação.

**Dimensões conformadas recomendadas**

- `dim_date`: dia, semana, mês, trimestre, ano, dia da semana e calendário do site.
- `dim_workspace`, `dim_profile`, `dim_source`, `dim_marketplace_account`, `dim_erp_connector`.
- `dim_product`, `dim_sku`, `dim_catalog_category`, `dim_brand`, `dim_listing`, `dim_variation`.
- `dim_campaign`, `dim_ad_group`, `dim_advertisement`, `dim_ad_strategy`.
- `dim_currency`, `dim_tax_rule`, `dim_cost_type`, `dim_logistics_type`, `dim_warehouse`.
- Bridges: `bridge_product_sku`, `bridge_listing_product`, `bridge_ad_group_listing`, `bridge_account_product`, com vigência e proveniência quando aplicável.

**Fatos recomendados**

- `fact_sales_order`: uma linha por pedido, para medidas de cabeçalho não duplicáveis.
- `fact_sales_order_item`: uma linha por item de pedido/variação, para receita, quantidade, desconto e custos associados ao item.
- `fact_payment_settlement`: uma linha por pagamento/liquidação ou parcela identificável.
- `fact_financial_entry`: uma linha por lançamento/tarifa/ajuste/reembolso independente.
- `fact_return_item`: uma linha por item devolvido/cancelado, com quantidade, valor e datas de evento.
- `fact_ads_campaign_daily`, `fact_ads_ad_group_daily`, `fact_ads_ad_daily`: grãos diários distintos; só popular fato no nível de anúncio quando a fonte possuir esse nível.
- `fact_ads_campaign_period`, `fact_ads_ad_group_period`, `fact_ads_ad_period`: fatos agregados por intervalo, com `period_start` e `period_end`; manter o grão de período quando a origem não possuir observações diárias. Não repartir totais por dias nem por anúncios sem fatos que sustentem a distribuição.
- `fact_visits_daily`: uma linha por anúncio/dia/origem.
- `fact_inventory_snapshot`: uma linha por SKU/local/conta/instante de captura.
- `fact_product_cost_effective`: custo unitário com vigência, moeda, origem e método.
- `fact_price_observation`: preço de catálogo/anúncio por instante/período, origem e condição.
- `fact_budget_allocation`: alocações internas por entidade e vigência.
- `fact_budget_ledger`: movimentos financeiros de envelope e alocações, imutáveis.

**Regras de joins e consultas**

- Conformed dimensions são compartilhadas; fatos nunca são ligados diretamente entre si sem agregação para um grão comum ou uma bridge definida.
- Não fazer join de `fact_sales_order` diretamente com múltiplos itens e múltiplos lançamentos, pois isso multiplica valores do pedido. Pré-agregar cada fato à chave e grão pretendidos.
- Não usar `DISTINCT` como correção genérica de fan-out. Corrigir a modelagem e a cardinalidade.
- Medidas aditivas, semi-aditivas e não aditivas devem ser declaradas. Estoque é snapshot semi-aditivo no tempo; percentuais e taxas são não aditivos; custo unitário/preço são medidas de contexto/vigência.
- Toda consulta analítica deve informar o grão de saída e manter `source_lineage` até a origem.

**Catálogo semântico obrigatório**

Cada métrica terá: `metric_id`, nome, descrição, fórmula canônica, numerador, denominador, unidade, moeda quando aplicável, grão válido, dimensões permitidas, filtros, método de agregação, janela de atribuição, fonte(s), cobertura mínima, estado de qualidade, versão, vigência e exemplos de interpretação.

Métricas calculadas devem usar a mesma implementação/definição em dashboards, API, exports e MCP. Nunca implementar uma fórmula separada no React, em SQL ad hoc e em ferramentas MCP.

### 5.7 Fidelidade e exportação analítica

Exportações fazem parte do produto e devem permitir reproduzir a análise que o usuário viu na tela.

- Formatos previstos: XLSX, CSV e Parquet; PDF para relatórios formatados. Não prometer exportar um modelo semântico Power BI completo no MVP.
- Todo export deve guardar `export_run_id`, workspace/perfil/origens, filtros, período, timezone, moeda, instante de geração, versão do catálogo de métricas, versão dos mapeamentos e versões das transformações.
- Incluir metadados de atualização (`data_as_of`), cobertura (`complete/partial/estimated/unavailable`), fontes, linhas incluídas/excluídas e totais de reconciliação.
- Um XLSX analítico pode conter abas `Resumo`, `Detalhamento`, `Dicionário de métricas`, `Qualidade e cobertura`, `Reconciliação` e `Filtros e parâmetros`, conforme seleção do usuário.
- Preservar precisão Decimal nos cálculos e exportar valores numéricos sem arredondar a fonte. Formatação visual pode arredondar a apresentação, mas o detalhe deve conservar a precisão definida.
- Exportação detalhada deve permitir rastrear registros analíticos ao lote, arquivo, aba/tabela e linha de origem sem expor segredos nem dados pessoais desnecessários.
- Exportar somente linhas às quais o usuário tem acesso. Neutralizar formula injection em CSV/XLSX. Registrar auditoria do usuário, filtros, formato e quantidade de linhas.
- Relatórios exportados devem declarar se cada número é original, derivado, estimado ou indisponível e evitar linguagem que transforme receita atribuída em receita incremental.


### 5.8 Recursos de execução e cálculo: SQL, Python e DAX (obrigatório)

A plataforma deve possuir três ambientes com responsabilidades separadas:

**SQL**
- Seguir os perfis de persistência definidos na ADR 0002: SQLite com schema versionado no modo local padrão; PostgreSQL como fonte persistente no perfil hospedado.
- SQLAlchemy 2 compõe consultas parametrizadas quando aplicável; Alembic controla migrations do perfil PostgreSQL hospedado.
- DuckDB consulta arquivos CSV/Parquet/Arrow e dados intermediários para profiling e processamento analítico local.
- A API analítica recebe uma DSL controlada (dimensões, métricas, filtros, ordenação, agrupamento e paginação) e compila SQL a partir de allowlists/catálogo. Não aceitar SQL arbitrário do frontend ou do MCP.
- Consultas precisam impor isolamento de workspace no servidor e, no perfil hospedado, podem usar Row-Level Security no PostgreSQL como defesa adicional. Usar papéis de banco com menor privilégio.
- Qualquer consulta que relacione fatos diferentes deve pré-agregar cada fato para um grão comum. Não corrigir fan-out com `DISTINCT`.

**Python**
- Python é o runtime dos parsers, profiler, inferência de esquemas/relacionamentos, regras financeiras, validação, workers e estatística.
- Polars Lazy API executa transformações tabulares; Pandera verifica contratos; Pydantic valida entrada/saída; NumPy/SciPy e scikit-learn ficam restritos a rotinas estatísticas justificadas.
- Dinheiro usa `Decimal` e `NUMERIC/DECIMAL`; Arrow/Parquet deve preservar tipos decimais quando usados como intermediários.
- Nunca executar `eval`, `exec`, macros/VBA, fórmulas externas, scripts ou notebooks recebidos do usuário.
- Cada transformação tem versão, entradas, saídas, duração, contagens, avisos, erros e lineage.

**DAX / Power BI**
- DAX é recurso de interoperabilidade com modelos tabulares Power BI/Analysis Services, não o motor primário das telas web.
- O catálogo semântico do produto continua sendo a fonte oficial das métricas. O exportador pode gerar tabelas, relacionamentos e medidas DAX a partir dele.
- Medidas DAX são dependentes de contexto de filtro; o modelo exportado precisa de dimensões conformadas, fatos separados por processo, chaves únicas, relacionamentos controlados e política RLS.
- Utilizar `DIVIDE` para razões e preservar BLANK para denominador zero/ausente. Estoque deve usar último snapshot válido, não somar snapshots diários.
- Fornecer testes de paridade entre a saída SQL/Python do produto e DAX para a mesma fixture, filtros, grão, moeda e janela de atribuição.
- DAX/Power BI são opcionais. Sem integração Power BI, todo o sistema funciona normalmente.
- Os exemplos e o contrato estão em `powerbi/README.md` e `powerbi/measures.dax`.

**Contrato de precisão**
- Todas as métricas têm `metric_id`, fórmula, unidade, grão, método de agregação, origem, cobertura, política de nulos e versão.
- Razões são agregadas como razão entre somas; taxas não são somadas nem calculadas como média simples de percentuais.
- Nenhuma tela calcula uma fórmula de negócio localmente. Cards, gráficos, tabelas, alertas, MCP e exportações consomem o mesmo serviço/catálogo.

### 5.9 Motor unificado de análises (descritiva, exploratória, diagnóstica e preditiva)

As quatro modalidades devem ser funcionalidades explícitas e navegáveis do sistema. Todas consomem os mesmos fatos/dimensões Gold e o catálogo `metrics/metric_catalog.yml`; cada tipo possui métodos, visuais, critérios de suficiência e limites de interpretação próprios. A especificação executável inicial fica em `metrics/analysis_catalog.yml`; regras de preenchimento manual ficam em `metrics/manual_input_catalog.yml`; o contrato ampliado está em `docs/ANALYSIS_AND_ACCURACY.md`.

- **Descritiva — o que aconteceu:** KPIs, totais, razões recalculadas sobre somatórios, médias/medianas/percentis, distribuições, séries temporais, ranking, Pareto e decomposição financeira.
- **Exploratória — quais padrões existem:** profiling, distribuição, dispersão, correlação, coortes, cruzamentos, segmentos e agrupamentos opcionais. Deve exibir amostra e dados ausentes; associação não é causalidade.
- **Diagnóstica — por que mudou:** comparação like-for-like, waterfall/ponte de resultado, decomposição de variação, drill-down, ranking de fatores contribuintes, anomalias e reconciliação. Só declarar causa quando houver experimento ou método causal documentado.
- **Preditiva — o que pode acontecer:** demanda, vendas, gasto/receita publicitária, margem e risco de ruptura/orçamento. Começar com baseline, validar por walk-forward, exibir MAE/WAPE apropriados, janela de treino, horizonte, versão e incerteza. Retornar `insufficient_history` quando necessário.

Cada execução gera um `analysis_run` reproduzível com tipo, pergunta/template, métricas, dimensões, filtros, período, grão, fontes/lotes, fingerprint, versões de catálogo e método, qualidade, cobertura, linhagem e parâmetros. Previsões também guardam modelo, janela de treino, backtest e intervalo quando calibrado.

SQL/Python executam transformação e cálculo no backend. DAX é gerado como artefato de interoperabilidade Power BI; nunca deve existir uma fórmula divergente no React ou MCP. Visualizações recebem resultados já calculados da API semântica.

## 6. Integração com Mercado Livre

### 6.1 Autorização OAuth

Implementar fluxo OAuth 2.0 Authorization Code no backend.

Requisitos obrigatórios:

- Manter `client_id`, `client_secret`, `access_token` e `refresh_token` apenas no backend.
- Proteger o fluxo com `state` imprevisível, validado no callback. Usar PKCE quando habilitado/configurado para a aplicação.
- Trocar o authorization code por token via POST no endpoint oficial, enviando parâmetros no body.
- Persistir tokens criptografados em repouso e restringir acesso ao serviço responsável por renovação.
- Registrar `expires_at`, escopos concedidos, seller ID retornado, site e estado da conexão.
- Renovar token usando o último refresh token. A renovação deve ser serializada por conta, pois o refresh token é rotativo e de uso único; salvar o novo refresh token atomicamente.
- Não registrar token, secret, authorization code ou dados pessoais em logs, mensagens de erro ou telemetria.
- Se a renovação falhar por autorização inválida/revogada, marcar a conta como `reauthorization_required` e orientar o usuário a reconectar.
- Tratar desconexão/revogação e eliminar credenciais conforme política de segurança.

A documentação oficial informa validade de seis horas para access token e rotação de refresh token; não fixar a validade no código sem considerar a resposta efetiva da API.

### 6.2 Adaptador de API

Criar uma camada isolada, por exemplo `app/integrations/mercadolivre/`, contendo:

- `client.py`: cliente HTTP autenticado e configuração base.
- `oauth.py`: autorização, callback, renovação e desconexão.
- `resources/`: módulos para users, items, orders, shipments, visits, advertising e notificações.
- `schemas/`: modelos de resposta externa, distintos dos modelos internos.
- `mapper.py`: conversão de resposta externa para entidades normalizadas.
- `errors.py`: mapeamento de erros HTTP e erros de domínio.

Não espalhar URLs, headers, paginação e lógica de refresh em routers ou componentes de interface.

### 6.3 Fontes de dados e capacidades

| Domínio | Fonte/recurso a validar | Uso no sistema | Observações |
|---|---|---|---|
| Conta do seller | `/users/me` | Identificar seller, site e dados básicos da conta | Consultar após autorização |
| Anúncios | recursos de itens e busca de itens do seller | Publicações, preço, status, logística e atributos | Paginar; não confundir item com produto de catálogo ou SKU |
| Pedidos | `/orders/search?seller={seller_id}` e detalhe `/orders/{order_id}` | Pedidos, itens, status, datas e relações com pagamentos/envios | Tratar status e atualizações posteriores; pedido não equivale a valor liquidado |
| Envios | `/shipments/{shipment_id}` e `/shipments/{shipment_id}/costs` quando permitido | Modalidade, status e custo de envio | Para conciliação, avaliar o custo atribuído ao vendedor, não apenas o frete pago pelo comprador |
| Visitas | recursos de visits por usuário/anúncio | Visitas por período e anúncio | A documentação limita certas consultas por intervalo; dividir janelas e persistir snapshots |
| Product Ads | API atual documentada de publicidade | Métricas de campanha, Ad Groups e anúncios associados a Ad Groups, conforme endpoint/escopo disponível | O endpoint legado de métricas por anúncio foi removido em 30/05/2026. A documentação atual também descreve leitura de métricas dos anúncios pertencentes a um Ad Group (`/product_ads/ad_groups/{ad_group_id}/ads`). Implementar e testar essa rota atual; não reutilizar o endpoint legado. Para períodos superiores a um dia nas métricas de Ad Groups, verificar filtros `ad_group_ids`. O campo `budget` da plataforma possui semântica própria e não deve ser confundido com o envelope interno. |
| Provisões/documentos | recurso de provisões, quando acessível | Documentos/cobranças para conferência financeira | Disponibilidade e escopo podem variar por unidade de negócio |
| Notificações | tópicos/webhooks habilitados no aplicativo | Atualizações de pedidos, itens e outros recursos | Complemento à sincronização; requer endpoint público HTTPS e validação de origem |
| Custos internos | formulário/importação CSV | COGS, impostos, embalagem, custos adicionais | Dados informados pelo vendedor, com histórico de vigência |

A tabela é um mapa de integração, não uma garantia de que todos os endpoints estarão disponíveis para qualquer conta. Implementar uma matriz de capacidades por conta e registrar indisponibilidade, falta de permissão e ausência de dados como estados diferentes.

**Notas de implementação para Product Ads (revalidar antes de cada release):** a documentação oficial descreve métricas de campanha, métricas de Ad Groups e uma rota atual para métricas dos anúncios pertencentes a um Ad Group. O endpoint legado de métricas por anúncio foi removido em 30/05/2026; isso não deve ser interpretado como ausência de qualquer detalhe por anúncio na API atual. Testar a rota atual `/advertising/{advertiser_site_id}/product_ads/ad_groups/{ad_group_id}/ads` por site, conta, período e permissões. A documentação de campanha lista `acos_benchmark`, definido como ACOS objetivo usado por anúncios com bons resultados em impressões e vendas; isso é uma referência da plataforma, não necessariamente a mediana estatística da categoria. O endpoint de tendências disponibiliza produtos populares por categoria e país, atualizado semanalmente, mas não constitui benchmark de CPC/TACOS. A documentação também define `budget` da campanha com semântica própria; persistir exatamente o valor e a periodicidade retornados, sem tratá-lo como gasto real ou envelope interno. Métricas possíveis incluem impressões (`prints`), cliques, CTR, custo, CPC, ACOS, TACOS, ROAS, vendas/unidades diretas e indiretas, receita atribuída e participação/perda de impressões, conforme o recurso atual.

### 6.4 Sincronização e confiabilidade

- Realizar carga inicial paginada e sincronização incremental posterior.
- Respeitar o mecanismo de paginação específico de cada endpoint. Não combinar `scroll_id` com `offset/limit` quando a API não permitir.
- Persistir cursor, última data sincronizada e estado de cada tarefa.
- Implementar `upsert` idempotente usando chaves externas e versão/data de atualização.
- Implementar retentativas para falhas transitórias, com backoff exponencial e jitter. Em HTTP 429, reduzir concorrência e respeitar orientações da API.
- Limitar concorrência por conta e por recurso; não executar milhares de chamadas paralelas sem controle.
- Separar fila de eventos recebidos de fila de processamento. Webhook deve validar, persistir o evento e responder rapidamente; processamento acontece em worker.
- Executar reconciliação periódica para detectar notificações perdidas e alterações tardias.
- Registrar `started_at`, `finished_at`, `records_read`, `records_created`, `records_updated`, `records_failed`, cursor e mensagem de erro sem credenciais.
- Diferenciar `sync_success`, `partial_success`, `rate_limited`, `permission_missing`, `reauthorization_required` e `failed`.

### 6.5 Importação de planilhas e bases sem vínculo com conta

Esta é uma funcionalidade central do produto e deve ser implementada como caminho de ingestão independente do OAuth.

**Formatos no MVP**
- CSV (`.csv`) com suporte a UTF-8 e UTF-8 com BOM; detectar delimitador comum (`;`, `,`, tabulação) e permitir correção pelo usuário.
- Excel `.xlsx`, incluindo seleção de planilha e leitura de tabelas estruturadas do Excel (ListObject/tabela nomeada).
- Para planilhas sem tabela estruturada, permitir selecionar a aba, indicar a linha de cabeçalho e delimitar o intervalo; mostrar aviso sugerindo converter o intervalo em Tabela do Excel para reduzir erros em atualizações futuras.
- PDF digital com tabelas textuais pode ser aceito como fonte assistida: extrair página/tabela com `pdfplumber`, apresentar preview, mapear colunas e exigir confirmação humana antes de normalizar. Não garantir extração perfeita em layouts arbitrários.
- PDF escaneado/imagem pode ser aceito em fase posterior por OCR opcional; todo valor extraído deve ser marcado como extraído por OCR e conferido. Não automatizar commit de OCR sem revisão.
- Formatos legados `.xls`, `.xlsm`, `.ods` e conexões diretas com arquivos de terceiros ficam fora do MVP, salvo decisão registrada.

**Fluxo obrigatório de importação**
1. Usuário escolhe ou cria um perfil operacional local e seleciona o tipo de conjunto: produtos/anúncios, pedidos, itens de pedido, pagamentos, lançamentos/tarifas, envios, publicidade, visitas, estoque, custos ou impostos.
2. Usuário seleciona o arquivo. Nenhuma conexão com a conta Mercado Livre é solicitada.
3. O sistema lista abas/tabelas disponíveis, detecta cabeçalhos e exibe amostra dos registros antes de gravar.
4. Usuário confirma o mapeamento de colunas da planilha para os campos canônicos. Sugerir mapeamentos por nome, mas exigir confirmação para campos obrigatórios ou ambíguos.
5. O sistema permite configurar formato de data, fuso horário, separador decimal, separador de milhar, moeda e política de valores vazios.
6. Validar dados e relacionamentos em área de staging. Mostrar total de linhas, linhas válidas, inválidas, duplicadas, campos não mapeados e relações não resolvidas.
7. Somente após confirmação, gravar em transação os registros válidos ou, se o usuário escolher, cancelar a importação. Erros devem ser exportáveis para correção.
8. Registrar lote, arquivo de origem, hash SHA-256, data de importação, usuário, mapeamento utilizado, política de atualização e resultado. Permitir reprocessar o mesmo arquivo de forma idempotente.

**Tabelas/datasets que devem poder ser importados**

| Dataset | Campos canônicos mínimos (quando existirem no arquivo) | Chaves preferenciais de relacionamento |
|---|---|---|
| Produtos/catálogo | SKU, nome/título, categoria, marca, atributos | SKU + perfil/variação; nunca título isolado |
| Anúncios | ID do anúncio, SKU, título, status, preço, moeda | ID externo do anúncio; SKU/variação como vínculo secundário |
| Pedidos | ID do pedido, data, status, moeda, total bruto | ID do pedido na origem |
| Itens de pedido | ID do pedido, ID do anúncio, SKU, quantidade, preço unitário, desconto | ID do pedido + ID do item/linha; fallback configurável |
| Pagamentos | ID do pagamento, ID do pedido, status, valor, tarifas, líquido, moeda, data | ID do pagamento e ID do pedido |
| Lançamentos/tarifas | ID do lançamento, pedido/anúncio relacionado, tipo, valor, moeda, data | ID do lançamento; pedido/anúncio quando disponível |
| Envios | ID do envio, ID do pedido, status, custo atribuído ao vendedor, moeda | ID do envio e ID do pedido |
| Publicidade | data, campanha, anúncio, impressões, cliques, gasto, receita atribuída, moeda | campanha + anúncio + data + origem |
| Visitas/tráfego | data, anúncio, visitas | anúncio + data |
| Estoque | data de captura, SKU/anúncio, quantidade disponível | SKU/anúncio + data de captura |
| Custos | SKU/produto, COGS unitário, moeda, início/fim da vigência | SKU/produto + vigência |
| Impostos | produto/categoria/site, alíquota, início/fim da vigência | entidade fiscal + site + vigência |

Os campos da tabela são alvos do modelo normalizado, não uma afirmação de que todo relatório exportado contenha essas colunas. Cada dataset deve declarar campos obrigatórios, opcionais e dependências. O usuário pode importar somente os conjuntos que possui.

**Regras de segurança, não alteração e integridade**
- O arquivo original deve ser tratado como somente leitura. A aplicação nunca deve gravar de volta, renomear, apagar ou alterar o arquivo de origem.
- O sistema pode guardar o arquivo original em armazenamento privado ou descartá-lo após normalização, conforme configuração de retenção; em ambos os casos deve preservar hash, metadados e rastreabilidade do lote.
- Importação não é sincronização com o Mercado Livre. Não fazer chamadas externas automáticas, não enviar o conteúdo a terceiros e não afirmar que os dados são atuais em tempo real.
- Não executar macros, VBA, scripts, fórmulas externas ou links. Em `.xlsx`, usar valores armazenados/cached das fórmulas; se o valor calculado não existir, sinalizar a célula como indisponível e pedir correção no arquivo original.
- Validar extensão, MIME, tamanho, número de linhas/colunas e conteúdo. Tratar arquivos como entrada não confiável; impedir path traversal, arquivos compactados maliciosos e fórmulas perigosas ao exportar erros/relatórios.
- Aplicar limites de upload configuráveis e processar arquivos grandes em background, com progresso e possibilidade de cancelamento seguro.

**Normalização, deduplicação e relacionamentos**
- Manter uma área de staging isolada do modelo analítico. Nunca popular tabelas de domínio diretamente a partir de linhas não validadas.
- Usar identificadores externos quando existirem. Quando não existirem, propor chave composta configurável; não deduplicar por título ou correspondência aproximada silenciosa.
- Se não houver chave estável, permitir apenas modo append com aviso de risco de duplicidade, ou bloquear o upsert até o usuário configurar uma chave.
- Oferecer estratégias `append`, `upsert` e `replace_snapshot`. `upsert` deve ser idempotente por origem/dataset/chave. `replace_snapshot` só pode afetar registros pertencentes ao snapshot/origem selecionado e exige confirmação explícita. A opção padrão deve ser `upsert` quando houver chave confiável; caso contrário, `append` com aviso.
- Não apagar ou substituir registros de outra origem quando dois arquivos contiverem o mesmo pedido, anúncio ou SKU.
- Relacionar datasets por IDs estáveis do pedido, anúncio, pagamento e envio. SKU pode ser nulo, reutilizado ou mudar; usar também variação/perfil temporal quando disponível. Não relacionar automaticamente por título.
- Exibir relações pendentes e disponibilizar ferramenta de associação manual entre SKU, produto, variação e anúncio. Registrar quem realizou cada associação e quando.
- Todo registro normalizado deve reter `data_source_id`, `import_batch_id` quando aplicável, identificador/chave de origem e referência à linha/aba/tabela do arquivo.

**Regras específicas para relatórios matriciais e PDF**
- Detectar layouts em que datas aparecem como colunas e indicadores como linhas; normalizar via unpivot para uma linha por data e entidade/grão.
- Preservar página, tabela, linha e coluna original no PDF, ou aba/tabela/linha/coluna no Excel.
- Manter o texto extraído original e o valor convertido; mostrar confiança/estado da extração e erros de parse.
- A coluna `Total (Período)` e outras linhas/colunas de subtotal são controles, não novas observações. Comparar com a soma das datas e registrar divergência.
- O PDF de exemplo fornecido pelo usuário (duas páginas) é um relatório agregado diário de Product Ads. Ele não contém ID de campanha, grupo de anúncios ou publicação. Portanto, pode alimentar um fato agregado de publicidade por dia/perfil, mas não pode ser usado para distribuir gasto ou receita por campanha/anúncio. A UI deve declarar esse limite e manter valores não alocados.

**Limites analíticos do modo importado**
- Métricas de funil, Ads, visitas, pagamentos e custos só podem ser calculadas quando os datasets e colunas necessários tiverem sido importados.
- Se houver pedidos e itens, mas não pagamentos ou lançamentos financeiros, mostrar receita de pedidos e não “valor recebido”/“líquido liquidado”.
- Se faltar gasto de Ads, ACOS/TACOS/ROAS devem ser indisponíveis, e não zero.
- Cada dashboard deve exibir data da última importação, datasets presentes, intervalo temporal coberto e nível de completude.
- A interface deve permitir importar períodos adicionais sem duplicar os anteriores e identificar lacunas de datas.

## 7. Modelo de dados de domínio

O esquema definitivo deve ser elaborado em migrations Alembic. A estrutura abaixo é o modelo lógico mínimo, não uma obrigação de copiar nomes literalmente.

**Colunas de contexto obrigatórias para todas as entidades analíticas normalizadas:** `workspace_id`, `profile_id`, `data_source_id` e `created_at/updated_at` quando aplicável. `marketplace_account_id` é nullable e só deve ser preenchido quando o registro vier de uma conta efetivamente conectada. Dados importados também devem apontar para `import_batch_id` e manter a chave de origem. Tabelas de autenticação, usuários e configurações globais seguem seus próprios relacionamentos.

### 7.1 Entidades principais

| Entidade | Campos relevantes | Relações |
|---|---|---|
| `users` | id, email, password_hash/identity_provider, created_at | pertence a workspaces |
| `workspaces` | id, name, base_currency, timezone, created_at | contém membros e contas |
| `workspace_members` | workspace_id, user_id, role | N:N entre usuários e workspaces |
| `workspace_feature_entitlements` | workspace_id, feature_key, enabled, limits_json, source, valid_from, valid_to | habilita módulos (ex.: rentabilidade, benchmark, MCP) por plano/permissão sem misturar autorização funcional com regra de cálculo |
| `marketplace_profiles` | id, workspace_id, display_name, site_id opcional, currency, timezone, seller_reference opcional, connection_status | perfil operacional local, pode existir sem vínculo |
| `marketplace_accounts` | id, workspace_id, profile_id opcional, seller_id, site_id, currency, timezone, status, scopes | conexão OAuth real |
| `oauth_credentials` | account_id, encrypted_access_token, encrypted_refresh_token, expires_at, rotated_at | 1:1 com conta conectada |
| `data_sources` | id, workspace_id, profile_id, marketplace_account_id opcional, source_type, name, file_hash opcional, captured_at, status | origem de API, arquivo ou entrada manual |
| `import_batches` | id, data_source_id, dataset_type, file_name, file_hash, sheet_or_table, mapping_version, import_strategy, status, counts, started_at, finished_at | lote de importação rastreável |
| `import_row_errors` | id, import_batch_id, row_number, column_name, error_code, message, raw_value | erros e avisos por linha/campo |
| `import_column_mappings` | id, workspace_id, dataset_type, source_column, canonical_field, format_options, mapping_version | mapeamentos reutilizáveis por usuário/workspace |
| `unresolved_links` | id, workspace_id, data_source_id, entity_type, source_key, target_candidates, resolution_status | relacionamentos que precisam de associação |
| `catalog_products` | id, workspace_id, internal_sku, name, brand, category_id, attributes | produto interno |
| `listings` | id, workspace_id, profile_id, account_id opcional, data_source_id, external_item_id opcional, title, status, price, currency, listing_type, logistics_type | anúncios externos ou importados |
| `listing_product_links` | listing_id, product_id, seller_sku, variation_id | relaciona anúncio/variação com produto |
| `product_cost_history` | product_id, unit_cogs, currency, valid_from, valid_to, source | histórico de custo |
| `tax_rule_history` | product_id/category_id/site_id, rate, valid_from, valid_to, source | premissa tributária histórica |
| `sales_orders` | profile_id, data_source_id, account_id opcional, external_order_id/source_key, status, created_at, updated_at, currency, totals | pedido normalizado de API ou arquivo |
| `sales_order_items` | profile_id, data_source_id, order_id, external_item_id/source_key, product_id opcional, seller_sku, quantity, prices, discounts | itens do pedido; associar por ID do pedido |
| `shipments` | profile_id, data_source_id, account_id opcional, external_shipment_id/source_key, order_id, status, logistics_type | envio relacionado ao pedido |
| `financial_entries` | profile_id, data_source_id, account_id opcional, order_id, shipment_id, source_key, type, amount, currency, occurred_at, source, actual_or_estimated | livro de lançamentos normalizado |
| `ad_advertisers` | profile_id, account_id opcional, external_advertiser_id, site_id, status, source | conta publicitária associada ao seller/perfil |
| `ad_campaigns` | profile_id, data_source_id, account_id opcional, advertiser_id opcional, external_campaign_id/source_key, name, status, platform_type, platform_budget, budget_period, currency | campanhas |
| `ad_groups` | campaign_id, external_ad_group_id/source_key, name, status, valid_from, valid_to | grupos de anúncios dentro da campanha, quando a plataforma/origem os expuser |
| `ad_campaign_memberships` | campaign_id, ad_group_id opcional, listing_id opcional, external_ad_id opcional, valid_from, valid_to, source | relação temporal campanha/grupo/anúncio; uma campanha pode conter vários anúncios e um anúncio pode mudar de campanha |
| `ad_campaign_metrics_daily` | campaign_id, date, impressions, clicks, spend, direct/indirect/total attributed units and revenue, source ratios, currency, attribution_window, attribution_rule, source_metric_version, fetched_at | métricas nativas no nível campanha |
| `ad_group_metrics_daily` | ad_group_id, campaign_id, date, same metric family, currency, attribution_window, attribution_rule, source_metric_version, fetched_at | métricas nativas no nível grupo, quando disponíveis |
| `ad_metrics_daily` | listing_id/ad external id, campaign_id, ad_group_id opcional, date, same metric family, currency, attribution_window, attribution_rule, source_metric_version, fetched_at | métricas nativas por anúncio apenas quando a fonte realmente disponibilizar esse grão |
| `budget_pools` | profile_id, name, period_start, period_end, amount, currency, funding_label, status | envelope interno de recursos planejados para publicidade; não representa saldo bancário confirmado |
| `budget_plans` | budget_pool_id, version, period_start, period_end, total_amount, currency, status, approved_by, approved_at | plano de distribuição da verba |
| `campaign_budget_allocations` | budget_plan_id, campaign_id, allocated_amount, reserved_amount, effective_from, effective_to, status | parcela da verba atribuída à campanha |
| `ad_budget_allocations` | campaign_allocation_id, ad_group_id opcional, listing_id opcional, allocated_amount, effective_from, effective_to, allocation_method, status | subalocação gerencial dentro da campanha; não implica orçamento efetivamente configurado na plataforma |
| `budget_ledger_entries` | budget_pool_id, campaign_id opcional, allocation_id opcional, entry_type, amount_signed, currency, occurred_at, idempotency_key, linked_ad_spend_fact_id opcional | livro imutável de aportes planejados, reservas, alocações, transferências, liberações e utilização |
| `budget_scenarios` | budget_plan_id, assumptions_json, simulation_result, status | simulações de redistribuição sem alterar plano ativo |
| `ad_financial_attributions` | source_metric_id, target_entity_type, target_entity_id, amount, currency, allocation_method, is_estimated, formula_version | alocações explícitas de custo/receita para análise gerencial, sem substituir a fonte original |
| `visit_metrics_daily` | profile_id, data_source_id, account_id opcional, listing_id, date, visits | visitas por anúncio/dia |
| `inventory_snapshots` | profile_id, data_source_id, account_id opcional, listing_id/product_id, captured_at, available_quantity | histórico de estoque observado |
| `erp_connectors` | workspace_id, profile_id, provider, external_tenant_id, status, scopes, last_sync_at | conectores ERP; credenciais protegidas e escopos mínimos |
| `erp_entity_links` | connector_id, external_entity_type/id, internal_entity_type/id, valid_from, valid_to, mapping_status | associa IDs de produto, SKU, pedido, estoque e custo entre ERP e domínio interno |
| `product_price_history` | product_id/listing_id, price, currency, seller_discount, platform_discount, valid_from, valid_to, source | histórico de preços e descontos com separação de quem financia |
| `profitability_snapshots` | profile_id, product_id/SKU, period, currency, calculation_version, contribution, margin_pct, coverage_status, calculated_at | snapshots de rentabilidade reproduzíveis por versão |
| `manual_data_entries` | workspace_id, profile_id, entity_type/key, field_code, value_json, unit/currency, valid_from/to, entry_kind, reason, status, created_by, approved_by, supersedes_entry_id | complementos/correções manuais append-only, sem alterar dados brutos |
| `manual_data_entry_events` | entry_id, event_type, before/after reference, actor_id, occurred_at, reason | auditoria imutável de criação, aprovação, rejeição e supersessão |
| `analysis_runs` | analysis_type, query_fingerprint, catalog_versions, filters, grain, period, source_batches, coverage, quality, lineage, methodology, status | execução reproduzível de análise descritiva/exploratória/diagnóstica/preditiva |
| `analysis_run_outputs` | analysis_run_id, output_type, metric_ids, artifact_reference, schema_version | tabelas, séries, achados, previsões e artefatos gerados |
| `predictive_model_runs` | analysis_run_id, model_id/version, training_window, horizon, features, backtest_metrics, interval_method | metadados e avaliação retrospectiva de previsões |
| `metric_definitions` | metric_id, formula, numerator, denominator, grain, aggregation, unit, version, valid_from | catálogo semântico central |
| `benchmark_observations` | site_id, category_id, metric_id, period, cohort_definition, percentile, value, sample_bucket, provider, consent_policy | benchmarks externos ou agregados e anonimizados |
| `alerts` | workspace_id, profile_id, entity_type/id, rule_id, severity, status, observed_value, threshold, created_at, resolved_at | alertas rastreáveis e configuráveis |
| `export_runs` | workspace_id, requested_by, filters_json, metric_catalog_version, pipeline_version, data_as_of, format, status | auditoria e reprodutibilidade de exportações |
| `mcp_clients` | workspace_id, principal_id, client_name, granted_scopes, last_used_at, revoked_at | clientes MCP autorizados para o vendedor/workspace |
| `sync_jobs` | account_id, resource, status, cursor, counters, timestamps | rastreabilidade da sincronização |
| `webhook_events` | account_id, topic, resource_id, received_at, processed_at, status, payload_reference | fila/auditoria de notificações |

### 7.2 Regras de modelagem

- Todas as tabelas de domínio com dados de vendedor devem permitir filtragem por `workspace_id`, `profile_id` e `data_source_id`; `marketplace_account_id` será nullable para registros sem vínculo OAuth. Não tornar uma conexão OAuth obrigatória para persistir ou consultar dados.
- Guardar IDs externos como strings quando houver prefixos ou formatos alfanuméricos.
- Criar índices para `workspace_id`, `profile_id`, `data_source_id`, `account_id` (quando preenchido), IDs externos, datas de pedido, datas de lançamento, SKU e status usados em filtros. As constraints de unicidade devem contemplar separadamente origem API e origem arquivo.
- Usar `NUMERIC/DECIMAL` no banco e `Decimal` no Python para dinheiro, taxas e percentuais. Nunca usar `float` para valores monetários.
- Guardar código ISO da moeda em cada fato financeiro. Não somar moedas diferentes sem conversão explícita e taxa de câmbio registrada.
- Armazenar datas de evento em UTC e exibir/agrupar segundo o fuso horário da conta/workspace.
- Preservar IDs e datas de origem, `fetched_at`, `source_endpoint` para API; para arquivos, preservar `import_batch_id`, `data_source_id`, hash, nome do arquivo, aba/tabela e número da linha.
- Criar relações explícitas entre produto interno, SKU, variação e anúncio. Não inferir relações apenas por título.
- Modelar hierarquia publicitária: campanha -> grupo de anúncios (quando houver) -> anúncio/publicação. A campanha deve aceitar vários anúncios. Usar tabela de associação com vigência para histórico de inclusão/remoção e mudanças de campanha.
- Registrar métricas publicitárias em grãos separados. Nunca somar o fato de campanha com seus fatos de grupo/anúncio. Para um total pai, usar o total nativo no nível pai ou somar filhos somente se a cobertura estiver completa, sem sobreposição e com a mesma janela de atribuição.
- Quando o total da campanha for conhecido e os valores dos anúncios/grupos forem parciais, apresentar `valor detalhado` + `valor não alocado`/`diferença de reconciliação`; não dividir o resíduo silenciosamente.
- Preservar a versão bruta da métrica e o nome/campo da fonte; toda métrica derivada deve indicar a fórmula e a versão do cálculo.
- Não sobrescrever custos históricos. Atualizações de COGS devem criar uma nova vigência e permitir reconstruir a margem na data da venda.
- Quando não houver SKU, manter item/anúncio identificável e permitir associação posterior.
- Evitar guardar dados pessoais do comprador que não sejam necessários para a análise. Aplicar minimização e política de retenção.

### 7.3 Identidade de produto, SKU e conta

- O mesmo seller pode conectar várias contas e vários sites. Consultas consolidadas devem manter `account_id`, `site_id`, moeda e origem por registro.
- Nunca assumir que o mesmo texto de SKU representa o mesmo produto em contas diferentes. Criar vínculo global entre produtos somente após confirmação, identificador global consistente ou regra de catálogo validada.
- Catálogo deve distinguir produto interno, produto de catálogo do marketplace, listing/anúncio, variação e SKU do vendedor.
- Um anúncio pode estar ligado a múltiplos itens/variações; representar a cardinalidade com bridge quando necessário.
- Integração ERP deve mapear IDs externos para entidades internas sem sobrescrever dados de origem. Conflitos de estoque, custo ou status devem ser exibidos para reconciliação.

## 8. Regras financeiras e semântica dos indicadores

### 8.1 Separar venda, liquidação e resultado

O sistema deve manter três visões distintas:

1. **Comercial:** valor e quantidade de itens vendidos por data de pedido, anúncio e SKU.
2. **Financeira/liquidação:** valores e lançamentos efetivamente registrados, recebidos, cobrados, reembolsados ou ajustados.
3. **Gerencial:** margem de contribuição calculada com dados reais disponíveis e premissas informadas pelo vendedor.

Um pedido pago não significa que todo o valor já foi liquidado ao vendedor. Do mesmo modo, valor do pedido, valor do pagamento e valor líquido recebido podem ser diferentes.

### 8.2 Livro financeiro normalizado

Cada entrada financeira deve ter:

- tipo: receita, desconto, tarifa, frete do vendedor, imposto, reembolso, ajuste, publicidade, custo variável ou outro;
- valor assinado e moeda;
- data de ocorrência e data de referência;
- conta, pedido, item, envio ou campanha relacionada, quando disponível;
- origem: API, documento, importação ou cadastro manual;
- classificação: real, estimado ou informado pelo usuário;
- estado de conciliação: conciliado, pendente, divergente ou não aplicável.

Não somar duas fontes que representam a mesma cobrança. Criar regra de deduplicação e conciliação antes de consolidar lançamentos de pedido, pagamento, provisão e documento de cobrança.

### 8.3 Componentes financeiros

Manter separados, quando disponíveis:

- valor bruto dos itens;
- descontos financiados pelo vendedor;
- descontos financiados pela plataforma;
- cancelamentos e devoluções;
- reembolsos;
- tarifas variáveis e fixas do marketplace;
- custo de envio efetivamente atribuído ao vendedor;
- impostos efetivos ou estimados;
- COGS por unidade;
- embalagem e outros custos variáveis;
- gasto publicitário;
- ajustes e cobranças não associados diretamente a pedido.

Se a origem não permitir separar um componente com segurança, marcar como indisponível ou estimado e apresentar a limitação.

### 8.4 Fórmulas oficiais do domínio

Usar nomes explícitos e manter os valores unitários e totais separados.

**COGS total**

\[
COGS_{total}=\sum_i quantidade_i \times COGS_{unitário,i}
\]

O COGS unitário deve ser obtido do histórico vigente na data de referência da venda. Se não existir custo válido, o resultado deve ser marcado como incompleto, não como custo zero.

**Receita líquida comercial (visão gerencial)**

\[
Receita_{líquida}=Valor_{bruto\ dos\ itens}-Descontos_{vendedor}-Devoluções/Reembolsos_{atribuíveis}
\]

A fórmula só pode ser usada quando a fonte disponibilizar os componentes necessários. Descontos financiados pela plataforma devem continuar separados e não podem reduzir automaticamente a receita do vendedor sem confirmação do efeito na liquidação.

**Margem de contribuição antes de Ads**

\[
MC_{pré-Ads}=Receita_{líquida}-COGS-Tarifas_{plataforma}-Frete_{vendedor}-Impostos-Custos_{variáveis\ adicionais}
\]

**Margem de contribuição após Ads**

\[
MC_{pós-Ads}=MC_{pré-Ads}-Gasto_{Ads\ atribuível}
\]

Não subtrair duas vezes tarifas ou frete que já tenham sido incorporados em uma fonte líquida. A camada de mapeamento financeiro deve explicitar se o valor de origem é bruto ou líquido.

**Percentual de margem de contribuição**

\[
MC\%=\frac{MC}{Receita_{líquida}}\times100
\]

Se a receita for zero, retornar `null`/não aplicável, nunca infinito.

**ACOS**

\[
ACOS=\frac{Gasto_{Ads}}{Receita_{atribuída\ a\ Ads}}\times100
\]

**TACOS**

\[
TACOS=\frac{Gasto_{Ads}}{Receita_{total}}\times100
\]

**ROAS**

\[
ROAS=\frac{Receita_{atribuída\ a\ Ads}}{Gasto_{Ads}}
\]

**ROI bruto de mídia (não é ROI líquido do negócio)**

\[
ROI_{Ads,bruto}=\frac{Receita_{atribuída\ a\ Ads}-Gasto_{Ads}}{Gasto_{Ads}}\times100
\]

Esta razão desconta somente o gasto publicitário. Não desconta COGS, tarifas, frete, impostos ou despesas operacionais. Para avaliar retorno do negócio, usar a contribuição após Ads ou um ROI gerencial com todos os componentes e premissas reconciliados.

ACOS, TACOS e ROAS só são comparáveis quando moeda, período, regra de atribuição e base de receita estiverem claramente definidos. Se o gasto ou denominador for zero, retornar não aplicável.

**Restrições de escopo do TACOS**
- `TACOS` padrão é métrica de perfil/conta: gasto total de Ads do perfil dividido pela receita líquida total do mesmo perfil, período e moeda. Não exibir como TACOS de campanha, grupo ou anúncio só porque um filtro de publicidade foi aplicado.
- `TACOS por SKU` só pode ser calculado com gasto publicitário efetivamente mapeado ao mesmo SKU/listing e receita líquida do mesmo SKU/listing, período e moeda. O catálogo distingue `tacos_sku_verified` de `tacos_sku_including_estimates`.
- Rateios estimados devem permanecer identificados (`estimated`) e separados do mapeamento verificado. Se não houver mapeamento válido, o TACOS do SKU fica indisponível; não copiar gasto da campanha para cada SKU.
- Percentuais são representados internamente em pontos percentuais: `7.2` representa `7,2%`. UI e Power BI devem acrescentar o símbolo `%` sem multiplicar novamente o valor por 100.

**CTR**

\[
CTR=\frac{Cliques}{Impressões}\times100
\]

**Conversão de visitas em pedidos (indicador de período)**

\[
Conversão=\frac{Pedidos\ no\ período}{Visitas\ no\ período}\times100
\]

Rotular como taxa de conversão do período ou proxy quando não houver atribuição individual de sessão para pedido. Não confundir visitas à publicação com cliques de Product Ads.

**Markup percentual**

\[
Markup\%=\frac{Preço-Custo\ total\ unitário}{Custo\ total\ unitário}\times100
\]

**Margem percentual**

\[
Margem\% = \frac{Preço-Custo\ total\ unitário}{Preço}\times100
\]

Markup e margem são indicadores diferentes. Não usar `preço / custo` como se fosse margem percentual.

**Giro de estoque (unidades)**

\[
Giro=\frac{Unidades\ vendidas\ no\ período}{Estoque\ médio\ no\ período}
\]

Exibir o período. Quando não houver snapshots suficientes para calcular estoque médio, não apresentar o indicador como exato.

### 8.5 Custos ausentes e premissas

- COGS pode ser informado manualmente, por CSV ou por integração futura.
- Imposto pode ser uma alíquota estimada por produto/categoria/site, com vigência e fonte; não presumir alíquota universal.
- Frete de simulação não substitui o valor efetivamente cobrado após a venda.
- Custos publicitários devem vir da métrica de gasto da plataforma. Se o dado existir apenas na campanha, não distribuir arbitrariamente por SKU.
- Para cada resultado exibir um indicador de cobertura, por exemplo: `completo`, `parcial`, `estimado` ou `sem dados suficientes`.
- Exibir premissas editáveis e permitir recalcular períodos históricos sem apagar o valor de origem.

### 8.5.1 Preenchimento manual auditável para complementar lacunas (obrigatório)

A aplicação deve permitir completar dados ausentes sem editar a API, o arquivo original ou fatos importados. O preenchimento manual é uma origem adicional, versionada e auditável, que entra no mesmo pipeline e pode liberar indicadores que antes estavam `partial` ou `unavailable`.

**Locais de entrada**
- Assistente de importação, para resolver mapeamentos e vínculos.
- Detalhe de SKU/produto/anúncio/campanha, com chamada contextual indicando exatamente qual campo falta e quais métricas serão afetadas.
- Central de pendências de dados, com pesquisa, filtros, edição em lote e template CSV/XLSX.
- Formulário de custo, imposto, frete, desconto, estoque, vínculo entre entidades, receita do perfil e rateio publicitário.

**Campos e validações**
- COGS por SKU/produto/variação, moeda e vigência.
- Alíquota tributária, base de cálculo e vigência; não presumir regime fiscal.
- Frete suportado pelo vendedor e respectiva entidade/período.
- Desconto financiado pelo vendedor, plataforma ou compartilhado.
- Estoque observado com timestamp, local e SKU/listing.
- Relações SKU-produto-variação-anúncio e campanha-grupo-anúncio, sempre com vigência.
- Receita total do perfil para TACOS quando a fonte não a disponibilizar, respeitando definição, período e moeda.
- Rateio gerencial de gasto Ads, sempre `estimated`, com método, origem, período, destino e saldo não alocado.

**Regras de precedência e auditoria**
1. Modo padrão `supplement_missing_only`: valor manual aprovado preenche lacuna, não sobrescreve campo existente.
2. Conflito entre API, ERP, arquivo e valor manual gera pendência; nunca escolher silenciosamente a fonte vencedora.
3. Corrigir um valor existente exige `entry_kind=correction`, justificativa, aprovação e valor original preservado.
4. Cada entrada guarda usuário, instante, entidade/campo, valor, unidade/moeda, período de validade, justificativa, origem, status, aprovação e referência à entrada supersedida.
5. Eventos são append-only: correção cria nova versão; não apagar histórico financeiro.
6. Uma entrada manual aprovada não é estimativa por definição. Um rateio de Ads é estimado porque distribui um agregado sem observação nativa no destino.
7. Todo recálculo deve invalidar os marts afetados e guardar versão das premissas usadas.

Contrato de campos e template: `metrics/manual_input_catalog.yml` e `fixtures/manual_templates/manual_data_completion_template.csv`. DDL de referência: `sql/manual_data_complement_schema.sql`.

### 8.6 Semântica de campanha, anúncio e atribuição publicitária

- Guardar separadamente métricas de campanha, grupo e anúncio/publicação. Uma campanha pode agrupar diversos anúncios; não assumir relação 1:1.
- Conservar vendas diretas e indiretas separadas, além de vendas/unidades atribuídas e receita atribuída. A receita atribuída de Ads não é automaticamente receita incremental nem lucro.
- Métricas de publicidade devem incluir origem, moeda, granularidade, período, regra/janela de atribuição e momento da captura. Comparações só são válidas quando esses atributos forem compatíveis.
- Métricas no nível de anúncio só podem ser exibidas como valores reais quando vierem de fonte no nível de anúncio. Se a fonte oferecer apenas campanha ou grupo, mostrar o valor no nível disponível e o restante como não detalhado.
- Se o usuário optar por rateio gerencial, exigir método explícito (por exemplo, proporção de cliques, impressões, receita atribuída ou peso manual), gravar parâmetros e versão, e marcar todo resultado como `estimated/allocation`. O rateio não pode alterar a métrica original nem o livro de gastos reais. O total mapeado deve reconciliar com o gasto nativo quando a cobertura for completa; a parcela restante deve aparecer como `não alocada`, nunca ser distribuída silenciosamente.
- A soma de venda direta e indireta pode ser comparada à venda total da fonte apenas quando a definição e a janela de atribuição forem iguais.

### 8.7 Gestão de recursos financeiros de publicidade

O módulo administra a verba planejada e sua distribuição interna. Ele não representa uma carteira bancária nem altera automaticamente os orçamentos configurados dentro do Mercado Livre.

**Conceitos obrigatórios**

- **Envelope/fundo:** limite de recursos que o operador decide disponibilizar para Ads em um perfil e período. Deve possuir moeda, datas e rótulo de origem informado pelo usuário.
- **Plano de orçamento:** versão aprovada que distribui o envelope entre uma ou várias campanhas.
- **Alocação de campanha:** quantia reservada/atribuída para uma campanha durante um período.
- **Subalocação:** parcela interna atribuída a grupo/anúncio, sem presumir que a plataforma aceite esse nível de orçamento.
- **Orçamento de plataforma:** valor/budget retornado ou exportado da plataforma. Guardar separado de `allocated_amount` interno.
- **Gasto efetivo:** custo de Ads apurado por relatório/API/fatura. Nunca tratar orçamento ou reserva como despesa realizada.
- **Saldo de planejamento:** verba do envelope não alocada. **Saldo da campanha:** alocação da campanha menos gasto efetivo compatível, com reconciliação e período iguais.

**Movimentos auditáveis**

Toda alocação, reserva, transferência, liberação, ajuste e reversão deve gerar lançamento append-only com autor, horário, motivo, plano/versão, origem, moeda, chave de idempotência e referência anterior. O gasto efetivo continua sendo um fato de Ads/financeiro independente; o ledger de orçamento deve referenciá-lo por ID e não duplicá-lo como uma segunda despesa. Não apagar lançamentos financeiros; corrigir por reversão/ajuste.

**Invariantes de orçamento**

1. Soma das alocações ativas de campanhas não pode exceder o envelope/plano aprovado.
2. Soma das subalocações de uma campanha não pode exceder a verba alocada à campanha; a diferença permanece não alocada.
3. Transferência entre campanhas deve debitar uma alocação e creditar outra na mesma transação e moeda.
4. Orçamento configurado na plataforma, verba planejada internamente e gasto efetivo são grandezas distintas.
5. Somente o gasto efetivo entra no cálculo de margem/resultado. A alocação de verba não é despesa.
6. Dados de gasto no nível de campanha não podem ser copiados para cada anúncio. Sem dado por anúncio, custo por anúncio fica indisponível ou estimado por rateio explícito.
7. Ultrapassar o orçamento deve gerar alerta e explicar se a divergência vem de gasto importado, período, moeda, atraso de dados ou alocação.
8. Mudanças de plano devem ter versão e vigência; relatórios históricos devem usar a versão que estava ativa na data analisada.

**Indicadores do módulo**

- envelope total, valor alocado, reservado, comprometido e não alocado;
- verba de campanha, subalocações, gasto efetivo, saldo disponível e percentual consumido;
- pacing diário, média diária, projeção de consumo até o fim do período e desvio do plano;
- receita atribuída, contribuição antes/depois de Ads, ACOS, ROAS, TACOS e ROI bruto de Ads;
- gasto e receita detalhados por campanha/grupo/anúncio somente no nível suportado pela fonte;
- orçamento planejado versus orçamento da plataforma versus gasto realizado.

**Estratégias de distribuição**

O MVP deve permitir alocação manual e transferência aprovada. Depois, permitir simulações por distribuição igualitária, participação de gasto, cliques, receita atribuída ou margem de contribuição, com limites mínimos/máximos e proteção de campanhas prioritárias. Recomendações automáticas devem criar cenário para revisão humana; nunca alterar plano ativo ou conta externa sem aprovação.

### 8.8 Fixture de validação: relatório de Product Ads anexado

O PDF de referência anexado pelo usuário contém uma matriz de sete dias (30/03/2026 a 05/04/2026) e um total do período. Deve ser convertido em fatos diários no pipeline, mantendo o total do período somente como controle de reconciliação. Os números abaixo formam um teste de aceitação de parsing e cálculos, não um dataset com dimensão campanha/anúncio.

**Totais lidos da fonte:** 380 cliques; 216.271 impressões; R$ 67,25 de custo; 23 unidades/vendas diretas com R$ 633,74; 9 unidades/vendas indiretas com R$ 300,27; 32 unidades totais e R$ 934,01 de vendas atribuídas.

**Resultados calculados sobre os totais:**

| Indicador | Cálculo | Resultado esperado |
|---|---|---:|
| CTR | 380 / 216.271 | 0,1757% (exibição arredondada: 0,2%) |
| CPC | 67,25 / 380 | R$ 0,17697 (exibição: R$ 0,18) |
| ACOS | 67,25 / 934,01 | 7,2001% (exibição: 7,2%) |
| ROAS | 934,01 / 67,25 | 13,8886x |
| ROI bruto de mídia | (934,01 - 67,25) / 67,25 | 1.288,86% (exibição: 1.289%) |
| Unidades por clique | 32 / 380 | 8,4211% (a fonte rotula como CVR) |
| Custo por unidade atribuída | 67,25 / 32 | R$ 2,10156 (a fonte rotula como CPA) |
| Impressões por clique | 216.271 / 380 | 569,1342 |
| Receita média por unidade | 934,01 / 32 | R$ 29,1878 (a fonte exibe R$ 29,00) |

**Interpretação e limites:**
- O ROI do relatório é retorno bruto de mídia: subtrai somente o gasto de Ads da receita atribuída. Não é ROI líquido do negócio, pois não desconta COGS, tarifas, frete, impostos e outros custos.
- O relatório soma unidades/vendas atribuídas (32) e não fornece quantidade de pedidos únicos. Portanto, a taxa de 8,42% e o custo de R$ 2,10 devem ser rotulados como unidades por clique e custo por unidade atribuída até existir prova de que a contagem representa pedidos.
- A diferença entre receita média recalculada (R$ 29,19) e valor exibido (R$ 29,00) deve gerar aviso de arredondamento/definição, não uma correção silenciosa.
- O documento não contém IDs de campanha, grupo, anúncio ou publicação. Não permite atribuir os R$ 67,25 ou R$ 934,01 a uma campanha/anúncio específico. O sistema deve armazenar esses valores no nível agregado e exibir custo/receita por anúncio como indisponível.
- A soma de venda direta (R$ 633,74) e indireta (R$ 300,27) reconcilia com R$ 934,01; 23 + 9 reconcilia com 32. Essas igualdades devem virar testes automáticos.

### 8.9 Rentabilidade contínua por SKU e anúncio

O sistema deve recalcular a rentabilidade após cada evento relevante: importação aprovada, sincronização de pedido, mudança de status, pagamento/liquidação, tarifa, frete final, devolução, reembolso, atualização de COGS/imposto, atualização de métricas Ads ou mudança de associação SKU-anúncio.

**Visões mínimas por SKU, listing, campanha, grupo, conta e período**

- Receita bruta comercial, descontos por financiador, receita gerencial líquida e valores liquidados (em medidas separadas).
- Quantidade/pedidos, COGS, tarifas, frete suportado pelo vendedor, impostos, embalagem/custos variáveis, devoluções/reembolsos, gasto Ads atribuído e margem de contribuição antes/depois de Ads.
- Margem percentual, ACOS, TACOS, ROAS, CPC, CTR, CVR, CPA, ticket médio, contribuição por unidade e ponto de equilíbrio publicitário, sempre com grão e denominador claros.
- Custo publicitário deve ser ligado ao anúncio/SKU somente quando o dado-fonte tiver esse grão ou houver rateio gerencial confirmado. Caso contrário, a rentabilidade por SKU fica parcial e indica a parcela não alocada.

**Estados de fidelidade**

- `complete_actual`: componentes necessários observados em fontes reais e reconciliadas.
- `partial_actual`: existem componentes reais, mas algum custo/receita ou vínculo necessário não foi obtido.
- `estimated`: pelo menos um componente essencial é estimado/rateado.
- `unavailable`: não existe base suficiente para cálculo defensável.

Nunca chamar `partial_actual` ou `estimated` de margem real completa. Exibir `calculated_at`, `data_as_of`, cobertura percentual por componentes e origem.

**Diagnóstico de anúncio que destrói contribuição**

- Calcular contribuição pré-Ads dos itens atribuídos ao anúncio usando receita e custos compatíveis com a mesma unidade, moeda, período e janela de atribuição.
- Calcular contribuição pós-Ads = contribuição pré-Ads atribuível - gasto publicitário efetivo atribuível.
- Calcular ACOS de equilíbrio/teto = contribuição pré-Ads dos itens atribuídos / receita atribuída a Ads × 100, limitado a valores economicamente interpretáveis. A contribuição pré-Ads deve descontar COGS, tarifas, frete, tributos, descontos e demais custos variáveis dos mesmos itens atribuídos. O numerador e denominador devem corresponder à mesma coorte, moeda, período e janela de atribuição. Se a origem não permitir formar essa coorte, o ACOS de equilíbrio fica indisponível/estimado.
- Sinalizar quando contribuição pós-Ads for negativa, quando ACOS observado superar o ACOS de equilíbrio ou quando a margem ficar abaixo da meta configurada.
- Não concluir causalidade ou afirmar que Ads causou vendas incrementais. Exibir a regra de atribuição da plataforma e distinguir vendas diretas/indiretas.
- Alertas devem conter entidade, período, valor, limite, fontes, cobertura, impacto estimado e ação sugerida. Nenhuma campanha/anúncio será pausado automaticamente no MVP.

### 8.10 Estoque, duração e reposição

- Estoque disponível para venda deve ser separado de estoque reservado, bloqueado, em trânsito e indisponível.
- Cobertura em dias = estoque vendável atual / média diária de unidades vendidas na janela selecionada.
- Mostrar janela usada, sazonalidade, dias sem venda, estoque em trânsito e lead time cadastrado. Se histórico insuficiente ou média zero, usar estado `insufficient_history`/`no_sales`, não infinito nem zero enganoso.
- Ponto de reposição sugerido = demanda média diária × lead time + estoque de segurança. Estoque de segurança deve ter método e premissas configuráveis.
- O sistema deve permitir matriz giro × margem e classificar produtos: alta/baixa margem e alto/baixo giro.

### 8.11 Precificação e descontos

- Calcular preço mínimo de equilíbrio e preço recomendado para uma margem/contribuição alvo, incorporando COGS vigente, tarifas do marketplace conforme faixa, imposto, custos logísticos assumidos pelo vendedor, embalagem e desconto financiado pelo vendedor.
- Tarifas por faixa/condição devem ser tratadas como função/tabela versionada. Não usar uma única taxa linear se a regra da plataforma tiver degraus, valor fixo ou condições de modalidade.
- Simular preço final, desconto máximo, margem após desconto, contribuição por unidade e contribuição total projetada. Separar desconto financiado pelo vendedor e pela plataforma.
- A função de preço mínimo deve resolver `contribuição_unitária(preço, faixa_tarifária, desconto_vendedor, imposto, frete, COGS, custos_variáveis) >= contribuição_alvo`. Como tarifas podem ter degraus/valores fixos, usar tabela de regras versionada e busca numérica/avaliação por faixa quando não houver solução algébrica simples.
- Uma recomendação deve apresentar preço atual, preço mínimo, preço sugerido, diferença, margem prevista, premissas e sensibilidade.
- No MVP, recomendações são simulações/avisos. Não alterar preço, desconto ou campanha na conta externa. Qualquer futura escrita exige autorização separada e confirmação humana.

### 8.12 Benchmark de categoria e concorrência

Manter três origens distintas e rotuladas:

1. **Referência da plataforma:** métrica/benchmark retornado pelo Mercado Livre, como `acos_benchmark`, quando disponível e no escopo exato documentado. Não renomear para média da categoria sem evidência.
2. **Benchmark agregado próprio:** métricas agregadas de vendedores/clientes que optarem expressamente por compartilhar dados para benchmark. Remover identificadores, aplicar limiar mínimo configurável de participantes, impedir que uma conta domine a amostra e publicar apenas estatísticas agregadas (mediana, P25/P75 e tamanho de amostra em faixa).
3. **Fornecedor externo/licenciado:** fonte contratada com direito explícito de uso, escopo, categoria, região e período documentados.

Para comparar ACOS, TACOS ou CPC, exigir compatibilidade de site/país, categoria, moeda, período, estratégia/canal, posicionamento quando disponível, janela de atribuição e definição da métrica. Comparar CPC em moedas diferentes somente com conversão/taxa e data registradas; preferir benchmarks por site/moeda.

Não há evidência na documentação consultada de que a API disponibilize benchmarks universais de categoria para CPC e TACOS. Se a plataforma não entregar a métrica e não houver coorte ou fonte externa adequada, retornar `benchmark_unavailable`. A API de tendências por categoria fornece contexto sobre produtos populares, não estatística de custo de publicidade.

### 8.13 Atualização contínua e frescor

- Implementar recálculo incremental orientado a eventos/alterações e recálculo completo periódico para reconciliação.
- Dependências de cálculo: pedido/linha, COGS, tax rule, fee, shipment cost, returns/refunds, ad attribution, currency rate e vínculo de SKU/listing.
- Invalidar e recalcular somente os marts afetados quando possível, mantendo versões para comparação.
- Exibir por cartão/tabela: `data_as_of`, `calculated_at`, última sincronização/importação e estado de cobertura.
- “Tempo contínuo” significa atualização após ingestão/processamento dos dados disponíveis; não implica atualização instantânea quando a origem externa publica dados com atraso.

## 9. Módulos analíticos

### 9.1 Visão geral (dashboard executivo)

Filtros globais: workspace, conta, site, moeda, período, comparação com período anterior e status dos pedidos.

Indicadores iniciais:

- receita bruta de itens;
- receita líquida comercial;
- pedidos e unidades;
- ticket médio;
- margem de contribuição pré e pós-Ads;
- percentual de margem;
- tarifas do marketplace;
- custo de frete atribuído ao vendedor;
- gasto com Ads;
- ACOS, TACOS e ROAS quando disponíveis;
- visitas, cliques e conversão com a definição da fonte;
- pedidos cancelados/devolvidos e taxa correspondente.

Todo KPI deve permitir abrir a lista de registros que o compõe.

### 9.2 Vendas e pedidos

- Tabela paginada com data, pedido, status, itens, unidades, valor, descontos, pagamento e envio.
- Filtros por período, status, anúncio, SKU, produto, categoria e conta.
- Drill-down do pedido para itens, pagamentos, envio e lançamentos financeiros relacionados.
- Comparação por dia, semana e mês.

### 9.3 Produtos, SKUs e anúncios

- Relacionar produto interno, SKU, variação e IDs de anúncio.
- Exibir preço, status, estoque observado, unidades vendidas, receita, custos, margem e visitas.
- Ranking por receita, unidades, contribuição, margem percentual e giro.
- Identificar produto sem COGS, sem associação de SKU e anúncio sem vendas.
- Permitir importação e edição em lote de custo, SKU e classificação interna.
- Oferecer uma **Central de SKUs** com agregação server-side por SKU, busca, filtros por sinal, ordenação e paginação. Cada linha declara receita líquida, contribuição antes/depois de Ads, margem, TACOS, dependência de Ads e gasto acima da capacidade.
- Classificar o SKU em `profitable`, `post_ads_deficit`, `pre_ads_deficit`, `break_even` ou `no_media` a partir dos fatos declarados, sem inferir elasticidade.
- No detalhe do SKU, mostrar a ponte de custos reconciliada, os fatos de cada anúncio sem rateio de campanha, as decisões de equilíbrio, as fórmulas e os registros de origem.
- Rejeitar agregação que misture moedas; exigir seleção explícita de moeda quando o recorte tiver mais de uma.

### 9.4 Gestão financeira

- Visão de receitas, tarifas, fretes, impostos estimados, Ads, devoluções e ajustes.
- Conciliação entre vendas, valores de pedido e lançamentos financeiros disponíveis.
- Filtros por tipo, origem, estado de conciliação, pedido, item e período.
- Demonstrativo gerencial por período e por SKU.
- Exportação CSV com valores, moeda, premissas e origem.

### 9.5 Publicidade e funil

Manter dois funis distintos:

**Product Ads:** impressões -> cliques -> unidades/pedidos/receita atribuída, conforme os campos efetivamente oferecidos pela fonte.  
**Publicação orgânica/geral:** visitas -> pedidos/unidades no período.

Não somar impressões de Ads com visitas da publicação para produzir uma taxa única. Exibir a regra de atribuição e a janela de datas.

Métricas: impressões, cliques, CTR, CPC, gasto, vendas diretas/indiretas, unidades, receita atribuída, ACOS, ROAS, TACOS, participação de impressões e oportunidades perdidas por orçamento/ranking quando a fonte oferecer. Exibir por campanha, grupo e anúncio apenas nos grãos realmente disponíveis.

O modelo deve suportar campanhas com vários anúncios. Relacionar cada anúncio à campanha/grupo com vigência temporal, pois a composição pode mudar ao longo do tempo.

### 9.6 Gestão de orçamento e recursos de Ads

- Criar envelopes de orçamento por perfil/moeda/período.
- Distribuir recursos entre campanhas, permitindo uma campanha conter múltiplos anúncios e, quando aplicável, grupos de anúncios.
- Permitir subalocações gerenciais por grupo/anúncio sem confundir isso com budget configurado na plataforma.
- Consultar saldo planejado, verba reservada, verba alocada, gasto efetivo, saldo da campanha, pacing, projeção e alertas de limite.
- Permitir criar, versionar, aprovar, simular, transferir e liberar alocações com trilha de auditoria.
- Cruzar orçamento/gasto com receita atribuída e margem de contribuição. Não recomendar aumento de verba usando apenas receita, sem observar margem, ACOS/ROAS e cobertura dos custos.
- O MVP será somente leitura em relação à conta do Mercado Livre: gerenciar a distribuição interna e preparar planos, mas não alterar automaticamente budgets ou status de campanhas externas.

### 9.7 Estoque e giro

- Guardar snapshots de estoque sempre que forem capturados.
- Mostrar estoque atual observado, unidades vendidas, cobertura estimada em dias e giro.
- Cobertura em dias deve ser calculada apenas quando houver média diária de vendas suficiente.
- Alertas de ruptura e excesso devem ser configuráveis e não devem ser apresentados como certezas quando houver histórico curto.

### 9.8 Estatística e anomalias

**Detecção de anomalias:**

- Não aplicar Z-Score indiscriminadamente a séries curtas ou com desvio padrão zero.
- Para séries adequadas, calcular `z = (x - média) / desvio_padrão`; limiar inicial configurável de `|z| > 3`.
- Avaliar MAD/IQR como métodos robustos quando houver sazonalidade, assimetria ou outliers extremos.
- Comparar o dia com dias equivalentes da semana ou baseline sazonal quando possível.
- Toda anomalia deve ser um alerta para investigação, não uma exclusão ou correção automática.
- Registrar método, janela, amostra, limiar e observação que disparou o alerta.

### 9.9 Curva ABC

- Permitir classificar por receita, unidades ou margem de contribuição.
- Padrão financeiro: ordenar por contribuição positiva no período e calcular participação acumulada.
- Limites iniciais configuráveis: A até 80% do valor acumulado; B de 80% até 95%; C restante.
- A classe não deve ser definida como “top 20% dos SKUs” por regra fixa. A quantidade de SKUs em cada classe varia conforme a distribuição dos resultados.
- Produtos com contribuição negativa devem aparecer em grupo de atenção separado (por exemplo, D/Prejuízo) para não distorcer a curva positiva.
- Exibir contribuição individual, percentual, acumulado, classe e período.

### 9.10 Previsão de demanda (fase posterior)

- Começar com baseline ingênuo e média móvel sazonal; comparar com média móvel ponderada e regressão com lags.
- A previsão inicial deve ser por SKU e semana, para quatro semanas futuras, apenas quando existir histórico mínimo suficiente.
- Features possíveis: vendas em `t-1`, `t-7`, média móvel, dia da semana, tendência e sazonalidade mensal.
- Fazer validação temporal (walk-forward/backtesting), sem embaralhar treino e teste.
- Medir MAE e WAPE (ou métrica adequada quando houver zeros); comparar o modelo com baseline.
- Retornar `insufficient_history` quando os dados não forem adequados.
- Mostrar intervalo ou faixa de incerteza quando tecnicamente justificável; nunca apresentar previsão como garantia.
- Registrar versão do modelo, data de treino, features, janela e métricas de validação.

### 9.11 Rentabilidade

- Tela de rentabilidade por SKU com receita, contribuição antes/depois de Ads, margem percentual, COGS, tarifas, frete, imposto, devolução e custo publicitário.
- Drill-down do SKU para anúncios, variações, pedidos e lançamentos que formam o resultado.
- Filtros por conta, site, perfil, origem importada, categoria, marca, campanha, período e cobertura.
- Comparar preço, volume, margem e gasto Ads ao longo do tempo.
- Identificar anúncios com contribuição negativa, ACOS acima do teto de equilíbrio e SKU com receita alta/margem baixa.
- Mostrar componentes ausentes e valor não alocado; não mostrar “margem real” completa quando houver rateio ou custo ausente.

### 9.12 Precificação dinâmica e descontos

- Simulador de preço por SKU/listing, margem alvo, contribuição mínima e teto de desconto.
- Simular múltiplos cenários de preço sem alterar a publicação externa.
- Considerar tarifa por faixa, logística, impostos configurados, custo histórico, promoções e financiador do desconto.
- Permitir carregar tabela de preços atual e histórico por API/ERP/planilha; manter origem e vigência.
- Recomendar revisão quando preço atual ficar abaixo do mínimo ou quando a margem estimada mudar por custo/tarifa.

### 9.13 Catálogo, estoque e alertas

- Cadastro unificado de produto, SKU, variação, catálogo marketplace e anúncios de diferentes contas.
- Associação de anúncios duplicados, equivalentes ou variantes com aprovação do usuário.
- Cobertura de estoque, giro, risco de ruptura, excesso e sugestão de reposição.
- Alertas configuráveis: margem negativa, queda de margem, ACOS acima do equilíbrio, TACOS acima da meta, CPC crescente, conversão em queda, gasto/pacing acima do plano, ruptura, estoque parado, preço abaixo do piso, custo desatualizado, importação incompleta e divergência de conciliação.
- Cada alerta deve guardar regra/versão, condição observada, limite, período, impacto, entidade, origem, severidade, estado e histórico de resolução.

### 9.14 Benchmark de mercado

- Comparar desempenho da conta com a referência `acos_benchmark` da plataforma quando disponível, e com coortes anônimas/fontes licenciadas apenas quando houver amostra e metodologia adequadas.
- ACOS, TACOS e CPC devem ser exibidos separadamente, com definição e fonte de cada comparação.
- Visão de posição relativa: abaixo/na faixa/acima do benchmark; percentis só quando houver amostra suficiente.
- Filtrar por site, categoria, período, estratégia, tipo de campanha e moeda.
- Mostrar cobertura, data, quantidade aproximada de participantes e limitações; não revelar valores ou identidade de concorrentes individuais.

### 9.15 Multi-conta, ERP e consolidação

- Um workspace pode ter várias contas Mercado Livre do mesmo vendedor e vários perfis importados/ERP.
- Exibir consolidado do vendedor e permitir abrir cada conta individualmente. Não somar moedas/sites diferentes sem conversão e regra explícita.
- Criar framework de adaptadores ERP, com contratos canônicos para produtos, SKUs, pedidos, estoque, custos, pagamentos e lançamentos. Começar com importação/consulta somente leitura.
- Resolver IDs do ERP e do marketplace com tabelas de vínculo; conflitos não podem ser sobrescritos silenciosamente.
- Uma integração ERP pode ser substituída por importação CSV/XLSX com o mesmo contrato canônico.

### 9.16 Servidor MCP do vendedor

O produto deve fornecer um servidor MCP próprio para permitir que o vendedor conecte assistentes/clients compatíveis e consulte, com autorização, os dados consolidados de todas as contas e perfis aos quais aquele usuário já tem acesso.

- O MCP chama serviços/camada semântica da aplicação; não acessa diretamente o banco com credenciais amplas e não executa SQL arbitrário fornecido pelo modelo.
- Suportar transporte local `stdio` para OpenCode e transporte remoto oficial suportado pelo SDK (preferencialmente Streamable HTTP) para clients hospedados, após validar a versão atual do protocolo.
- Autenticação por principal/usuário, tokens curtos e escopos; `workspace_id`, `account_id` e `profile_id` são limitados no servidor conforme as permissões do principal.
- Consultas consolidadas entre contas são permitidas apenas para contas autorizadas pelo mesmo usuário/workspace; preservar moeda/site por dimensão e exigir conversão explícita.
- Expor ferramentas read-only para consultas analíticas, recursos para catálogo/definições/cobertura e prompts de diagnóstico. Operações de escrita ficam fora da primeira versão.
- Toda invocação deve ser auditada com client, usuário, ferramenta, filtros, contas abrangidas, volume de dados e horário. Não incluir tokens, dados pessoais desnecessários ou payloads brutos completos.
- O usuário deve visualizar quais ferramentas estão disponíveis e quando uma ferramenta é chamada. Qualquer futura operação que altere orçamento, preço, anúncio ou dados deve exigir confirmação humana explícita e escopo separado.

Contrato e catálogo de ferramentas em `MCP.md`.

### 9.17 Análise descritiva — “o que aconteceu?”

- Mostrar vendas, receita líquida, recebimentos/liquidações, contribuição, gastos, margem, Ads, estoque e conversão conforme a cobertura disponível.
- Fornecer comparações entre períodos equivalentes, evolução diária/semanal/mensal, rankings, distribuições, percentis e Pareto/ABC.
- Usar waterfall para demonstrar a passagem de receita até contribuição, separando custos conhecidos, estimados e ausentes.
- Permitir decompor conta -> campanha -> grupo -> anúncio -> listing -> SKU somente onde os vínculos e fatos existirem.
- Todo total deve permitir abrir registros/fatos de origem ou explicar a limitação do drill-down.

### 9.18 Análise exploratória — “quais padrões existem?”

- Disponibilizar profiling de variáveis, distribuição, histograma, boxplot, dispersão, heatmap de correlação, coortes e comparação de segmentos.
- Calcular Pearson/Spearman somente quando a natureza dos dados e pressupostos forem compatíveis; exibir número de observações, campos faltantes e filtros.
- Permitir descobrir relações entre preço, desconto, visitas, cliques, conversão, Ads, margem, giro, estoque e categoria sem fixar previamente uma hipótese.
- Permitir salvar uma hipótese/visualização e reproduzi-la em outro período.
- Marcar associações exploratórias como hipótese, não como causa nem recomendação automática.

### 9.19 Análise diagnóstica — “por que mudou?”

- Comparar baseline e período corrente com mesma duração, moeda, grão, escopo, janela de atribuição e critérios de inclusão.
- Decompor variação de contribuição em volume, preço/mix, descontos, COGS, tarifas, frete, tributos, devoluções e Ads, na medida em que existam os dados necessários.
- Identificar fatores contribuintes, anúncios com contribuição pós-Ads negativa, custo por clique crescente, conversão em queda, estoque indisponível e mudanças de composição.
- Exibir diferença de reconciliação e problemas de qualidade como causas técnicas potenciais separadas de fatores comerciais.
- Usar linguagem “associado à variação”/“contribuiu para a diferença” por padrão. Afirmar causalidade somente com experimento ou método causal, premissas e limitações documentados.

### 9.20 Análise preditiva — “o que pode acontecer?”

- Prever demanda por SKU, receita, unidades, gasto Ads, receita atribuída, margem e cobertura/risco de ruptura conforme o histórico disponível.
- Começar com baseline ingênuo/sazonal e médias móveis; adicionar regressão com lags ou modelos mais complexos apenas se melhorarem backtesting.
- Usar validação temporal walk-forward, nunca split aleatório; reportar MAE e WAPE (ou métrica apropriada quando o denominador é zero/baixo), viés e comparação com baseline.
- Exibir previsão pontual e faixa de incerteza somente quando o intervalo estiver calibrado, além de janela de treino, horizonte, frequência, versão do modelo e data de atualização.
- Retornar `insufficient_history`, `unstable_series` ou `unavailable` quando não houver dados suficientes; não preencher períodos ausentes com zeros sem política explícita.
- Cenários de orçamento e preço são simulações, não previsões. Não executar alteração externa automaticamente com base em forecast.

### 9.21 Workbench de análises e resultados

A área “Análises” deve oferecer quatro modos claros: **Descrever, Explorar, Diagnosticar e Prever**. O usuário pode partir de modelos prontos (rentabilidade, publicidade, vendas, estoque, preço) ou montar uma análise com métricas/dimensões permitidas no catálogo.

Cada resultado deve mostrar: pergunta/título; tipo; filtros; período; grão; moeda/fuso; fontes; amostra; frescor; cobertura; qualidade; metodologia; versão; avisos; visualizações adequadas; tabela de detalhes; drill-down/lineage; ações de completar dados; salvar e exportar. Guardar `analysis_run_id` e `query_fingerprint` para reproduzir a consulta.

## 10. API interna da aplicação

Versionar rotas como `/api/v1`. O backend deve validar permissões de workspace/conta em todas as consultas.

### 10.1 Contas e sincronização

- `GET /api/v1/accounts` — contas conectadas e estado da integração.
- `POST /api/v1/accounts/connect` — iniciar OAuth.
- `GET /api/v1/accounts/callback` — receber retorno OAuth.
- `DELETE /api/v1/accounts/{account_id}` — desconectar conta.
- `POST /api/v1/accounts/{account_id}/sync` — solicitar sincronização.
- `GET /api/v1/accounts/{account_id}/sync-jobs` — histórico e estado das sincronizações.

### 10.2 Dashboard e vendas

- `GET /api/v1/dashboard/summary`
- `GET /api/v1/sales/orders`
- `GET /api/v1/sales/orders/{order_id}`
- `GET /api/v1/sales/timeseries`

### 10.3 Catálogo e custos

- `GET /api/v1/catalog/products`
- `GET /api/v1/catalog/listings`
- `POST /api/v1/catalog/products/{product_id}/costs`
- `POST /api/v1/catalog/costs/import`
- `GET /api/v1/catalog/products/{product_id}/profitability`

Rotas implementadas para a visão gerencial por SKU:

- `GET /api/v1/skus/portfolio` — agregação por SKU com `search`, `signal`,
  `cluster`, `sort`, `order`, `page`, `page_size` e `currency` opcional.
  Retorna totais do recorte, totais filtrados, facetas, registros sem SKU,
  qualidade, origem, período, `data_as_of` e `metric_catalog_version`.
- `GET /api/v1/skus/{sku}` — detalhe com ponte de custos, fatos por anúncio,
  destaques de decisão, fórmulas e lineage.

Dinheiro é serializado como string decimal; razões são calculadas entre somas.
Recortes com moedas diferentes retornam `409` até que uma moeda seja escolhida.

### 10.4 Financeiro

- `GET /api/v1/finance/summary`
- `GET /api/v1/finance/entries`
- `GET /api/v1/finance/reconciliation`
- `GET /api/v1/finance/unit-economics`

### 10.5 Publicidade, hierarquia e indicadores

- `GET /api/v1/advertising/campaigns`
- `GET /api/v1/advertising/campaigns/{campaign_id}`
- `GET /api/v1/advertising/campaigns/{campaign_id}/ad-groups`
- `GET /api/v1/advertising/campaigns/{campaign_id}/ads`
- `GET /api/v1/advertising/campaigns/{campaign_id}/metrics`
- `GET /api/v1/advertising/ad-groups/{ad_group_id}/metrics`
- `GET /api/v1/advertising/ads/{ad_id}/metrics` (somente quando a fonte disponibilizar granularidade por anúncio)
- `GET /api/v1/advertising/metrics` (filtros por campaign_id, ad_group_id, ad_id/listing_id, nível, período, fonte e janela de atribuição)
- `POST /api/v1/advertising/metrics` — registrar fato de Ads declarado pela fonte, com janela, regra de atribuição, vendas diretas/indiretas/halo e participação de impressões; o sistema não infere nem rateia.
- `GET /api/v1/advertising/attribution-policy` — regras de janela e atribuição documentadas por produto (Product, Display e Brand Ads).
- `GET /api/v1/analytics/visits`
- `GET /api/v1/analytics/abc`
- `GET /api/v1/analytics/anomalies`
- `GET /api/v1/analytics/forecasts` (fase posterior)

### 10.6 Gestão de recursos financeiros de publicidade
- `GET /api/v1/advertising/budgets/summary` — visão do envelope, alocações, consumo e saldo.
- `GET /api/v1/advertising/budgets/pools` — listar envelopes/fundos internos.
- `POST /api/v1/advertising/budgets/pools` — criar envelope de verba planejada.
- `GET /api/v1/advertising/budgets/plans` — listar planos e versões.
- `POST /api/v1/advertising/budgets/plans` — criar plano de distribuição.
- `POST /api/v1/advertising/budgets/plans/{plan_id}/approve` — aprovar versão de plano.
- `GET /api/v1/advertising/budgets/allocations` — consultar alocações por campanha/grupo/anúncio.
- `POST /api/v1/advertising/budgets/allocations` — criar alocação ou subalocação.
- `POST /api/v1/advertising/budgets/allocations/{allocation_id}/transfer` — transferir verba com movimento de débito/crédito atômico.
- `POST /api/v1/advertising/budgets/allocations/{allocation_id}/release` — liberar verba reservada/alocada ainda não consumida.
- `GET /api/v1/advertising/budgets/ledger` — livro de movimentos imutáveis.
- `GET /api/v1/advertising/budgets/spend` — listar gasto efetivo apurado, separado da alocação.
- `POST /api/v1/advertising/budgets/spend` — registrar gasto efetivo com escopo `ad` ou `campaign_unallocated`; apenas gasto confirmado entra em custos/margem e nenhum valor é rateado entre anúncios.
- `GET /api/v1/advertising/campaigns/{campaign_id}/budget-performance` — orçamento interno, budget da plataforma, gasto efetivo, pacing, receita e margem.
- `GET /api/v1/advertising/ads/{ad_allocation_id}/performance` — verba subalocada, gasto e receita do próprio anúncio, sem herdar totais da campanha; aceita `metrics_ad_id` quando o identificador da fonte difere do listing.
- `POST /api/v1/advertising/budgets/scenarios` — simular redistribuição sem alterar plano ativo.
- `POST /api/v1/advertising/budgets/scenarios/{scenario_id}/apply` — aplicar cenário somente ao plano interno, após aprovação.

### 10.7 Importação, pipeline e fontes de dados

- `GET /api/v1/data-sources` — listar origens e perfis do workspace.
- `POST /api/v1/profiles` — criar perfil operacional local sem OAuth.
- `POST /api/v1/imports/preview` — enviar arquivo e retornar abas/tabelas, cabeçalhos e amostra sem persistir dados de domínio.
- `POST /api/v1/imports/export-report` — revalidar o arquivo/mapeamento aprovado e gerar pacote ZIP temporário com resumo, dados normalizados validados, série temporal, tabelas agregadas disponíveis, pontos de decisão e manifesto de proveniência; CSVs neutralizam células interpretáveis como fórmulas. Rejeitar dados inválidos; não persistir nem publicar o lote.
- `POST /api/v1/imports/combine-preview` — implementação atual de prévia temporária para duas bases: staging DuckDB em memória, junção `FULL OUTER` por chaves textuais estáveis, validação de cardinalidade, reconciliação de linhas e até 20 registros de amostra. Exige confirmações explícitas de origem/perfil e relacionamento; preserva não correspondências e lineage de cada arquivo. Não publica, persiste nem calcula métricas. A junção usa igualdade exata após aparar espaços externos e diferencia maiúsculas/minúsculas; chaves pessoais e títulos/nomes são recusados.
- `POST /api/v1/imports/validate` — validar mapeamento, tipos, chaves e relações em staging.
- `POST /api/v1/imports/commit` — confirmar e gravar lote validado com estratégia explícita.
- `GET /api/v1/imports/{batch_id}` — estado, progresso, totais e cobertura do lote.
- `GET /api/v1/imports/{batch_id}/errors` — listar/baixar erros e avisos por linha.
- `POST /api/v1/imports/{batch_id}/reprocess` — reprocessar com mapeamento corrigido, sem duplicação.
- `DELETE /api/v1/imports/{batch_id}` — remover dados derivados daquele lote com confirmação e regras de integridade; não tocar no arquivo original nem em dados de outras origens.
- `GET /api/v1/analytics/data-coverage` — informar datasets, período, última atualização e campos ausentes.
- `GET /api/v1/pipeline/runs` — histórico de execuções, status, duração e qualidade.
- `GET /api/v1/pipeline/runs/{run_id}` — etapas, dependências, contagens e erros.
- `POST /api/v1/pipeline/runs/{run_id}/retry` — reexecutar etapa falha de modo idempotente.
- `GET /api/v1/metrics/catalog` — catálogo semântico de KPIs, fórmulas, grão, unidade, filtros e versão.
- `POST /api/v1/analytics/knowledge/query` — recuperar definições e salvaguardas dos catálogos locais, com trechos citados; perguntas sem evidência retornam `insufficient_context`.
- `POST /api/v1/relationships/resolve` — confirmar vínculo de entidade não resolvida.

Na busca de conhecimento, limitar a pergunta a 500 caracteres e as fontes a cinco. A recuperação lexical sobre os catálogos aprovados não lê dados brutos importados nem usa serviço de IA externo. Ela explica semântica e limites; nunca calcula ou substitui métricas, que continuam sob responsabilidade do pipeline determinístico.

### 10.8 Contrato comum das consultas

Quando aplicável, aceitar filtros consistentes:

- `workspace_id` (derivado da sessão, nunca confiado cegamente do cliente);
- `profile_id` e `data_source_id` opcionais;
- `account_id` opcional, aplicável apenas a contas conectadas; filtros ausentes não devem excluir dados importados sem vínculo;
- `date_from`, `date_to`;
- `timezone` (derivado da conta, com override controlado);
- `currency`;
- `product_id`, `seller_sku`, `listing_id`, `campaign_id`, `ad_group_id`, `ad_id`;
- `metric_grain`, `attribution_window`, `source_type`;
- `status`, `category_id`;
- `page`, `page_size`, `sort_by`, `sort_order`.

Não aceitar filtros de conta que o usuário não tenha permissão para consultar. Usar paginação no servidor; limitar `page_size`; definir ordenação permitida para evitar SQL injection. Para agregações, devolver metadados de período, moeda, filtros aplicados e qualidade/cobertura dos dados.

### 10.9 Rentabilidade, precificação, estoque e alertas

- `GET /api/v1/profitability/summary` — resultado e cobertura por perfil/conta/período.
- `GET /api/v1/profitability/skus` — rentabilidade paginada por SKU.
- `GET /api/v1/profitability/skus/{sku_id}` — composição e proveniência da margem.
- `GET /api/v1/profitability/listings/{listing_id}` — resultado por anúncio quando houver granularidade adequada.
- `GET /api/v1/profitability/diagnostics` — anúncios/campanhas que consomem contribuição.
- `GET /api/v1/pricing/products/{product_id}/simulation` — simular preços, margens e descontos.
- `POST /api/v1/pricing/simulations` — criar cenário de precificação sem escrever na plataforma.
- `GET /api/v1/inventory/coverage` — estoque vendável, giro e duração estimada.
- `GET /api/v1/alerts` — listar alertas por severidade/entidade/status.
- `POST /api/v1/alerts/rules` — criar regra configurável.
- `PATCH /api/v1/alerts/{alert_id}` — reconhecer/resolver alerta, mantendo auditoria.

### 10.10 Benchmark, ERP, MCP e exportações

- `GET /api/v1/benchmarks/availability` — fontes, métricas, categoria, período e cobertura disponíveis.
- `GET /api/v1/benchmarks/category` — comparar ACOS/TACOS/CPC quando existir fonte elegível; retornar `benchmark_unavailable` quando não houver.
- `GET /api/v1/integrations/erp` — conectores e capacidades.
- `POST /api/v1/integrations/erp/{provider}/connect` — iniciar autorização/configuração do conector.
- `POST /api/v1/integrations/erp/{connector_id}/sync` — sincronização somente leitura.
- `GET /api/v1/integrations/erp/{connector_id}/reconciliation` — diferenças entre ERP e domínio.
- `POST /api/v1/exports` — criar export assíncrono com filtros e versão semântica.
- `GET /api/v1/exports/{export_id}` — estado, metadados e link de download autorizado.
- `GET /api/v1/exports/{export_id}/manifest` — fontes, métricas, filtros, cobertura, lineage e reconciliação.
- `/mcp` — endpoint MCP remoto, se o deployment utilizar Streamable HTTP; o transporte stdio local é empacotado separadamente e reutiliza os mesmos serviços/domínio.

MCP não substitui a API REST interna. A API REST serve à aplicação; MCP expõe um conjunto restrito de ferramentas semânticas para clients de IA.


### 10.11 Consulta semântica, visualizações e qualidade
- `GET /api/v1/metrics/catalog` — catálogo completo e versões disponíveis.
- `GET /api/v1/metrics/{metric_id}` — fórmula, unidade, grão, agregação, origem e cobertura.
- `POST /api/v1/analytics/query` — consulta semântica limitada por métricas/dimensões/filtros permitidos; não recebe SQL arbitrário.
- `GET /api/v1/analytics/query-runs/{query_id}` — fingerprint, estado, duração, metadados e avisos da consulta.
- `GET /api/v1/analytics/data-quality` — qualidade por dataset/perfil/período, incluindo chaves, órfãos, fan-out e reconciliação.
- `GET /api/v1/analytics/lineage/{dataset_or_metric_id}` — fontes, lotes, transformações e métricas dependentes.
- `GET /api/v1/analytics/visualization-data/{visual_id}` — resultado semântico pronto para gráfico, com unidade, série, eixos, agregação e cobertura.
- `GET /api/v1/analytics/exports/powerbi` — gerar pacote de dados/medidas DAX quando o módulo Power BI estiver habilitado.

O `POST /analytics/query` aceita somente nomes de métricas/dimensões publicados no catálogo e filtros tipados. A API valida autorização, limites, compatibilidade de grão, moeda, timezone, janela de atribuição e tamanho de resultado antes de executar.

### 10.12 Execução e consulta de análises

- `GET /api/v1/analytics/analysis-types` — lista descritiva, exploratória, diagnóstica e preditiva e seus requisitos.
- `POST /api/v1/analytics/analysis-runs` — executar análise por template ou consulta semântica validada; retornar `analysis_run_id` e status.
- `GET /api/v1/analytics/analysis-runs/{analysis_run_id}` — consultar estado, metodologia, cobertura, qualidade e resultados.
- `GET /api/v1/analytics/analysis-runs/{analysis_run_id}/lineage` — fontes, lotes, versões e transformações utilizadas.
- `POST /api/v1/analytics/analysis-runs/{analysis_run_id}/reproduce` — recriar execução com o mesmo contexto; se dados mudaram, criar nova execução vinculada à anterior.
- `GET /api/v1/analytics/analysis-runs/{analysis_run_id}/outputs` — métricas, tabela, séries, achados, previsão ou artefatos.

### 10.13 Complementação manual e qualidade dos dados

- `GET /api/v1/manual-data/catalog` — campos que podem ser complementados e respectivas validações.
- `GET /api/v1/manual-data/gaps` — pendências por perfil, entidade, campo e impacto nas métricas.
- `POST /api/v1/manual-data/entries/validate` — validar formulário/lote antes de salvar.
- `POST /api/v1/manual-data/entries` — criar entrada manual em estado draft/pending_review.
- `POST /api/v1/manual-data/entries/bulk` — importar complementos por template CSV/XLSX.
- `POST /api/v1/manual-data/entries/{entry_id}/approve` — aprovar suplemento/correção conforme permissão.
- `POST /api/v1/manual-data/entries/{entry_id}/reject` — rejeitar, preservando histórico.
- `GET /api/v1/manual-data/entries` e `GET /api/v1/manual-data/entries/{entry_id}/history` — consultar valor atual e histórico de eventos.
- `GET /api/v1/manual-data/impact/{entry_id}` — mostrar marts, métricas, alertas e análises impactadas antes/depois da aprovação.

O padrão é preencher somente valores ausentes. Conflitos exigem resolução. Nenhum endpoint deve atualizar uma resposta da API ou o arquivo original.

## 11. Interface e visualizações

### 11.1 Estrutura inicial de navegação

> **Alvo:** a lista abaixo descreve a navegação planejada. A entrega atual tem 16 itens em quatro grupos (Hoje; Analisar: Meu negócio, Indicadores, Resultado mensal, Publicidade, Produtos, Lucro por pedido, Análises; Planejar: Ferramentas, Rotinas, Metas e entradas, Verba de Ads, Promoções; Dados: Importar planilhas, Minha empresa, Configurações). Rentabilidade, Vendas, Estoque, Financeiro, Benchmark e Alertas ainda não são telas dedicadas.

1. Visão geral
2. Rentabilidade
3. Vendas
4. Central de SKUs (catálogo e anúncios)
5. Publicidade e orçamento
6. Precificação e descontos
7. Estoque e reposição
8. Financeiro
9. Benchmark de mercado
10. Alertas
11. Análises e exportações
12. Importação de dados
13. Contas, ERP, MCP e integrações / configurações

### 11.2 Componentes obrigatórios

- Seletor global de perfil/origem e intervalo de datas; conta conectada deve ser apenas uma das opções de origem.
- Centro de importação com upload, seleção de aba/tabela, pré-visualização, mapeamento de colunas, validação e confirmação do lote.
- Histórico de importações, status, cobertura temporal, erros por linha e opção de reprocessar/remover lote.
- Indicador claro de modo atual: conta conectada ou dados importados sem vínculo.
- Filtros combináveis e botão para limpar filtros.
- Cards de KPI com valor, comparação, unidade, moeda e status de qualidade.
- Relatórios finais com observações específicas do modelo, premissas, limitações, reconciliação e proveniência; permitir imprimir/salvar dashboards em PDF e exportar dados validados em CSV (reunidos em pacote ZIP) sem divergência semântica.
- Gráficos com tooltip, legenda, escala coerente e estado sem dados.
- Tabelas com paginação, ordenação, seleção de colunas e exportação.
- Drill-down a partir de gráfico/KPI para os registros de origem.
- Estados de carregamento, erro, sincronização incompleta e ausência de permissão.
- Indicador explícito quando um valor for estimado ou estiver incompleto.

### 11.3 Visualizações prioritárias

- Hierarquia navegável de publicidade: campanha -> grupo -> anúncio, exibindo o grão real da métrica e identificando valores não alocados.
- Painel de orçamento: envelope, alocação por campanha, subalocação por anúncio/grupo, gasto efetivo, saldo e pacing, com drill-down até os movimentos do ledger.
- Painel de reconciliação: totais da fonte, totais normalizados, diferenças, métricas derivadas e cobertura por nível.
- Rentabilidade por SKU com drill-down financeiro e estado de completude.
- Central de SKUs: mapa de risco (dependência de Ads × margem pós-Ads), tabela server-side e drawer com ponte de custos, mídia por anúncio e proveniência.
- Diagnóstico de contribuição pós-Ads e ACOS de equilíbrio por anúncio/campanha.
- Precificação e descontos: preço atual, piso, preço sugerido e simulações.
- Estoque: cobertura em dias, giro, lead time e risco de ruptura.
- Benchmark: referência da plataforma, coorte agregada ou fonte externa, sempre identificada.
- Alertas priorizados por impacto financeiro, urgência e qualidade do dado.
- Centro de exportação com manifesto de filtros, fórmulas, versão, cobertura e proveniência.

- Série temporal de receita, pedidos e margem.
- Barras de contribuição por produto/SKU/categoria.
- Matriz de margem percentual × giro de estoque.
- Dispersão: eixo X = giro; eixo Y = margem de contribuição; tamanho do ponto = receita ou unidades (definir no gráfico).
- Pareto/Curva ABC com contribuição acumulada.
- Funil separado para Product Ads e visitas de publicação.
- Composição de despesas variáveis por tipo.
- Tabela financeira detalhada com conciliação e origem do lançamento.

Não usar apenas cores para comunicar situação; sempre incluir rótulo, valor ou ícone acessível. Gráficos devem respeitar filtros globais.


### 11.4 Contrato de precisão para todas as telas

Toda consulta que alimenta KPI, tabela, gráfico, alerta, drill-down ou exportação deve carregar o mesmo contrato:

- `metric_id` e `metric_catalog_version`;
- filtros normalizados e `query_fingerprint`;
- grão de saída, dimensões e método de agregação;
- moeda, timezone e período;
- `data_as_of` e `calculated_at`;
- cobertura `complete_actual`, `partial_actual`, `manual_completed`, `estimated` ou `unavailable`; frescor (`fresh`, `stale`, `unknown`) em campo separado;
- qualidade, avisos, reconciliações e lineage;
- numerador/denominador (quando aplicável) e valores originais sem arredondamento.

Regras obrigatórias:
1. Gráfico e tabela equivalentes devem consumir a mesma consulta semântica; não manter cálculos separados por tela.
2. A mesma seleção global de período, perfil/conta, origem, moeda e filtros deve ser aplicada de maneira idêntica em todos os componentes.
3. Ordenação, filtros e paginação de grandes datasets são server-side; facetas e totais representam o dataset filtrado completo, não só a página carregada.
4. O frontend não converte `null` em zero e não usa `Number` para operações monetárias. Dinheiro é serializado sem perda e apenas formatado no cliente.
5. Tooltips explicam fórmula, unidade/moeda, período, grão, fonte, atualização e estado real/estimado.
6. Gráficos não devem interpolar lacunas como se fossem observações reais; pontos ausentes devem ficar explicitamente ausentes.
7. Os totais dos cards, séries, tabelas e exports devem reconciliar no mesmo escopo e versão semântica.
8. A tela precisa oferecer drill-down/lineage ou explicar por que o detalhamento não está disponível.
9. Estados loading, empty, partial, stale, unavailable, error e permission denied seguem componentes comuns.
10. Acessibilidade: contraste, teclado, descrição dos eixos, rótulos e indicação textual além de cor.

A stack inicial de visualização é Apache ECharts para gráficos, TanStack Query para consultas/cache, TanStack Table para estado tabular e TanStack Virtual para listas extensas. A seleção de versões deve ser validada com Context7 antes da instalação.

### 11.5 Experiência profissional de análise e complementação

- Manter uma barra de filtros global persistente com workspace/perfil/origem, conta opcional, período, comparação, moeda e timezone; filtros aplicados devem ser visíveis e removíveis individualmente.
- Separar navegação gerencial (Visão geral, Rentabilidade, Vendas, Publicidade/Orçamento, Catálogo, Estoque, Preço, Financeiro) da área analítica (Descrever, Explorar, Diagnosticar, Prever).
- Usar progressive disclosure: começar por resumo, permitir expandir metodologia, composição financeira, registros e linhagem. Não sobrecarregar todas as telas com todos os gráficos.
- Quando indicador estiver incompleto, mostrar qual campo/dataset falta, quantas entidades são afetadas e uma ação “Completar dados” que abra formulário já contextualizado.
- Na entrada manual, exibir origem atual e valor ausente/conflitante, período de validade, unidade/moeda, regra de aprovação e impacto esperado antes de confirmar.
- Não misturar valores `API`, `importado`, `manual`, `derivado` e `estimado` sem legenda e detalhe de proveniência.
- Oferecer modelos de análise por objetivo, salvar visualizações, comparar execuções e exportar o manifesto completo.
- Toda análise exploratória/diagnóstica/preditiva deve explicar sua metodologia em linguagem de negócio e mostrar amostra, limitações e avisos.
- Garantir responsividade, acessibilidade por teclado, labels, contraste e alternativa tabular acessível para cada gráfico.
- Centralizar tokens e primitivas de apresentação em `src/design-system` e formatadores decimais exatos em `src/lib/format.ts`; componentes não fazem aritmética financeira nem convertem `null` em zero.
- Toda tela de decisão deve exibir uma faixa de contexto com período, moeda, origem, cobertura, `data_as_of` e versão do catálogo semântico.

## 12. Segurança, privacidade e conformidade

- Segredos e tokens somente no backend, criptografados em repouso e protegidos em trânsito por TLS.
- Nunca inserir credenciais reais em repositório, arquivo de configuração versionado, frontend, prompt, log ou fixture de teste.
- Manter `.env.example` com nomes de variáveis sem valores reais e `.env` fora do Git.
- Validar `state` no OAuth; validar origem/autenticidade das notificações conforme mecanismo recomendado pelo Mercado Livre.
- Implementar RBAC mínimo por workspace (owner/admin/analyst/viewer) antes de permitir vários usuários.
- Aplicar isolamento de tenant em consultas, jobs, exports, cache e logs.
- Minimizar e mascarar dados pessoais; não expor dados do comprador nos dashboards analíticos.
- Definir política de retenção e exclusão para payloads brutos, tokens, eventos, arquivos importados, lotes e dados operacionais.
- Tratar arquivos enviados como conteúdo não confiável; validar tipo real, tamanho e conteúdo, não executar macros, fórmulas, scripts nem links externos.
- Impedir que o modo de importação leia `.env`, tokens ou credenciais do vendedor; o fluxo deve funcionar sem segredos do Mercado Livre.
- Garantir que operações de importação nunca escrevam na conta Mercado Livre nem no arquivo original.
- Auditar ações sensíveis, alteração de COGS, impostos, associação SKU-produto e desconexão de conta.
- Exigir aprovação humana para qualquer funcionalidade futura de escrita na conta Mercado Livre.
- MCP deve autenticar cada principal, limitar ferramentas por escopo e por workspace, validar contas permitidas em toda chamada e aplicar rate limits. Nunca confiar em `workspace_id`/`account_id` enviado pelo modelo sem autorização server-side.
- Não expor tools de SQL arbitrário, leitura de filesystem, tokens, segredos, dados pessoais de compradores ou payload bruto ilimitado.
- Para benchmarks entre clientes, compartilhar dados somente com opt-in explícito, agregação/anonymização e limiar mínimo de coorte; permitir revogação e exclusão das contribuições futuras conforme política de retenção.

## 13. Desempenho, escala e observabilidade

- Suportar pelo menos 10.000 anúncios/SKUs sem carregar todos os registros no navegador.
- Paginação, busca e ordenação devem ocorrer no backend/banco.
- Agregar no PostgreSQL; criar índices e, quando necessário, tabelas agregadas/materialized views com política de atualização.
- Evitar N+1 queries e chamadas externas dentro de renderização de tela.
- Usar cache apenas para dados cuja invalidação esteja definida; incluir conta, período, moeda e filtros na chave.
- Separar tempo de sincronização da latência de consulta do dashboard.
- Registrar métricas de duração de jobs, erros por endpoint, 429, volume sincronizado e atraso de atualização.
- Medir latência e frescor por origem/dataset/fato; exibir `data_as_of` e `calculated_at` no dashboard e nas exportações.
- Recalcular marts de rentabilidade incrementalmente após eventos relevantes e executar reconciliação completa programada.
- Monitorar qualidade do mapeamento, campos desconhecidos, cardinalidade de joins, fan-out, fatos sem dimensão e diferenças de reconciliação.
- Monitorar invocações MCP, duração, volume retornado, bloqueios por permissão e erros por ferramenta.
- Definir health checks para API, worker, Redis e banco.
- Instrumentar FastAPI, SQLAlchemy e workers com OpenTelemetry (traces/metrics) e correlação por `request_id`, `pipeline_run_id` e `query_fingerprint`.
- Coletar p50/p95 de consultas, tempo de renderização, cache hit/miss, duração/retentativas de jobs, atraso da fila e frescor por fonte/dataset.
- Usar Prometheus/Grafana ou backend OTLP selecionado pelo operador; não fixar fornecedor no domínio.
- Registrar eventos de lineage compatíveis com OpenLineage em fase posterior, sem abandonar o lineage detalhado já persistido no produto.

## 14. Estratégia de testes

### 14.1 Testes unitários

- Fórmulas financeiras com casos normais, zero, valores negativos, descontos, devoluções, dados ausentes e moedas diferentes.
- Curva ABC com contribuição positiva, negativa, zero e distribuição concentrada.
- Outliers com desvio padrão zero, série curta, sazonalidade e valores extremos.
- Paginação, deduplicação, refresh token rotativo e mapeamento de erros.
- Parser CSV/XLSX com delimitadores, BOM, decimal brasileiro, datas, múltiplas abas, tabelas nomeadas, cabeçalho deslocado e células vazias.
- Mapeamento de colunas, staging, linhas inválidas, chave ausente, duplicidade, reprocessamento e estratégias append/upsert/replace_snapshot.
- Verificar que importação não faz chamadas à API externa e não altera arquivo de origem.
- Testar inferência de esquema, grão, chave candidata, relações 1:N/N:N, confiança de mapeamento e bloqueio de relacionamento ambíguo.
- Testar detecção de layout wide/matricial, unpivot, totais/subtotais e reprocessamento.
- Testar ausência de fan-out em joins entre fatos, SCD/vigência de SKU-custo-preço-campanha e preservação de lineage.
- Testar recomputação de rentabilidade após mudanças de COGS, taxa, frete, devolução e Ads; estados complete/partial/estimated/unavailable.
- Testar precificação com tarifas por faixa, descontos por financiador, margem alvo e preço mínimo.
- Testar dias de cobertura com estoque zero, vendas zero, histórico curto, sazonalidade e estoque reservado.
- Testar benchmarking sem amostra, coorte abaixo do limiar, métricas incompatíveis, moedas/sites diferentes e referência `acos_benchmark` identificada corretamente.
- Testar isolamento MCP entre workspaces/contas, escopos, revogação, ferramentas read-only, audit trail e ausência de SQL arbitrário.
- Testar exportação reproduzível com manifesto, precisão Decimal, dados parcialmente disponíveis e formula injection.

- Testar que cada `metric_id` tem definição única e que o catálogo é versionado; validar regras ratio-of-sums, snapshots e valores ausentes.
- Testar paridade SQL/Python/API/MCP/export; DAX entra na matriz quando Power BI estiver habilitado.
- Usar Hypothesis para propriedades financeiras (não negatividade quando aplicável, identidade de decomposição, invariância de razão sob escala, idempotência e reconciliação).
- Testar consistência de query fingerprint, filtros globais, moeda, timezone e versão semântica entre cards/gráficos/tabelas.
- Testar snapshots visuais com timezone/locale/dados fixos e acessibilidade básica.

### 14.2 Testes de integração

- OAuth com respostas simuladas e rotação concorrente de refresh token.
- Importação sem `marketplace_account_id`, sem OAuth e com credenciais de integração ausentes.
- Importação de múltiplos arquivos em um perfil local e manutenção de proveniência por lote.
- Relacionamento entre pedidos e itens por IDs estáveis, com SKUs ausentes/reutilizados e links não resolvidos.
- Importação repetida do mesmo pedido sem duplicação.
- Atualização de pedido após cancelamento/devolução.
- Relações entre pedido, itens, anúncio, produto, envio e lançamento financeiro.
- Isolamento entre duas contas e dois workspaces.
- Tratamento de timeout, HTTP 429, 5xx, falta de permissão e token revogado.

### 14.3 Testes ponta a ponta

- Criar workspace e perfil local sem conectar conta.
- Importar CSV/XLSX, mapear colunas, validar e confirmar lote.
- Abrir dashboards e filtrar dados importados sem OAuth.
- Conectar conta de teste (fluxo separado e opcional).
- Executar sincronização inicial.
- Importar custos.
- Abrir dashboard, filtrar por período/SKU e navegar até os registros de origem.
- Exportar tabela.
- Desconectar e verificar o estado da conta.

Criar fixtures anonimizadas baseadas em respostas documentadas. Não depender de conta real em testes automatizados de rotina.

## 15. Roadmap de desenvolvimento

### Fase 0 — Descoberta técnica e contratos de dados

- Definir os datasets canônicos e contratos de importação.
- Criar arquivos de exemplo sintéticos para produtos, pedidos, itens, pagamentos, tarifas, Ads, visitas, estoque e custos.
- Testar leitura de CSV/XLSX e PDF digital tabular, tabelas nomeadas, relatórios matriciais, mapeamento, staging e deduplicação.
- Definir camadas Bronze/Silver/Gold, contratos de dados, dicionário de colunas e catálogo de métricas.
- Criar fixture que reproduza o relatório diário de Ads fornecido pelo usuário e validar totais e fórmulas.
- Em trilha separada, confirmar aplicação no DevCenter, OAuth, callback, site, permissões e recursos atuais da API.
- Registrar limitações reais por endpoint, exportação e conta; criar ADRs para decisões ainda abertas.

**Saída:** especificação dos datasets e prova de importação offline sem OAuth. A prova OAuth é complementar, não bloqueia o modo de planilhas.

### Fase 1 — Fundação e modo sem vínculo

- Repositório, ambiente local, Docker Compose, FastAPI e React.
- PostgreSQL, SQLAlchemy e Alembic.
- Autenticação da aplicação/workspace, perfis operacionais locais e origens de dados.
- Centro de importação CSV/XLSX, tabelas estruturadas, pré-visualização, mapeamento, staging, validação e importação transacional.
- Persistência de proveniência, idempotência, erros, reprocessamento e cobertura dos dados.

**Saída:** usuário consegue usar o núcleo do sistema somente com planilhas, sem conectar ou alterar sua conta Mercado Livre.

### Fase 2 — Modelo analítico comum e integração opcional

- Normalização de produtos, anúncios, campanhas, grupos, pedidos, itens, pagamentos, envios, lançamentos e métricas provenientes dos arquivos.
- Pipeline Bronze/Silver/Gold com Polars, DuckDB, Pandera e transformações SQL; introduzir dbt quando os marts estiverem definidos.
- Tabelas relacionais, associação manual de entidades, catálogo semântico e filtros por perfil/origem.
- Adaptador opcional Mercado Livre: OAuth, anúncios, pedidos, itens e envios.
- Jobs, paginação, idempotência e sincronização incremental para a trilha conectada.

**Saída:** dados importados e conectados alimentam o mesmo modelo sem perder a proveniência.

### Fase 3 — Unit economics e financeiro

- Cadastro/importação de SKU e produto interno.
- Histórico de COGS e premissas tributárias.
- Livro financeiro normalizado e conciliação disponível.
- Cálculos de margem, tarifas e frete, com cobertura e premissas.
- Dashboard financeiro por produto, pedido e período.

**Saída:** margem de contribuição gerencial com indicação de valores reais/estimados/incompletos.

### Fase 4 — Performance, publicidade e orçamento

- Hierarquia campanha -> grupo -> anúncio com vigência e relacionamentos rastreáveis.
- Métricas por grão nativo disponível, reconciliação entre pais e filhos e valores não alocados.
- Envelopes, planos, alocações, subalocações, transferências, ledger, pacing e cenários.
- Visitas e métricas de Product Ads disponíveis; CTR, CPC, ACOS, TACOS, ROAS e funis distintos.
- Cruzamentos de receita atribuída, margem, visitas, orçamento e gasto efetivo.

**Saída:** gestão publicitária e financeira integrada, sem misturar níveis de agregação ou bases incompatíveis.

### Fase 5 — Inteligência comercial e rentabilidade contínua

- Rentabilidade por SKU/anúncio com recálculo incremental e estados de cobertura.
- Diagnóstico de anúncios com contribuição negativa e ACOS de equilíbrio.
- Estoque, duração, reposição, precificação, descontos e alertas configuráveis.
- Benchmark de plataforma/coorte/fornecedor externo com elegibilidade e amostra.
- Curva ABC, detecção de anomalias e matriz margem × giro.
- Workbench com análises descritivas, exploratórias, diagnósticas e preditivas; previsões somente após baseline/backtesting.
- Complementação manual auditável para dados ausentes e relações não resolvidas.

**Saída:** inteligência comercial rastreável, com alertas e recomendações baseados em dados reconciliados.

### Fase 6 — MCP, ERP, exportações e consolidação multi-conta

- Servidor MCP read-only com escopos, tools/resources/prompts e consulta consolidada das contas autorizadas.
- Framework de conectores ERP com mapeamentos e conciliação.
- Exportações XLSX/CSV/Parquet/PDF com manifesto e proveniência.
- Benchmark agregado com opt-in e controles de privacidade, se houver base suficiente.

**Saída:** vendedor e assistentes autorizados consultam as contas e fontes permitidas por uma camada semântica única.

### Fase 7 — Preparação para produção e escala

- Deploy HTTPS, webhooks, RBAC completo, observabilidade e backups.
- Gestão de múltiplos workspaces/clientes.
- Política de retenção, exportação e exclusão de dados.
- Testes de carga e revisão de segurança.

**Saída:** produto operável por múltiplos vendedores.

## 16. Critérios de aceite do MVP

### 16.1 MVP do modo sem vínculo — obrigatório

1. Um usuário pode criar workspace/perfil local e usar o núcleo analítico sem conta Mercado Livre conectada, OAuth ou credenciais externas.
2. Arquivos CSV e XLSX podem ser pré-visualizados, com seleção de aba/Tabela nomeada e confirmação do mapeamento; PDFs digitais tabulares passam por extração assistida, preview e confirmação humana.
3. O sistema valida arquivos em staging e apresenta linhas válidas, inválidas, duplicadas e relações não resolvidas antes da gravação.
4. O mesmo arquivo pode ser reprocessado sem duplicar registros quando houver chave de negócio confiável.
5. A importação preserva proveniência e referência à linha/tabela de origem; nenhuma operação escreve no arquivo original ou na conta Mercado Livre.
6. Dashboards e filtros funcionam sobre os datasets importados e exibem cobertura e data da última importação.
7. Indicadores sem os campos/datasets necessários aparecem como indisponíveis/incompletos, não como zero.
8. O modo de importação não faz chamadas à API Mercado Livre e não depende de variáveis de ambiente de OAuth.

### 16.2 Critérios de pipeline, publicidade e orçamento

9. Uma base sem tratamento pode ser inspecionada, mapeada, padronizada, validada e processada em camadas Bronze/Silver/Gold com rastreabilidade para o arquivo/aba/tabela/linha original.
10. Layout matricial com datas em colunas pode ser normalizado para fatos diários; totais do período são tratados como controles de reconciliação e não duplicam os fatos.
11. Uma campanha pode conter vários anúncios e, quando aplicável, vários grupos; a associação possui histórico temporal.
12. O sistema armazena métricas em seu grão real (campanha, grupo ou anúncio) e impede somar o total pai com os filhos.
13. Se uma fonte não possuir métricas por anúncio, a tela não fabrica custos ou receitas por anúncio; mostra dados não detalhados ou rateio marcado como estimado.
14. Usuário pode criar envelope e plano interno, distribuir verba entre múltiplas campanhas e subalocar para anúncios/grupos com validação de limite.
15. Transferências são atômicas, auditáveis e idempotentes; a soma de alocações não ultrapassa o envelope/plano aprovado.
16. Orçamento interno, orçamento informado pela plataforma e gasto efetivo aparecem separados. Alocação não é contabilizada como despesa; apenas gasto efetivo compõe resultado financeiro.
17. Campanha apresenta verba planejada, reservada, alocada, gasto real, saldo, pacing, receita atribuída, ACOS/ROAS e margem com cobertura explícita.
18. O cálculo de indicadores agregados usa a razão entre somatórios, não média de percentuais diários.
19. O catálogo de métricas mostra fórmula, unidade, grão, origem, regra de agregação, janela de atribuição e versão.
20. DAX não é exigido para o funcionamento do produto; a semântica do sistema permanece centralizada e pode ser exportada para Power BI futuramente.

### 16.3 Critérios adicionais de rentabilidade, inteligência e exportação

21. Rentabilidade por SKU identifica receita, COGS, tarifas, frete, impostos, devoluções e Ads com proveniência e estado de cobertura.
22. Uma alteração de custo, tarifa, devolução ou gasto Ads invalida e recalcula os resultados dependentes sem modificar fatos brutos.
23. O sistema sinaliza contribuição pós-Ads negativa e ACOS acima do teto de equilíbrio somente quando receita, gasto e custos forem compatíveis no grão/atribuição; caso contrário, marca como parcial/estimado.
24. Duração de estoque declara janela de vendas, estoque usado e lead time; não exibe número artificial quando não existe histórico.
25. Simulação de preço/desconto calcula piso de equilíbrio e margem-alvo sem escrever na publicação externa.
26. Benchmark separa referência oficial da plataforma, coorte agregada e fornecedor externo; não apresenta CPC/TACOS de categoria sem fonte comprovável.
27. Exportação inclui filtros, métricas/fórmulas, versões, cobertura, `data_as_of`, reconciliação e lineage.
28. MCP permite que um vendedor consulte apenas as contas/perfis autorizados, consolidando-as quando moeda e filtros forem compatíveis; todas as chamadas ficam auditadas e são read-only no MVP.
29. ERP pode fornecer dados por conector ou arquivo, sem substituir a fonte original nem sobrescrever registros conflitantes.

30. A API de analytics não aceita SQL arbitrário: dimensões, métricas, filtros e ordenações são validados por allowlist/catálogo e compilados com parâmetros bind.
31. `metrics/metric_catalog.yml` é validado automaticamente; todas as métricas expostas possuem fórmula, unidade, grão, agregação, fonte, política de nulos e cobertura.
32. KPI, gráfico, tabela, alerta, MCP e export usam o mesmo `metric_id` e a mesma versão de fórmula.
33. Consultas equivalentes geram fingerprint consistente e metadados de período, moeda, timezone, grão e cobertura.
34. Nenhuma métrica monetária é calculada com `float` no backend ou `Number` no frontend.
35. O DAX de exportação (quando habilitado) passa por testes de paridade contra SQL/Python em fixture controlada e respeita o contexto de filtro do modelo.
36. OpenTelemetry correlaciona API, consultas e execução do pipeline sem registrar segredo, PII ou payload bruto sensível.

### 16.3.1 Critérios de acurácia e dos quatro tipos de análise

37. O mesmo dataset canônico produz os mesmos resultados nos modos API e importação quando fatos, dimensões, grão, filtros, período, moeda, timezone e versões são equivalentes.
38. O motor continua calculando sobre dados importados sem OAuth, token ou chamadas à API; desconectar uma conta não altera fatos já importados.
39. Toda métrica publicada declara origem, cobertura, frescor, grão, período, moeda, fórmula/versão e lineage; valores ausentes nunca são convertidos em zero.
40. Uma análise descritiva permite reconciliar KPIs, séries, tabelas e drill-down no mesmo fingerprint.
41. Uma análise exploratória mostra tamanho da amostra, missingness e filtros; correlação não é rotulada como causalidade.
42. Uma análise diagnóstica compara períodos compatíveis, decompõe variações e separa fatores comerciais de problemas de qualidade/reconciliação.
43. Uma análise preditiva usa baseline e validação temporal, reporta erro, horizonte, modelo e incerteza; retorna insuficiência quando não há histórico adequado.
44. Entradas manuais preenchem lacunas por padrão, preservam origem e histórico, exigem vigência e justificativa e não sobrescrevem fontes automaticamente.
45. Correções manuais de valores existentes exigem autorização/aprovação e deixam o valor anterior auditável.
46. Rateios manuais de publicidade ficam identificados como `estimated`, reconciliam com o gasto de origem e mantêm parcela não alocada visível.
47. Aprovar uma entrada manual invalida e recalcula somente os modelos dependentes, registrando a versão de premissa e a execução gerada.
48. O vendedor consegue identificar por que um KPI está indisponível/parcial e abrir o formulário para preencher os componentes faltantes.
49. Uma análise salva pode ser reproduzida por fingerprint, versões de catálogo, período, filtros e fontes; dados novos criam nova execução.
50. O mesmo valor retornado pela API, tabela, gráfico, MCP e exportação coincide para escopos idênticos.

### 16.4 Critérios adicionais da integração conectada — opcionais para o MVP offline

51. Uma conta de teste pode ser conectada por OAuth e identificada pelo seller/site retornados pela API.
52. Tokens são armazenados com segurança e renovados sem reutilizar refresh token antigo.
53. Pedidos, itens, anúncios e envios são sincronizados com paginação e sem duplicação.
54. A mesma carga executada duas vezes não duplica registros ou valores financeiros.
55. Os filtros de conta e workspace impedem acesso cruzado.
56. A aplicação exibe vendas por período e permite abrir o pedido de origem.
57. Custos ausentes são apresentados como pendentes/incompletos, nunca como zero automático.
58. Alterações de COGS preservam o histórico e permitem recalcular a margem.
59. O sistema diferencia valor comercial do pedido e valor financeiro efetivamente liquidado/disponível.
60. As fórmulas financeiras têm testes automatizados para casos de borda.
61. A interface mostra moeda, período, filtros e qualidade dos dados.
62. Erros 429, timeout, token expirado e permissões ausentes são tratados sem travar a aplicação.

## 17. Decisões que devem permanecer explícitas

Antes de concluir o MVP, registrar em ADRs:

- Se o primeiro produto será apenas local, hospedado ou local-first com opção de hospedagem; em qualquer formato, o modo de importação sem vínculo é obrigatório e deve funcionar sem OAuth.
- Se haverá uma aplicação OAuth própria do produto ou configuração pelo operador/cliente.
- Quais fontes específicas serão usadas para conciliar recebimentos, tarifas e documentos financeiros por site.
- Se a aplicação terá usuários/membros no MVP ou apenas um usuário por workspace.
- Se haverá integração Mercado Pago separada. A documentação do Mercado Livre alerta que Mercado Livre e Mercado Pago podem exigir aplicações distintas conforme a unidade de negócio; não assumir que uma autorização cobre tudo.
- Quais sites, idiomas e moedas serão oficialmente suportados na primeira versão.

## 18. Referências oficiais e documentação de ferramentas

As páginas abaixo são pontos de partida. Revalidar o conteúdo no início de cada tarefa de integração, pois endpoints, permissões e campos podem mudar.

- Mercado Livre — [Autenticação e autorização](https://developers.mercadolivre.com.br/autenticacao-e-autorizacao)
- Mercado Livre — [Recomendações de segurança para tokens](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/gestao-de-identidades-e-acessos-oauth-e-tokens)
- Mercado Livre — [Gerenciamento de vendas e Orders](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas/gerenciamento-de-vendas)
- Mercado Livre — [Pedidos e opiniões / busca de orders](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas/pedidos-e-opinioes)
- Mercado Livre — [Custos de envio](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/custos-de-envio)
- Mercado Livre — [Visitas](https://developers.mercadolivre.com.br/pt_br/como-comecar/recurso-visits)
- Mercado Livre — [Product Ads para Catálogo e User Products](https://developers.mercadolivre.com.br/pt_br/api-docs-pt-br/product-ads-para-catalogo-e-user-products-leitura) — campanhas, Ad Groups, métricas e rota atual de anúncios associados a Ad Groups; revalidar disponibilidade por site/conta.
- Mercado Livre — [Tendências por categoria](https://developers.mercadolivre.com.br/pt_br/publicacao-de-produtos/tendencias) — produtos populares e contexto de categoria; não equivale a benchmark financeiro de CPC/TACOS.
- Mercado Livre — [Provisões](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas/provisoes)
- Mercado Livre — [Rate limit e erro 429](https://developers.mercadolivre.com.br/pt_br/rate-limit-erro-429)
- Mercado Livre — [Segurança de notificações](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/seguranca-de-aplicacoes)
- OpenCode — [Instruções de projeto com AGENTS.md](https://opencode.ai/docs/instructions/)
- OpenCode — [Configuração de MCP](https://opencode.ai/docs/mcp-servers/)
- Context7 — [Instalação](https://context7.com/docs/installation)
- Model Context Protocol — [Server Tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) e [Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization); [SDK Python v2](https://py.sdk.modelcontextprotocol.io/) — confirmar versão estável/SDK vigente ao implementar.
- Polars — [Lazy API](https://docs.pola.rs/user-guide/concepts/lazy-api/) — transformações com otimização de consultas.
- DuckDB — [Python API](https://duckdb.org/docs/stable/clients/python/overview) — SQL sobre CSV, Parquet, Polars e Arrow.
- Pandera — [Documentação](https://pandera.readthedocs.io/en/stable/) — contratos e validação de DataFrames.
- dbt — [Data tests](https://docs.getdbt.com/docs/build/data-tests) e [PostgreSQL adapter](https://docs.getdbt.com/docs/local/connect-data-platform/postgres-setup) — transformações SQL, testes e documentação.
- Microsoft — [DAX Query View](https://learn.microsoft.com/en-us/power-bi/transform-model/dax-query-view) — linguagem para modelos semânticos Power BI; integração opcional.
- pdfplumber — [Extração de tabelas](https://pdfplumber.dev/tables/) — leitura assistida de tabelas em PDFs digitais.
- Context7 — [Integração com OpenCode](https://context7.com/docs/clients/opencode) e [instalação](https://context7.com/docs/installation) — documentação atual de bibliotecas durante desenvolvimento.
- OpenCode — [MCP servers](https://opencode.ai/docs/mcp-servers/) — configuração, autenticação e conexão dos servidores MCP.
- DuckDB — [Python API](https://duckdb.org/docs/stable/clients/python/overview) e [Parquet](https://duckdb.org/docs/stable/data/parquet/overview) — SQL analítico e leitura seletiva de arquivos colunares.
- Polars — [Lazy API](https://docs.pola.rs/user-guide/concepts/lazy-api/) — execução diferida e otimização de transformações.
- dbt — [Data tests](https://docs.getdbt.com/docs/build/data-tests) — assertions, integridade referencial e testes de modelos.
- SQLAlchemy — [Documentação 2.0](https://docs.sqlalchemy.org/en/20/) e [transações](https://docs.sqlalchemy.org/en/20/orm/session_transaction.html).
- Microsoft — [DAX overview](https://learn.microsoft.com/pt-br/dax/dax-overview), [DAX Query View](https://learn.microsoft.com/en-us/power-bi/transform-model/dax-query-view) e [Power BI MCP overview](https://learn.microsoft.com/pt-br/power-bi/developer/mcp/mcp-servers-overview).
- Microsoft — [Power BI Authoring MCP](https://learn.microsoft.com/pt-br/power-bi/developer/mcp/power-bi-authoring-mcp) — autoria/refatoração de modelos e validação de DAX; integração opcional.
- TanStack — [Table server-side processing](https://tanstack.com/table/latest/docs/guide/client-side-vs-server-side), [pagination](https://tanstack.com/table/latest/docs/framework/react/guide/pagination) e [Query defaults](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults).
- Apache ECharts — [Options e séries](https://echarts.apache.org/en/option.html).
- Microsoft — [Star schema](https://learn.microsoft.com/power-bi/guidance/star-schema) e [Power BI guidance](https://learn.microsoft.com/power-bi/guidance) — modelagem dimensional, relações e práticas DAX.
- Apache ECharts — [Dataset](https://echarts.apache.org/handbook/en/concepts/dataset/) e [Data Transform](https://echarts.apache.org/handbook/en/concepts/data-transform/) — mapeamento declarativo de dados para visuais; cálculos financeiros permanecem no backend.
- FastAPI — [Background Tasks](https://fastapi.tiangolo.com/tutorial/background-tasks/) — tarefas leves; processamento pesado distribuído deve continuar no worker/queue.
- OpenTelemetry — [Python](https://opentelemetry.io/docs/languages/python/).
- MCP Python SDK — [Documentação](https://py.sdk.modelcontextprotocol.io/) — servidor MCP Python e transportes stdio/Streamable HTTP.

- [Mercado Livre Product Ads - documentação](https://developers.mercadolivre.com.br/pt_br/api-docs-pt-br/product-ads-para-catalogo-e-user-products-leitura) — consultar endpoints, métricas e grãos atuais antes de implementar.

**Regra final:** primeiro provar que os dados são obtidos, persistidos e reconciliados corretamente. Só depois calcular indicadores sofisticados. Um dashboard visualmente completo com dados inconsistentes é pior do que um dashboard simples que explica exatamente o que sabe e o que ainda não sabe.

