# Avaliação do projeto e plano de evolução

**Revisão:** 25/11/2026  
**Escopo:** aderência do código e dos documentos ao produto de gestão financeira e operacional para vendedores do Mercado Livre.

## Conclusão

O projeto tem uma base funcional útil para operação local e análise de planilhas, mas ainda está **parcialmente alinhado** ao produto completo descrito em `SPEC.md`. O núcleo de orçamento interno, importação limitada, cálculos financeiros e catálogo de métricas existe. A interface já opera a verba interna; persistência analítica ponta a ponta, conexão oficial ao Mercado Livre e alguns módulos de produção ainda não existem.

Portanto, o repositório ainda não sustenta a afirmação de que é o melhor sistema de gestão do Mercado Livre ou que está pronto para operação empresarial hospedada. A decisão local-first é adequada ao modo offline; os documentos agora separam esse modo do perfil hospedado e identificam o que está entregue e o que permanece como alvo.

## Estado por capacidade

| Capacidade | Estado verificado | Próximo resultado necessário |
|---|---|---|
| Execução local | FastAPI/React e SQLite local para perfil, análises, planejamento, orçamento, fatos diários de Ads e lotes publicados | Continuidade e recuperação verificadas em uso real |
| Importação | Preview CSV/XLSX; publicação persistente limitada a itens de pedido e Product Ads, com hash, manifesto e linha de origem | Bronze imutável, staging consistente para todos os tipos e publicação reconciliada |
| Finanças e métricas | `Decimal`, razões sobre somatórios, catálogo semântico e validações estruturais | Uma API semântica alimentar todas as telas, exports e análises a partir dos fatos publicados |
| Publicidade e orçamento | Ledger e fatos diários de Ads persistem em SQLite local; rotas e interface gerenciam envelopes, planos, alocações, gasto, transferência e liberação | Integrar fatos nativos ao Silver/Gold e reconciliar vendas, custos, Ads e gasto interno sem duplicação |
| Central de SKUs | Portfolio e análises com cobertura declarada; ainda não consome marts dos lotes publicados | Ligar fatos Silver/Gold, COGS versionado e custos atribuíveis por SKU |
| Segurança | Sessão local opcional e escopo por workspace em datasets, planejamento, análises e orçamento/Ads | Cobrir todos os routers, exports, jobs, caches e operações; revisar trilha do autor em cada mutação |
| Integrações | Importação sem vínculo disponível | OAuth Mercado Livre, ERP e servidor MCP não implementados; não há sincronização oficial |
| Operação hospedada | Não pronta | PostgreSQL/Alembic, workers, observabilidade e controles de deployment conforme perfil hospedado |

## Aderência às capacidades de valor solicitadas

| Capacidade | Estado atual | Leitura de produto |
|---|---|---|
| Dashboard completo | Parcial | Visão geral e Publicidade agora exibem o funil de Product Ads persistido com filtro de período e estados explícitos; ainda faltam fontes de visitas/estoque e integração semântica completa às demais telas. |
| Visitas e vendas | Parcial | Itens de pedidos têm importação/publicação inicial; visitas não são fatos persistidos e o funil completo não está disponível. |
| Produtos, estoque e fornecedores | Parcial | A Central de SKUs existe; estoque, compras e cadastro/relacionamento operacional com fornecedores ainda não formam uma jornada persistente. |
| Calculadoras | Parcial | Há simulações de markup/preço e promoção e análise temporal de COGS, mas os custos e regras ainda não estão ligados de ponta a ponta aos fatos publicados. |
| Publicidade com contribuição por campanha | Parcial | Fatos diários de Ads e orçamento persistem localmente, mas a rota de métricas não sincroniza a API nem liga gasto/atribuição a contribuições reconciliadas de vendas e custos. |
| DRE e relatórios financeiros | Parcial | Há DRE baseada em perfil declarado e exportações; falta uma DRE gerencial completa reconciliada com fatos financeiros persistidos. |

### Melhoria de leitura dos dados (25/11/2026)

- Visão geral e Publicidade consultam `/api/v1/analytics/conversion-funnel` com
  intervalo inicial derivado das datas mínimas e máximas dos fatos da origem
  ativa; o usuário pode restringir datas dentro desse intervalo.
- A tela evidencia impressões, cliques, contagem atribuída pela origem, unidades
  quando disponíveis, CTR, contagem por clique, gasto, receita atribuída, CPC,
  ACOS e ROAS usando as agregações do backend.
- A interface separa o funil publicado das análises manuais/demonstrativas,
  oferece explicações curtas e informa lacunas de visitas orgânicas e estoque.
- A tela diferencia as datas de cobertura dos fatos de Ads e dos pedidos, e
  identifica pedidos como base comercial, não como data de recebimento. Não há
  dataset de liberação/liquidação importado, portanto indicadores de caixa ficam
  indisponíveis. O snapshot do repositório de planilha de vendas contém contagem
  acumulada por anúncio, sem datas individuais de pedido.
- A DRE limita os filtros ao intervalo disponível em `order_items` e distingue a
  cobertura importada do período financeiramente reconhecido; não representa
  fluxo de caixa nem mês de conciliação de tarifas.
- A tela de Publicidade agrega Ads por semana (segunda-feira) e mês no servidor;
  mostra receita/unidades diretas e indiretas apenas quando a cobertura por linha
  é completa e seleciona um único grão nativo para evitar fan-out. Contagens de
  Ads não são reconciliadas com pedidos distintos sem chaves e grão compatíveis.
  Receita total da conta,
  TACOS, espaços/posicionamentos e receita orgânica verificada ainda dependem de
  relatórios e escopo completo que não são publicados pelo importador atual.
- A navegação foi reorganizada por tarefa (Resumo, Analisar, Decidir e operar,
  Dados e ajustes); contagens sem valor agora aparecem como indisponíveis, não zero.
- Não há conexão direta à API do Mercado Livre nesta entrega; os fatos vêm de
  importações publicadas ou registros de Ads locais já existentes.

### Entregas de 25/11/2026 (atualização desta revisão)

- **Cockpit** (`GET /api/v1/analytics/cockpit`): KPIs, série WoW/MoM, quatro
  gráficos, sparklines, donut Ads × orgânico, gauge de saúde com quatro
  dimensões, funil e árvore campanha → grupo → anúncio com conversão e
  dependência de Ads. Estoque e giro permanecem `unavailable` sem base própria.
- **DRE gerencial por período** (`GET /api/v1/analytics/period-dre`): mensal,
  trimestral e anual com faturamento acumulado, margem de contribuição, custo
  fixo rateado, lucro líquido e comparativo entre períodos.
- **Hub Ferramentas** com 16 módulos e **Skills** com oito rotinas executadas
  sob demanda, sem agendamento e sem escrita externa.
- **Funil, rentabilidade por anúncio, saúde da conta e DRE por pedido** passaram
  a ter rotas, contratos de dataset e testes próprios
  (`docs/contracts/product_ads.md`, `docs/contracts/order_items.md`).

A navegação atual tem 16 itens em quatro grupos. **Hoje**: Hoje. **Analisar**:
Meu negócio, Indicadores, Resultado mensal, Publicidade, Produtos, Lucro por pedido e
Análises. **Planejar**: Ferramentas, Rotinas, Metas e entradas, Verba de Ads e
Promoções. **Dados**: Importar planilhas, Minha empresa e Configurações. A tela
inicial mostra três leituras e cinco números; o diagnóstico completo fica
recolhido. Módulos e rotinas sem fonte ficam escondidos por padrão, com o motivo
disponível sob demanda. Ainda não há telas dedicadas a Rentabilidade, Vendas,
Estoque, Financeiro, Benchmark e Alertas.

O plano funcional para converter essas capacidades em valor verificável está em [PRODUCT_VALUE_PLAN.md](./PRODUCT_VALUE_PLAN.md). A plataforma tem componentes úteis, mas ainda não deve ser apresentada como equivalente ou superior a uma suíte madura nessas seis jornadas.

## Mudanças aplicadas nesta revisão

- As rotas de orçamento e Ads validam o workspace do envelope e percorrem plano, campanha e anúncio antes de ler ou alterar seus registros. Consultas de fatos também filtram `workspace_id`.
- Fatos de Ads iguais em fonte, grão, entidade e dia podem coexistir em workspaces/perfis diferentes sem colisão da chave natural.
- Testes cobrem isolamento de fatos entre workspaces, persistência de fatos de Ads após reinício e bloqueio a um gestor sem atribuição ao workspace.
- Snapshot do orçamento e auditoria agora são gravados na mesma transação; falha de persistência reverte a mutação em memória. O autor vem da sessão autenticada e aparece nos lançamentos e gastos.
- A tela React de Orçamento foi conectada às rotas: envelopes, planos, alocação campanha/anúncio, gasto efetivo, transferências idempotentes, liberações, pacing e ledger por workspace.
- `AGENTS.md`, `SPEC.md`, `TECHNICAL_RESOURCES.md` e ADR 0002 foram alinhados: SQLite com schema versionado para o perfil local; PostgreSQL/Alembic para o perfil hospedado.
- README e documentos de arquitetura/API distinguem funcionalidades entregues de metas arquiteturais e registram o escopo atual de autorização.

## Sequência recomendada

1. **Reconciliar os fatos prioritários:** completar vendas/financeiro/COGS e integrar os fatos de Ads já persistidos, com idempotência, origem/lote/moeda/grão/atribuição explícitos.
2. **Ligar Gold e camada semântica às jornadas principais:** painel de vendas e visitas, rentabilidade por SKU e contribuição por campanha, com a mesma consulta alimentando UI e exports.
3. **Construir a operação de catálogo e estoque:** snapshots/movimentos, fornecedores, compras, custo temporal e alertas de ruptura/excesso.
4. **Fechar calculadoras e DRE gerencial:** premissas versionadas, componentes financeiros reconciliados e exports reproduzíveis com cobertura/lineage.
5. **Completar isolamento e auditoria:** revisar routers, jobs e exports; orçamento já registra operador autenticado, enquanto outras mutações precisam de autor, motivo, timestamp e idempotência.
6. **Ampliar integrações e hospedagem:** OAuth oficial somente leitura e ERP em entregas isoladas; MCP read-only sobre os serviços semânticos; PostgreSQL/Alembic, workers, observabilidade, backup e testes multiusuário antes da operação remota.

Cada etapa deve manter a importação sem vínculo funcionando e publicar apenas dados aprovados e reconciliados. Nenhuma integração deve converter atribuição de Ads em causalidade ou permitir escrita externa sem confirmação e auditoria próprias.
