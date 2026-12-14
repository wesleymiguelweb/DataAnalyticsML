# Dash Analytics

Cockpit operacional para análise financeira de vendedores do Mercado Livre. O modo sem vínculo processa arquivos localmente no backend e não chama a API do marketplace.

## Executar em desenvolvimento

Instale as dependências Python do projeto (Python 3.12 a 3.14; o 3.15 ainda não tem pacotes prontos) e as dependências JavaScript (`npm install`). Com tudo instalado, **um comando só** sobe backend e frontend (espera a API responder em `/health` antes de abrir o Vite, e encerra os dois com Ctrl+C):

```powershell
npm run dev:all
```

Ou, em terminais separados:

```powershell
python -m uvicorn backend.app.main:app --reload --port 8000
npm run dev
```

Abra `http://localhost:5173`. A documentação REST está em `http://localhost:8000/docs`.

Se o Vite mostrar `Port 5173 is in use`, outro processo está segurando a porta — o ponto crítico é ter o **backend na 8000**, não o contrário. Confira com `Get-NetTCPConnection -LocalPort 5173,8000 -State Listen` e encerre apenas o processo Vite órfão. Erros `http proxy error: ... ECONNREFUSED 127.0.0.1:8000` significam que o uvicorn não está rodando; inicie o primeiro terminal acima antes de abrir a interface. A URL exibida pelo Vite (por exemplo `5174`) é a que deve ser usada no navegador.

O perfil financeiro da empresa e as execuções de análise são persistidos localmente em `data/sqlite/app.db` (decisão registrada em [ADR 0002](./docs/adr/0002-local-first-sqlite-duckdb.md)). O diretório `data/` não é versionado. O perfil hosteado com PostgreSQL + Alembic permanece como trilha futura.

## Usar no dia a dia (sem custo)

Para uso pessoal, o app roda no seu computador: no Windows, dois cliques em `iniciar.bat` (macOS/Linux: `./iniciar.sh`). Na primeira vez ele prepara tudo; depois abre em `http://localhost:8000`. Para abrir no celular na mesma rede Wi-Fi, `iniciar.bat -Rede` (com login). A tela inicial é a **História do mês**: a análise do mês em capítulos, com gráficos e o que fazer.

Imposto, margem mínima e embalagem ficam em Custos e dados › Configurações (e no painel de sugestão de ACOS). O custo do produto entra por planilha em Custos e dados › Custos e despesas.

Para conferir se está tudo pronto (Python, interface compilada, banco, backup, pasta de entrada, porta), dois cliques em `verificar.bat` — ou `npm run verificar`. Ele só lê e, para cada item errado, diz o que fazer; serve principalmente quando o app **não** abre.

**Administrar no dia a dia** — abrir, conferir, importar todo mês, backup e restauração, atualizar o sistema, crescer e o que fazer quando algo dá errado: [docs/OPERACAO.md](./docs/OPERACAO.md).

Publicar num servidor 24 horas (Render, servidor próprio ou Fly.io, todos pagos) e a rotina de backup estão em [docs/DEPLOY.md](./docs/DEPLOY.md); a decisão de arquitetura, na [ADR 0011](./docs/adr/0011-publicacao-web-de-instancia-unica.md).

## Documentação de desenvolvimento

A sequência canônica de arquivos para implementação está em `docs/`, na ordem exata:

`00` arquitetura/infra · `01` dependências e imports · `02` modelo de dados e portões · `03` ingestão e reconciliação · `04` motores analíticos · `05` API e SSE · `06` frontend e workers · `07` visualizações e grid · `08` exportação Excel/HTML.

Antes de alterar código, siga `AGENTS.md`; para endpoints do Mercado Livre, use a documentação oficial; para APIs de bibliotecas, use Context7 (`resolve-library-id` → `query-docs`).

**Skills do OpenCode neste projeto** (`.opencode/skills/<id>/SKILL.md`, ligadas também pelo campo `skills` do `opencode.jsonc`): `dash-preflight` (protocolo antes de editar), `ml-report-import` (relatórios do Mercado Livre sem vínculo), `ads-budget-plan` (verba/ACOS/ROAS/campanhas), `dash-frontend` (telas React/ECharts), `dash-verification` (suíte antes de concluir) e `dash-docs-decisions` (contratos, ADRs e glossário). São carregadas sob demanda pela descrição — mencione `@dash-verification` ou qualquer id para forçar o carregamento.

O diagnóstico de aderência do código aos planos está em [docs/PROJECT_ASSESSMENT.md](./docs/PROJECT_ASSESSMENT.md). A direção de valor para o vendedor, a situação das seis capacidades de referência e os critérios de aceite estão em [docs/PRODUCT_VALUE_PLAN.md](./docs/PRODUCT_VALUE_PLAN.md). Os documentos `00`–`08` descrevem o alvo por área e indicam o que já foi entregue.

### Entregas do projeto

| Documento | Conteúdo |
|---|---|
| [PRD_SPEC.md](./PRD_SPEC.md) | Requisitos de produto: usuários, jobs to be done, requisitos funcionais/não funcionais e requisitos de praticidade de consulta |
| [TECH_SPEC.md](./TECH_SPEC.md) | Especificação técnica: arquitetura, stack real, modelo de dados, API, segurança, testes e limitações |
| [TASKS_SPEC.md](./TASKS_SPEC.md) | Tarefas entregues com evidências e backlog priorizado (P0–P7) com critérios de aceite |
| [docs/AI_USAGE_EVIDENCE.md](./docs/AI_USAGE_EVIDENCE.md) | Evidências de utilização de IA: método, comandos executados, resultados e limites |
| [docs/OPENCODE_PLAYBOOK.md](./docs/OPENCODE_PLAYBOOK.md) | Como orientar o OpenCode, fase por fase, para chegar à paridade Cargoos/AdMan a partir de planilhas do Mercado Livre |
| [docs/INTELLIGENCE.md](./docs/INTELLIGENCE.md) | Camada de inteligência read-only: memória, ReAct determinístico, ferramentas, Skills, subagentes e evidências |
| [docs/references/analyst-cheatsheets.md](./docs/references/analyst-cheatsheets.md) | Referência de estudo: funções 80/20 (Excel, DAX, SQL, Pandas), 25 bibliotecas Python e tipos de gráfico, com a leitura crítica para a stack real |
| [docs/references/icd-bi-guide.md](./docs/references/icd-bi-guide.md) | Leitura crítica do curso de Introdução à Ciência de Dados (16 aulas, 14 notebooks): o que cada aula vira no sistema (adotar, adaptar ou rejeitar), o que já existia e as fases; a Fase 1 (modelo dimensional no Laboratório) está em [docs/contracts/lab.md](./docs/contracts/lab.md) |
| [docs/contracts/order_items.md](./docs/contracts/order_items.md) | Contrato do Relatório de Vendas e da DRE por pedido/SKU |
| [docs/DEMO_GUIDE.md](./docs/DEMO_GUIDE.md) | Roteiro de demonstração individual (10–12 min) com fala, perguntas prováveis e guardrails |
| [docs/IMPROVEMENT_CHECKLIST.md](./docs/IMPROVEMENT_CHECKLIST.md) | Checklist de melhorias com evidências, severidade e priorização |

## Tela Hoje

A tela inicial abre com a **mesa de decisão do administrador** (`GET /api/v1/analytics/admin-overview`): uma fila priorizada de pendências com impacto declarado e a base do impacto (receita exposta, gasto ou contribuição), cobertura de CMV por SKU, prontidão dos dados, resultado operacional depois da mídia e ACOS × teto de equilíbrio. Cada decisão tem ação que leva ao módulo que resolve o problema e pode ser marcada como **Concluir** ou **Ignorar** — o andamento fica registrado por workspace, perfil e período, e a decisão pode ser reaberta. Nenhuma decisão altera campanha, preço, estoque ou orçamento externo.

O bloco **Fluxo de Caixa** mostra o fluxo operacional por competência (entradas, CMV, tarifa, frete, imposto, Ads e resultado), com o que falta para o caixa realizado. As origens atuais têm a data do pedido, não a data de liberação; por isso o caixa realizado permanece `unavailable` com motivo, em vez de ser estimado.

Logo abaixo, o **Diário da semana** (`GET/POST /api/v1/analytics/weekly-notes`) registra o que foi ajustado em campanhas, preços ou custos e por quê. O diário é append-only: cada nota guarda campanha opcional, autor e timestamp, pode ser consultada por semana e nunca sobrescreve o histórico; ele complementa a fila de decisões, sem alterar campanhas, preços ou orçamentos.

Abaixo, a **leitura financeira em cinco blocos**, calculada por `GET /api/v1/analytics/financial-overview`:

1. **Faturamento bruto** — linhas reconhecidas das vendas publicadas; canceladas e devolvidas ficam de fora. Não é caixa nem liquidação.
2. **Faturamento pós Ads** — faturamento bruto menos gasto efetivo de Ads, somente com mesma moeda e período. Não é lucro: não desconta CMV, tarifa, frete nem imposto.
3. **Participação dos anúncios** — receita atribuída ÷ receita total do perfil. Só existe com `total_profile_sales` aprovado em Custos e Metas; a receita das vendas publicadas não vira faturamento da conta.
4. **Funil de conversão** — impressões → cliques → vendas atribuídas → receita atribuída, com CTR/CVR e a janela de atribuição da origem.
5. **Relação custo e receita** — (CMV + tarifa + frete + imposto do canal + Ads efetivo) ÷ receita líquida reconhecida, razão entre somas de mesmo grão.

Cada bloco traz status, fórmula, origem e a lista do que falta — nenhum componente ausente é preenchido com zero. Gráficos, desvios, bases publicadas, indicadores avançados e a tabela por anúncio continuam disponíveis em **Ver diagnóstico completo**, fechado por padrão. Nada foi removido: apenas saiu da primeira dobra.

A navegação tem quatro grupos simples — **Operação** (Início, Monitoramento, Anúncios e Ads, Gestão de Produtos), **Financeiro** (Lucro Real, Fechamento Mensal, Fluxo de Caixa, Custos e Metas), **Inteligência** (Laboratório, Tendências, Promoções, Calculadoras) e **Sistema** (Importar Planilhas, Dados da Empresa, Configurações).

## Calculadora de Produto

A rota **Calculadoras** abre a calculadora unitária estilo Cargoos: preço de venda, custo do produto, tipo de anúncio (Clássico/Premium com comissão editável), envio (Full/Flex/Coleta), frete/armazenagem/coleta informados, impostos (MEI/4%/6%/personalizado) e publicidade (ROAS alvo + participação de vendas de Ads). O cálculo roda no servidor com `Decimal` (`POST /api/v1/company/pricing/product-calculator`): resultado pós/sem Ads, margem pré/pós-Ads, ROI sobre o custo, preço mínimo, TACOS do cenário, ROAS mínimo e detalhamento de custos. Valores vazios ficam `unavailable` com a lista do que falta — nunca viram zero — e todas as premissas são declaradas pelo usuário, não confirmadas pelo Mercado Livre. Referência salva em `docs/references/cargoos-calculator.md` e `docs/references/cargoos-calculator/`.

## Cockpit de Product Ads

A rota **Meu negócio** (antiga "Cockpit", hoje “Funil de Ads”) reúne, em uma única leitura, KPIs do período, série semanal/mensal com deltas (WoW/MoM), quatro gráficos (receita Ads × orgânica, ACOS × TACOS, vendas diretas × indiretas, investido × participação orgânica), destaques acionáveis, funil de conversão e a árvore campanha → grupo → anúncio.

Os dados vêm de `GET /api/v1/analytics/cockpit` (contrato em `frontend/contracts/analytics.ts`, validação Zod em `frontend/contracts/analytics.schema.ts`). Toda métrica é calculada no backend; o React apenas apresenta. Regras do cockpit:

- **TACOS e receita orgânica** só existem com receita total do perfil declarada e aprovada em **Planejamento** (`total_profile_sales`). A receita das vendas publicadas não é usada como faturamento total da conta.
- **Receita orgânica** é residual explícito (conta − Ads), nunca uma classificação de canal.
- **Contribuição pós-Ads** exige `listing_id` (MLB) no anúncio e no pedido; sem isso, o estado é `indeterminado` e nenhuma sugestão de verba é feita.
- **Orçamento/outbound** não é alterado: recomendações são sugestões, não ordens.
- Valores monetários trafegam como strings decimais; percentuais já chegam em pontos percentuais.
- A visão visual inclui sparklines de investimento, receita, unidades e lucro depois da mídia, donut de divisão Ads × orgânico, gauge de saúde com quatro dimensões (tendência de faturamento, ritmo de vendas, estoque disponível e giro) e busca por anúncio/SKU/MLB. Dimensões sem origem aparecem como `Indisponível`, nunca como zero.
- `conversion_percent` e `ads_dependency_percent` por anúncio são calculados no backend; dependência usa receita atribuída ÷ receita reconhecida do mesmo listing e pode divergir se as janelas de atribuição forem diferentes.

O cockpit inclui o **comparativo semana a semana** (`period_comparison` no payload): investimento, receita Ads, vendas atribuídas, cliques, CTR, CVR, CPC, ACOS, ROAS e TACOS aparecem com valor anterior, valor atual e variação — porcentagem para valores e pontos percentuais para razões. A leitura distingue "crescente/declinante", "mais/menos eficiente" e "mais/menos volume" sem afirmar causalidade. No seletor **Mês**, o mesmo bloco compara os dois últimos meses.

A leitura guiada de cada indicador está em `docs/DECISION_GUIDE.md`.

## Resumo financeiro simples

A **Início** abre com três números do mesmo período e moeda, sem misturar fontes:
1. **Faturamento Bruto** — total reconhecido, sem cancelamentos/devoluções;
2. **Margem Bruta / Pré-Ads** — contribuição antes da publicidade (receita líquida − CMV − imposto − tarifa − frete);
3. **Margem Pós Ads** — contribuição pré-Ads menos gasto efetivo em publicidade.

Se faltar um dado (ex.: custo unitário/COGS, imposto, frete, tarifa ou gasto em Ads), o sistema **não estima**: mostra `Indisponível`, lista o que falta e leva a **Custos e Metas** para preencher. Valores manuais seguem `metrics/manual_input_catalog.yml` (ex.: `sku_unit_cost`), com vigência, moeda, origem e aprovação; o cálculo só é concluído após o backend revalidar.

## Análises e leitura visual

A rota **Laboratório** reúne o workbench dos quatro tipos de análise com um painel de **análise rápida 80/20** e visuais calculados no servidor. A pergunta de rotina pode ser respondida em um clique (resultado, SKUs, anúncios que consomem contribuição, eficiência de Ads e o que mudou); o painel de análise rápida permite escolher **dimensão** (visão geral, SKU, campanha ou anúncio) e **métrica** de uma lista fechada, com período e Top N.

`GET /api/v1/analytics/quick/options` devolve as allowlists. `POST /api/v1/analytics/quick` devolve ranking, participação, acumulado, comparação com o período anterior, acumulado no ano e um visual com leitura e próxima ação. Nenhuma rota aceita SQL, nome de tabela, expressão, caminho ou URL. Regras preservadas:

- métricas aditivas usam participação sobre a soma positiva; entidades negativas não diluem a participação e o total do recorte inclui o efeito delas;
- ACOS, TACOS, ROAS e margem usam **razão entre somas** e não recebem participação nem concentração;
- um fato de período maior que o recorte é excluído, nunca rateado em dias sintéticos;
- sem período anterior comparável, `comparison.status = unavailable` com o motivo;
- o perfil do recorte mostra contagem, ausentes, mínimo, mediana, P90 e máximo por entidade.

O motor monta **waterfall** (ponte de resultado), **funil** (impressões → cliques → unidades), **histograma** (distribuição por faixa), **Pareto** (concentração), **dispersão**, **ranking** e **tendência**. Cada visual entrega `guide.when_to_use`, `guide.example` e `guide.avoid`; a tela mostra a orientação junto do gráfico. A ponte só é publicada quando as etapas reconciliam; o funil exige contagens do mesmo processo; a tendência exige dois ou mais períodos declarados. Pizza e mapa continuam fora — a primeira porque barra ordenada lê melhor, o segundo porque não há dado geográfico confiável.

## Anúncios de Ads (Publicidade › Anúncios)

Do resultado à decisão, a partir do relatório de anúncios patrocinados (um ou vários períodos que não se sobrepõem; por padrão a tela soma todos e permite escolher um): **o que olhar primeiro** (achados em ordem de leitura, cada um com os números do painel e um botão que abre a tabela já no recorte), quem sustenta a receita (Pareto), como cada anúncio se comporta, **por que cada campanha rende o que rende** (ROAS = conversão do clique × ticket ÷ CPC, com intervalos de 95%), a tabela **anúncio por anúncio** com evidência e **regra de parada**, perfis de anúncio (K-means) e termos dos títulos. Cada anúncio é comparado com os **outros da mesma campanha, sem ele mesmo**, e a correção de múltiplos testes (Benjamini–Hochberg a 10%) impede apontar anúncio só porque se testaram milhares.

- Tabela paginada, filtrada e ordenada no servidor (`GET /api/v1/management/ads-intelligence/ads`); o painel vem em `GET /api/v1/management/ads-intelligence`. Só leitura: as ações são hipóteses a testar e nada é alterado no Mercado Livre.
- Receita e pedidos são os atribuídos pelo Mercado Ads: não são lucro. Preditiva, coorte e sentimento aparecem como indisponíveis, com o motivo (os fatos vêm como blocos de período, sem série temporal nem texto de avaliações).
- Contrato e métodos: `docs/contracts/ads_intelligence.md`; decisão: `docs/adr/0020-inteligencia-de-anuncios-de-ads.md`.

## Verba por marca e plano do mês (Publicidade › Verba por marca)

A aba **Regras** mantém teto/piso por marca; a chave **Plano do mês** distribui a verba do mês (o teto da regra, que muda de mês para mês) nas campanhas próprias da marca. Modos **Retorno** (piso pelo ACOS alvo) e **Escala** (piso pelo ACOS máximo, com ACOS por campanha quando informado), prova de ROAS pelo histórico semanal com faixa de 80%, capacidade pelas impressões perdidas por orçamento, reserva das campanhas compartilhadas no ritmo da reta final e **sobra sem destino** visível quando não há destino provado acima do piso — nunca gasto forçado. Por campanha: planejados do mês/futuro/dia, cliques/vendas/receita esperados, cliques e orçamento por venda com faixa, ROAS objetivo sugerido, ROAS real necessário e o porquê em texto. Com meta de faturamento, o painel diz o ROAS/pedidos/cliques/verba necessários e se a meta é alcançável. Planos são salvos versionados (snapshot + comparação com o realizado; associação, não causa) e as ações aplicadas ficam num **diário manual**: nada é alterado no Mercado Livre. Contrato: `docs/contracts/brand_plan.md`; decisão: `docs/adr/0021-plano-de-verba-por-marca.md`.

## Laboratório SQL (Dados › Laboratório SQL)

Consulta SQL somente leitura sobre cópias de análise das bases publicadas (vendas por item, Ads por campanha e por anúncio, desempenho das publicações, visitas da conta, Evolução do negócio), com **perfil estatístico do resultado** (ausentes, distribuição, fora da faixa, correlações com aviso de amostra pequena), colunas `semana` e `mes` nas tabelas diárias, modelo dimensional (`dim_data`, `dim_anuncio`, `dim_campanha`), 22 consultas prontas, histórico e consultas salvas no navegador e exportação CSV. É exploratório: as telas do menu continuam sendo a referência dos números e correlação não é causa.

- Só `SELECT`, uma instrução, 10 s e até 50.000 linhas por consulta; o motor (DuckDB em memória) não lê arquivo nem toca o banco operacional. Decisão e limites: `docs/adr/0013-laboratorio-sql-somente-leitura.md`.
- Para cruzar anúncios entre relatórios use `anuncio_num` (número sem o prefixo MLB), nunca o título. Agregue cada lado antes do `JOIN`.
- Contrato, tabelas e colunas: `docs/contracts/lab.md`. Classificação, regressão e previsão com modelos entram em entrega própria, com baseline e validação temporal.

## Ferramentas e DRE Mensal

A rota **Ferramentas** é o catálogo de módulos por jornada (Dinheiro, Vendas, Anúncios e Pesquisa). Os 10 módulos com fonte aparecem por padrão; os 6 sem fonte ficam escondidos atrás de **Mostrar 6 indisponíveis**, que exibe o motivo de cada um — nunca zero e nunca promessa de tempo real, concorrência, Buy Box ou Mercado Pago sem integração.

O módulo **DRE Mensal** (`GET /api/v1/analytics/period-dre`) apura mensal, trimestral e anual: faturamento acumulado, margem de contribuição, custo fixo rateado e lucro líquido, com faixa de comparação contra o período anterior (Δ faturamento, Δ lucro, Δ margem em pontos percentuais) e gráfico faturamento/lucro/MC%. A visão Empresa substitui o imposto do canal pelo imposto efetivo declarado; `custo_fixo_mensal × meses do período` é premissa explícita no payload. Sem regime, alíquota ou custo fixo, o lucro fica `unavailable`.

## Indicadores (série de referência)

A rota **Indicadores** entrega o conjunto mostrado na série do Product Ads: **histórico semanal** (impressões, cliques, CTR, CVR, vendas, receita, investimento, ACOS, ROAS e TACOS, com variação semana a semana), **metas declaradas** em Planejamento comparadas com o apurado, **referências de mercado** somente com fonte declarada, **Ads × loja inteira** (contribuição bruta de mídia, margem de contribuição das vendas publicadas, custo fixo e resultado operacional) e **destaques por anúncio** (para intensificar e sem retorno direto).

A aba **Campanhas** agrega campanhas com mais de um anúncio: totais de investimento, receita, ACOS, ROAS e contribuição; participação de cada anúncio na receita e no gasto; evolução semanal em gráfico; concentração (maior anúncio e HHI); e a tabela expansível com cada anúncio. A aba também mostra a **distribuição financeira** — CMV, tarifa, frete, imposto do canal e Ads como parcela da receita líquida — e uma lista de **padrões, tendências e oportunidades** com evidência e confiança explícitas, sem afirmar causalidade.

As metas também podem ser gravadas no grão **campanha** ou **anúncio** em Custos e Metas; elas aparecem na tela de Tendências sem substituir a meta da conta. Clicar em um anúncio abre o **painel individual** com 12 métricas, metas específicas, status do vínculo com `listing_id` e a leitura da decisão — nada é aplicado na conta externa.

`GET /api/v1/analytics/indicator-review?weeks=4` devolve esses blocos já agregados no backend. Médias de mercado não são afirmadas sem fonte: o painel de referências fica `Indisponível` e explica o motivo. O mesmo vale para contribuição por anúncio sem `listing_id`.

## Rotinas sob demanda (Skills)

A rota **Rotinas** traz o catálogo de oito rotinas de análise (queda de vendas, mercado, SEO/AEO, reposição Full, kits/combos, cupons/afiliados, plano de crescimento e coordenação de prioridades). As 3 rotinas com fonte aparecem por padrão; as 5 sem fonte ficam escondidas atrás de **Mostrar 5 indisponíveis**. A execução é **manual e sob demanda**: cada rotina pronta consulta os mesmos endpoints semânticos do cockpit/DRE e devolve números, leitura e próximos passos. Nenhuma rotina é agendada automaticamente e nenhuma ação é escrita na conta do marketplace.

## Prova de fidelidade origem → fatos → números

O comando abaixo gera um CSV brasileiro (BOM, `;`, `1.234,56`, datas `dd/mm/aaaa`) e um XLSX com aba e **Tabela nomeada**, processa ambos pela rota real de importação e compara os números exibidos com valores calculados diretamente do fixture — sem usar o código do parser para o cálculo esperado:

```powershell
python scripts/verify_source_fidelity.py
```

São **25 verificações**: valores nos fatos, status preservado (cancelado/devolvido fora do bruto), totais da aba de controle, `data_source_id`/hash/`source_row` no lineage, idempotência, ausência de conexão externa e a coincidência dos números em `financial-overview`, `cockpit` e `period-dre`. O mesmo conjunto roda em `tests/test_source_fidelity.py`.

## Fluxo de importação disponível

**Relatórios do Mercado Livre sem mapear colunas** (Custos e dados › Importar planilhas, vários arquivos de uma vez, ou a pasta de entrada `data/entrada`): Vendas, Anúncios patrocinados por anúncio, Campanhas por espaço, **Relatório de campanha** (participação de impressões, perdidas por orçamento × por classificação; contrato em `docs/contracts/ml_campaign_summary.md`), **Desempenho dos produtos** (visitas, intenção e vendas da conta, por dia ou por mês) e **Desempenho dos anúncios** (visitas e vendas por anúncio, em Vendas › Funil por anúncio; contrato em `docs/contracts/ml_listing_performance.md`; a tabela mostra, por anúncio e no resumo do período, a cascata do faturamento bruto com e sem Ads até a sobra antes e após o Ads — com tarifa, frete, cancelamentos, bônus, imposto e gasto de Ads, em R$ e % das vendas; o custo do produto é opcional e só acrescenta a contribuição antes e após Ads; as colunas de custo, tarifa e taxa são travadas pela planilha onde ela traz o dado e aceitam digitação onde não traz). Que planilha exportar, de qual menu e para que período: `docs/GUIA_PLANILHAS.md`. O relatório de desempenho é conferido dia a dia contra o de Vendas (vendas brutas e unidades batem no centavo nas exportações reais testadas); o dia da exportação vem incompleto e não substitui uma versão completa; a coluna "Vendas brutas (ARS)" é rotulada errado pelo Mercado Livre e lida como R$. **Evolução do negócio** (compradores novos × recorrentes, taxa de recompra, visitas, vendas e conversão por mês; faixa de preço e tipo de comprador; contrato em `docs/contracts/ml_business_evolution.md`). **Vendas por publicidade** (campanha × anúncio patrocinado × anúncio vendido, período fechado que substitui a versão anterior do mesmo período; contrato em `docs/contracts/ml_ads_sales.md`): a prévia confere a receita por campanha contra o relatório de campanha. As recomendações proativas são reconhecidas e explicadas (ainda não lidas), em vez de “arquivo não reconhecido”.

Em **Vendas**, o vendedor começa pela base de itens de pedidos, confirma colunas/valores e revisa pedidos distintos, unidades, valor bruto das linhas, preço médio calculado e cobertura de SKU. Essa área também explica como pedidos, itens, anúncios/SKUs, produtos e custos se relacionam e oferece busca local citada nos catálogos.

O preço médio exibido é `SUM(valor bruto das linhas) / SUM(quantidade)` no escopo do arquivo; não é apresentado como fórmula oficial do Seller Center. Status de pedido permanecem visíveis e não são excluídos automaticamente. Visitas, conversão, receita líquida e contribuição ficam indisponíveis quando a origem não contém os fatos/componentes necessários.

Em **Importar dados**, a versão atual aceita CSV e XLSX para criar prévias validadas de relatórios Product Ads, itens de pedidos e análise temporal de COGS por SKU:

1. Selecionar arquivo e, no XLSX, aba ou Tabela nomeada.
2. Revisar amostra, perfil de tipos e mapear manualmente os campos. Colunas potencialmente pessoais, como e-mail e telefone, são redigidas na amostra.
3. Confirmar o cabeçalho de intervalos XLSX não estruturados e escolher formato numérico.
4. Validar campos e linhas; Product Ads também reconcilia totais de controle quando presentes.
5. Revisar KPIs, cobertura, reconciliação e pontos importantes para decisão, com limites explícitos para cada tipo de relatório.
6. Imprimir/salvar o relatório em PDF ou baixar um pacote ZIP com CSVs de resumo, dados normalizados, série temporal, detalhamentos disponíveis, pontos de decisão e manifesto de origem.

Para **itens de pedidos** e **Product Ads**, a interface também permite publicar um lote validado. Essa operação grava manifesto e fatos Silver no SQLite local e os expõe em **Dados importados**, separados das análises manuais. A publicação atual preserva hash, mapeamento e linha de origem, mas ainda não arquiva os bytes do original em Bronze nem publica marts Gold. Histórico de COGS e combinação de arquivos continuam sendo prévias temporárias.

Os arquivos originais não são alterados, fórmulas não são executadas e o backend não faz chamadas externas durante esse fluxo. A validação respeita o limite de 10 MB e 50 mil linhas.
O pacote de exportação revalida o mesmo arquivo e mapeamento antes de gerar o download; exportações são temporárias e não persistem dados.

### Testar produtos e custos reais, sem conectar a conta

Em **Vendas por SKU com histórico de COGS**, selecione dois arquivos do mesmo vendedor/perfil:

- Vendas por item: ID do pedido, data, SKU, quantidade e preço unitário ou valor da linha. ID do item e status são recomendados quando disponíveis.
- Histórico de custos: SKU, data `valid_from` (início da vigência) e custo unitário (`cogs`); opcionalmente, moeda e nome do produto. O template de cabeçalho está em [product_cost_history_template.csv](./fixtures/manual_templates/product_cost_history_template.csv).

O endpoint `POST /api/v1/imports/sku-cost-preview` usa a chave SKU exata (aparando somente espaços externos e diferenciando maiúsculas/minúsculas) e aplica, em cada item, o último custo com `valid_from` menor ou igual à data do pedido. Custos duplicados na mesma data/SKU e moedas divergentes, quando mapeadas na planilha, são bloqueados. SKU ausente ou custo sem vigência fica sem associação — nunca vira custo zero. O resultado separa linhas cobertas e descobertas, informa a cobertura e mostra proveniência dos dois arquivos.

Esse teste preserva todos os status do relatório de vendas. O valor bruto das linhas menos COGS **não é margem nem lucro**: ainda não deduz cancelamentos/devoluções, tarifas, frete, impostos ou Ads. O resultado é descartado ao final da requisição; não é salvo nem publicado. O RAG local só explica conceitos dos catálogos e não participa da associação ou dos cálculos.

### Combinar duas bases

O painel **Combinar duas bases exportadas** permite selecionar uma aba ou Tabela nomeada de cada CSV/XLSX, revisar cabeçalhos e amostras, escolher uma chave estável por base e declarar a cardinalidade (1:1, N:1 ou 1:N). Para intervalos XLSX sem Tabela nomeada, é necessário confirmar que a primeira linha contém os cabeçalhos. O usuário também confirma que os arquivos pertencem ao mesmo vendedor/site/perfil e que as chaves representam a mesma entidade.

`POST /api/v1/imports/combine-preview` prepara o staging em DuckDB em memória e retorna uma junção `FULL OUTER` por chave exata (aparando espaços externos, sem ignorar maiúsculas/minúsculas), contagens de correspondências/não correspondências, esquema, lineage com hashes e uma amostra de até 20 linhas. Chaves devem ser identificadores textuais estáveis e não sensíveis; títulos e nomes não são aceitos. Cardinalidade inconsistente e relações N:N são bloqueadas. Formato numérico pode ser definido separadamente para cada arquivo, e valores numéricos inferidos são normalizados sem usar `float`.

O resultado tem `publishable: false` e `persistence_status: preview_only`: é uma prévia temporária, não fica disponível para consultas posteriores, não publica nem grava fatos e não calcula métricas de negócio. Valores e atributos podem se repetir no grão do lado N; não some fatos ou custos de grãos diferentes sem pré-agregação e regra semântica compatível.

### DRE por pedidos e período financeiro

A tela **DRE por pedidos** limita os filtros às datas cobertas pelos pedidos
publicados e mostra essa cobertura separada do período com valores financeiros
reconhecidos. Os cálculos agrupam pela data do pedido importada; não representam
data de recebimento, liberação de saldo ou conciliação mensal de tarifas. Essas
visões precisam de relatórios financeiros próprios e permanecem indisponíveis
até que uma origem correspondente seja importada.

## API de orçamento e métricas de publicidade

### Leitura de desempenho de Product Ads

As telas **Hoje** e **Publicidade** exibem o funil de dados publicados por
meio de `/api/v1/analytics/conversion-funnel`. O período inicial acompanha as
datas mínima e máxima presentes na origem ativa; o usuário pode restringir o
intervalo dentro dessa cobertura. A tela destaca impressões, cliques, contagem
atribuída informada pela origem, unidades atribuídas quando disponíveis, CTR,
contagem por clique, gasto, receita atribuída, ACOS, ROAS e CPC;
cada taxa usa os componentes agregados no servidor. A moeda é declarada no lote
de Product Ads e a moeda por linha, quando presente, é validada contra essa
seleção.

A origem aparece como relatório Product Ads importado ou fatos de Ads publicados
no perfil. O painel mantém vendas e Ads em contextos separados, marca cobertura
parcial e não preenche lacunas com zero. Visitas orgânicas e estoque vendável
permanecem indisponíveis enquanto não houver fonte publicada para esses dados.
Quando todas as linhas de Ads trazem a divisão, a tela também apresenta receitas
e unidades atribuídas direta e indiretamente; faltas em qualquer linha mantêm a
divisão como indisponível. Unidades atribuídas são separadas de pedidos distintos,
e a tela não calcula residual orgânico sem grão e chaves compatíveis. A evolução
semanal (segunda a domingo) e mensal é agregada no servidor com datas da origem
e sem preencher períodos vazios com zero. Fatos
nativos em vários grãos usam apenas um grão por consolidação para evitar somar
campanhas com seus anúncios.
As análises operacionais existentes aparecem em uma seção separada porque podem
ser manuais ou demonstrativas e não compartilham necessariamente o período do
funil publicado.

O painel também informa separadamente a cobertura temporal de Ads e de pedidos.
`order_date` representa a data do pedido da origem importada; não deve ser lida
como data de liberação de dinheiro. Relatórios “Por venda” e “Por liberação de
dinheiro” usam bases temporais distintas, e o faturamento mensal usado para
conferir tarifas não substitui nenhum deles. A aplicação ainda não importa
liquidações/recebimentos, então esses indicadores aparecem como indisponíveis
até existir uma origem correspondente. Consulte a [referência sobre os
relatórios de vendas do Mercado Livre](https://cargoos.com.br/blog/relatorio-de-vendas-mercado-livre#faturamento).

Receita total da conta, receita não atribuída a Ads, TACOS e cortes por espaço
dependem de bases de vendas/posicionamentos completas, com período e moeda
compatíveis. A importação atual ainda não publica esses relatórios como fatos
distintos; por isso a interface não os estima a partir do residual de atribuição.

A planilha do projeto [Planilha de Vendas Mercado Livre](https://github.com/kelvinmattosdev/Planilha-de-Vendas-Mercado-Livre)
gera uma contagem acumulada por anúncio (MLB/Vendas), sem uma linha por pedido
datada. Ela pode servir como snapshot de quantidade vendida, mas não determina
um intervalo de vendas nem substitui o relatório de pedidos.

As rotas `/api/v1/advertising/*` expõem o módulo de orçamento interno e os fatos
de Ads. A documentação interativa fica em `/docs`.

As consultas de pools, planos, alocações, gastos, resumo, ledger e métricas
exigem `workspace_id`. O servidor valida o workspace associado a cada entidade
antes de ler ou alterar; métricas também são filtradas pelo workspace. Rotas de
desempenho validam o workspace e o perfil da verba. Com autenticação local
habilitada, o operador precisa estar atribuído ao workspace.

- `POST/GET /budgets/pools`: envelope aprovado (aporte).
- `POST/GET /budgets/plans`: plano versionado dentro do envelope.
- `POST /budgets/allocations`: alocação para campanha (`allocation_type=campaign`)
  ou subalocação para anúncio (`allocation_type=ad`).
- `POST /budgets/allocations/{id}/transfer` e `.../release`: remanejamento e
  liberação de verba não consumida, sempre com lançamento no ledger.
- `POST/GET /budgets/spend`: gasto efetivo apurado, com escopo `ad` ou
  `campaign_unallocated`.
- `GET /budgets/summary`, `GET /budgets/ledger`: posição financeira, pacing,
  projeção e livro-razão append-only com autor e chave idempotente.
- `GET /campaigns/{campaign_id}/budget-performance`: orçamento, métricas nativas
  da fonte e reconciliação de gasto em uma única resposta. Aceita
  `roas_target` opcional para comparar o ROAS realizado com o ROAS Objetivo
  declarado na consulta; o alvo não é inferido nem persistido.
- `GET /ads/{ad_allocation_id}/performance`: verba, gasto e receita do próprio
  anúncio. Não herda totais da campanha; `metrics_ad_id` declara o ID da fonte
  quando difere do listing.
- `POST/GET /metrics`: fatos de Ads por grão (`campaign`, `ad_group`, `ad`,
  `aggregate_profile`), com janela e regra de atribuição declaradas.
- `GET /attribution-policy`: regras de mensuração documentadas pelo Mercado Ads.

Invariantes aplicadas pelas rotas: alocação não é despesa; a soma das alocações
não excede o envelope; a soma das subalocações não excede a verba da campanha;
gasto de campanha não é copiado para anúncios; consultas que misturam janelas,
regras de atribuição ou moedas incompatíveis são rejeitadas. A decisão sobre
rollover e atribuição está registrada em
[docs/adr/0001-orcamento-e-atribuicao-de-ads.md](./docs/adr/0001-orcamento-e-atribuicao-de-ads.md).

## Central de SKUs

A tela **Central de SKUs** substitui a antiga carteira de cartões por uma leitura
gerencial calculada no servidor:

- `GET /api/v1/skus/portfolio` agrega as análises operacionais por SKU com
  `search`, `signal`, `cluster`, `sort`, `order`, `page`, `page_size` e
  `currency` opcional.
- A resposta também traz a **curva ABC** por receita líquida e por unidades
  (`abc`), com classes A/B/C pela participação acumulada (A até 80%, B até 95%,
  C o restante), participação e acumulado por SKU. Itens sem receita ou unidades
  positivas ficam em `outside` e continuam nos totais. A curva não classifica
  lucro enquanto o custo não estiver completo em todos os SKUs.
- `GET /api/v1/skus/{sku}` devolve a ponte de custos (receita líquida → COGS →
  embalagem → tarifas → frete → impostos → contribuição pré-Ads → gasto em Ads
  → contribuição pós-Ads), os fatos de cada anúncio, as decisões de equilíbrio,
  as fórmulas e a proveniência dos registros.

As respostas usam strings decimais, razões entre somas (nunca média de
percentuais) e estados explícitos de cobertura. Cada SKU declara período, moeda,
origem (`demo_seed`, `manual_entry`, `imported`), `data_as_of` e
`metric_catalog_version`. Se o recorte contiver mais de uma moeda, a rota
responde `409` em vez de somar valores incompatíveis; use `currency` para
selecionar uma moeda.

`break_even_spend` é a contribuição pré-Ads disponível para mídia e
`spend_above_break_even` é o gasto que excede essa capacidade. São aritmética de
equilíbrio, não previsão de elasticidade, recomendação de gasto ou lucro
contábil. Registros sem SKU permanecem visíveis em `unassigned`; `ad_id`
repetido não é deduplicado silenciosamente.

No frontend, a tela usa tokens e componentes do design system em
`src/design-system`, formatação decimal exata em `src/lib/format.ts`, validação
Zod do contrato e exportação CSV da página atual com metadados de origem. O mapa
de risco cruza dependência de Ads e margem pós-Ads apenas como visualização; os
números continuam vindo da API.

## Ajuda fundamentada por catálogos

A tela de importação oferece busca local nas definições aprovadas de métricas, análises e complementação manual. A recuperação lexical retorna trechos com referências ao catálogo de origem; sem correspondência suficiente, informa que não há contexto. Não há LLM, embeddings ou envio de dados a serviços externos nesta etapa. A busca explica fórmulas e limites, mas não consulta os valores do arquivo nem calcula métricas: os números continuam sob responsabilidade do pipeline determinístico.

## Camada de inteligência

`POST /api/v1/intelligence/ask` responde perguntas sobre os fatos já processados usando um ciclo ReAct determinístico, sem LLM externo. A resposta vem com `evidence[]`, `trace[]`, cobertura, `data_as_of` e versão do catálogo; todo número citado foi observado em uma ferramenta read-only. Há quatro papéis (`analista`, `diagnostico_ads`, `qualidade_dados`, `previsao`) com allowlists de ferramentas e Skills em Markdown. A memória é append-only, isolada por workspace/perfil e gravada fora do banco financeiro. Sem dados, a resposta é `unavailable` — nunca zero. O contrato completo está em [docs/INTELLIGENCE.md](./docs/INTELLIGENCE.md) e a decisão em [ADR 0010](./docs/adr/0010-intelligence-layer-evidence-readonly.md).

O mesmo caminho foi validado com um export real de Product Ads (nov/2026): 4.611 linhas lidas, 2.148 anúncios com atividade e R$ 7.210,43 de investimento para R$ 113.898,63 de receita atribuída (ACOS 6,33%, ROAS 15,80x). O total mensal vira fato de período e nunca é rateado em dias; TACOS, margem por anúncio e previsão diária permanecem explicitamente indisponíveis. Comandos e limitações estão em [docs/INTELLIGENCE.md](./docs/INTELLIGENCE.md#11-dados-reais-de-product-ads-novembro2026).

## Limitações importantes

- A prévia de arquivos é temporária. A publicação persistente está disponível para os nove relatórios do Mercado Livre lidos direto (vendas, Ads por anúncio, por semana e por campanha, vendas por publicidade, desempenho dos produtos e das publicações, evolução do negócio e preços) e, com mapeamento de colunas, para itens de pedidos e Product Ads; histórico de COGS e combinação de arquivos ainda não são publicados.
- A combinação de bases também é somente uma prévia em memória; persistência, publicação e consulta posterior ainda não estão implementadas.
- Os dashboards podem ser impressos/salvos em PDF e seus dados detalhados exportados em CSV; análises de arquivos exportam um pacote ZIP com dados normalizados e metadados. Lotes publicados persistem hash, manifesto e fatos validados, mas não o arquivo bruto original; não há reprodução histórica completa de ponta a ponta.
- Itens de pedidos representam valores brutos por linha; cancelamentos/devoluções não são excluídos automaticamente, e valores de pedido não são tratados como liquidação ou lucro.
- Importações de pagamentos, estoque e publicação persistente de custos ainda não estão implementadas; a análise por SKU só testa a associação temporal de COGS em memória.
- As análises operacionais ainda incluem dados demonstrativos. Fatos diários registrados em `/api/v1/advertising/metrics` e orçamento persistem no SQLite local, mas Ads ainda não é sincronizado automaticamente nem integrado aos fatos Silver/Gold de vendas e custos. Perfil, análises CRUD, planejamento e lotes importados também usam SQLite local. A Central de SKUs ainda lê análises operacionais, não os fatos importados publicados.
- A tela de Orçamento do React cria envelopes e planos internos, aloca verba por campanha/anúncio, registra gasto, transferência e liberação, e mostra pacing e ledger por workspace. Ela não altera budgets nem campanhas na conta do Mercado Livre.
- O ledger e fatos inseridos pela rota de métricas de Ads persistem em SQLite local. A chave natural impede duplicação e consultas filtram workspace/perfil; os fatos de Ads ainda não alimentam uma DRE ou contribuição por campanha reconciliada com vendas e custos. O escopo por workspace ainda precisa ser revisado em todos os routers e serviços.
- Halo de Ads só é exibido quando a fonte o reporta; o hub consultado não documenta uma definição aplicável a todos os produtos, então o sistema não o deriva. Rollover de orçamento não é presumido (ver ADR 0001).
- OAuth do Mercado Livre, servidor MCP, PostgreSQL/Alembic e implantação multiusuário hospedada ainda não estão prontos. A autenticação disponível é local e opcional; não exponha este servidor à internet como sistema empresarial.
- A camada de inteligência é determinística e ainda não usa LLM. Ela responde intenções suportadas (definição, cobertura, cockpit, Ads e previsão) e não substitui o dashboard; a exposição como MCP e o painel de conversa ainda não existem.
- Indicadores por SKU/campanha só são possíveis quando a origem fornece identificadores e granularidade compatíveis. O sistema não deve inventar rateios.

## Validação

```powershell
python -m pytest -q
npm test
npm run build
npm run test:e2e   # navegador real (Playwright), banco descartável: caminho de ouro (importa fixtures sintéticas,
                   # monta/salva o plano de verba) + auditoria de TODAS as telas de src/app/navigation.ts (erro de
                   # JS/API, texto quebrado, gráfico em branco ou sem descrição, controle sem nome, navegação).
                   # Na 1ª vez: npx playwright install chromium
```

Com as suas planilhas reais (banco descartável, nada vai para o repositório): `$env:E2E_REAL_FILES_DIR = "D:\Download"; npm run test:e2e -- e2e/real-files-journey.spec.ts`.
O passo a passo manual e o que cada etapa confere estão em [PASSO_A_PASSO_JORNADA_REAL.md](./docs/PASSO_A_PASSO_JORNADA_REAL.md).
`python scripts/tailwind_progress.py` mostra o que ainda usa CSS legado (ADR 0022).

`AUDIT_CLICKS=1 npm run test:e2e` também aciona os botões, abas e seletores de cada tela (passe "macaco", sem ações
destrutivas). Para auditar uma base real descartável, suba o servidor com `LOCAL_DB_PATH` apontando para uma cópia e
rode com `E2E_BASE_URL=http://127.0.0.1:<porta>` (o E2E não toca em banco nenhum nesse modo). O pytest também nunca
escreve no banco real: o `conftest.py` da raiz fixa um banco descartável antes do primeiro import do app.

O pipeline e as regras do domínio estão descritos em [SPEC.md](./docs/SPEC.md) e as orientações de desenvolvimento em [AGENTS.md](./AGENTS.md).
