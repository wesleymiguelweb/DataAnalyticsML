# Plano de valor do produto para vendedores do Mercado Livre

**Revisão:** 25/11/2026  
**Base:** capacidades de referência trazidas pelo usuário (Cargoos e AdMan), `SPEC.md`, catálogos semânticos e estado atual do repositório.

## Direção do produto

O sistema deve ajudar o vendedor a tomar decisões melhores sobre dinheiro, demanda, catálogo e operação. Um painel bonito sem dados conciliados não é valor suficiente. A experiência deve completar o ciclo:

**detectar oportunidade ou risco → mostrar impacto financeiro e evidências → explicar lacunas/premissas → orientar uma próxima ação → acompanhar o resultado.**

As cinco perguntas mais importantes para a rotina são:

1. O que vendeu, recebeu e converteu no período?
2. Quais SKUs e campanhas deixaram contribuição após seus custos atribuíveis?
3. O que pode faltar, ficar parado ou exigir compra de reposição?
4. Qual preço ou promoção preserva a margem desejada?
5. Qual foi o resultado gerencial do canal e da empresa, com os componentes reconciliados?

O produto deve buscar valor competitivo em relação às capacidades de dashboard, vendas, catálogo, estoque, calculadoras, publicidade e relatórios destacadas pelo usuário. Isso é uma direção de produto, não uma afirmação de paridade já entregue nem uma promessa de ser “o melhor do mercado”.

## Mapa de capacidades

| Capacidade de referência | Situação no repositório | Lacuna que impede valor completo | Resultado que o produto deve entregar |
|---|---|---|---|
| Dashboard completo | **Parcial.** Há visão geral, análises e indicadores, mas parte da experiência usa análises operacionais/demonstrativas e ainda não é alimentada por marts Gold publicados de ponta a ponta. | Uma consulta semântica persistente e única precisa alimentar cartões, gráficos, tabelas, filtros e exports. | Resumo de vendas, contribuição, Ads, estoque, alertas e cobertura; cada número abre composição, fonte e período. |
| Visitas e vendas | **Parcial.** Há importação/publicação limitada de itens de pedidos; visitas não estão persistidas como fatos analíticos. | Ingestão de visitas e vínculo com publicação/anúncio no mesmo período, perfil e grão; fatos de pagamento e cancelamento também são necessários para explicar a passagem de venda bruta a recebimento. | Funil de visitas → pedidos → itens/unidades → receita, com conversão somente quando numerador e denominador forem compatíveis. Mostrar cobertura e fonte de cada etapa. |
| Produtos, estoque e fornecedores | **Parcial.** Existe Central de SKUs e análise temporária de COGS, mas não há fluxo operacional persistente de estoque/fornecedor integrado ao portfolio. | Identidade e histórico de produto/SKU, snapshots e movimentos de estoque, cadastro de fornecedores, compras, custos vigentes e lead time. | Ranking por contribuição e giro, risco de ruptura/excesso e contexto de fornecedor/reposição, sem associar produtos somente pelo título. |
| Calculadoras | **Parcial.** Existem simulações de markup/preço e promoção e prévia temporal de COGS. | Consolidar premissas e fórmulas; ligar custos históricos e regras temporais de tarifa, frete, imposto, desconto e financiamento; distinguir simulação de realizado. | Simular preço mínimo/alvo, efeito de promoção e reposição com memória das premissas e impacto em moeda/margem. Simulação não altera anúncio nem substitui custo realizado. |
| Publicidade com lucro por campanha | **Parcial.** Há orçamento interno com ledger e fatos diários de Ads persistidos localmente; esses fatos ainda não estão reconciliados com vendas/custos publicados nem sincronizados automaticamente da API. | Integrar métricas nativas ao Silver/Gold e manter relação histórica campanha → grupo → anúncio; contribuição pré-Ads compatível com atribuição, moeda, período e grão. | Contribuição após gasto efetivo atribuível por campanha, mais ACOS/ROAS e orçamento. Chamar o resultado de contribuição gerencial; não inferir lucro incremental/causal. Gasto sem detalhe fica visível como não alocado. |
| DRE e relatórios financeiros | **Parcial.** Há DRE da empresa baseada em perfil declarado e exports de análises, mas não uma DRE reconciliada de ponta a ponta sobre todos os fatos financeiros publicados. | Pagamentos/liquidações, tarifas, frete final, reembolsos/devoluções, impostos e custos por competência/caixa conforme a visão; reconciliação com controles de origem. | DRE gerencial do canal e visão da empresa claramente separadas, relatórios reproduzíveis/exportáveis com fórmulas, cobertura, filtros, origem e lineage. Não rotular resultado parcial como lucro líquido contábil. |

`Parcial` significa que há uma peça funcional ou cálculo útil, mas a jornada não está conectada a fontes persistidas, completas e reconciliadas o bastante para sustentar uma promessa operacional abrangente. Os detalhes técnicos atuais permanecem em [PROJECT_ASSESSMENT.md](./PROJECT_ASSESSMENT.md) e no `README.md`.

## Ordem de entrega orientada a valor

### Etapa 1 — Base confiável para decisões

- Persistir cada tipo de fato publicado com workspace, perfil, origem, lote, moeda, grão e lineage.
- Fechar staging, reconciliação, idempotência e reprocessamento antes de publicar no Gold.
- Ligar fatos persistidos de Ads e os fatos de venda/Product Ads/COGS já publicados a consultas semânticas; manter as limitações visíveis nos dados demonstrativos.
- Completar lineage/pipeline de Ads e publicação persistente dos fatos de vendas/custos que ainda têm fluxo temporário.

**Saída verificável:** o mesmo filtro retorna totais iguais na API, tela e exportação; uma análise pode ser reaberta com a origem e as regras usadas.

### Etapa 2 — Painel de vendas, visitas e contribuição

- Montar resumo executivo e funil de visitas/vendas com data da fonte e cobertura por etapa.
- Ligar a Central de SKUs a vendas publicadas e COGS temporal.
- Apresentar alertas acionáveis, como SKU com contribuição negativa ou visita sem conversão, apenas quando os fatos necessários existirem.

**Saída verificável:** drill-down do KPI chega aos registros de origem e não transforma ausência de dado em zero.

### Etapa 3 — Campanhas, estoque e decisões de operação

- Entregar contribuição pós-Ads por campanha e anúncio no grão fornecido, exibindo valores não mapeados.
- Publicar snapshots de estoque, histórico/movimentações e relações com fornecedor/compra.
- Ligar calculadoras de preço e promoção a premissas versionadas e à cobertura de custos.

**Saída verificável:** duas campanhas ou SKUs não compartilham custos por um rateio silencioso; simulações são identificadas como cenários.

### Etapa 4 — DRE e rotina gerencial

- Separar resultado do canal, caixa/liquidação e resultado da empresa.
- Reconciliar componentes financeiros com fontes e permitir comparação temporal like-for-like.
- Gerar relatórios com manifesto de filtros, moeda, fórmula, versões, cobertura e lineage.

**Saída verificável:** relatório exportado é reproduzível e evidencia ajustes, ausências e reconciliações pendentes.

## Capacidades já entregues que contribuem para o plano (25/11/2026)

O cockpit de Product Ads, a DRE gerencial por período, o hub Ferramentas, as
Skills sob demanda, a DRE por pedido/SKU, o score de saúde e a rentabilidade
por anúncio já entregam parte das jornadas 1, 2 e 4 descritas acima. Ainda
assim, elas dependem das bases publicadas e declaram `unavailable` quando a
origem não contém cada componente — não substituem a prova de integridade do
pipeline (Bronze/Silver/Gold) nem a conexão oficial.

## Fora do catálogo até existir fonte declarada

As telas **Ferramentas** e **Estratégias** listam só o que abre e lê base importada. Os itens abaixo saíram do catálogo (não são telas quebradas: dependem de uma fonte que as planilhas atuais não trazem) e só voltam quando o importador correspondente existir:

| Item | Fonte que falta |
|---|---|
| Conciliação Mercado Pago (Ferramentas FIN-06) | Extrato do Mercado Pago / integração autorizada |
| Análise de Full e reposição (VND-04; skill Full e estoque) | Snapshot de estoque (ERP/Full) publicado, com data |
| Combos e kits (VND-05; skill de kits) | Histórico de co-compra no mesmo pedido tratado como fonte própria |
| Analista de mercado / concorrência (PES-01; skill de mercado) | Concorrência, Buy Box e preço de mercado — não vêm de planilha do vendedor |
| Central de promoção / cupons e afiliados (PES-02; skill de cupons) | Base de cupons, comissões e energia de dados declarada |
| Revisão de títulos para busca (skill de SEO) | Termos de busca e texto completo dos anúncios; títulos importados sozinhos não sustentam promessa de ganho de busca |

## Critério de aceite comum

Uma capacidade só pode ser divulgada como pronta quando cumprir todos estes pontos:

1. Funciona com importação sem vínculo; OAuth é opcional e somente leitura por padrão.
2. Persiste dados publicados com escopo de workspace/perfil/origem, idempotência e lineage suficiente para reproduzir o resultado.
3. Declara grão, moeda, período, fuso, `data_as_of`, `calculated_at`, cobertura, estado (`complete_actual`, `partial_actual`, `manual_completed`, `estimated` ou `unavailable`) e fonte. Frescor é metadado separado.
4. Calcula no serviço/catálogo semântico compartilhado. UI, API, relatórios e MCP não mantêm fórmulas divergentes.
5. Reconcilia valores da fonte e evita fan-out entre fatos. Taxas são recalculadas sobre componentes somados.
6. Expõe limitações e evidências; dados insuficientes não viram zero e relação ambígua não vira vínculo automático.
7. Inclui casos de borda e testes de domínio/API, isolamento de workspace e pelo menos um fluxo de interface do módulo.
8. Permite ao usuário explicar o impacto e a origem de uma recomendação sem alterar a conta externa automaticamente.

## Guardrails de comunicação

- Visita, clique, pedido, item, unidade, receita bruta, liquidação e contribuição são conceitos separados.
- Receita atribuída a Ads e contribuição pós-Ads não provam incremento causal da campanha.
- Estoque projetado e reposição dependem de snapshot válido, janela de vendas e lead time; sem base, informar indisponibilidade.
- Calculadoras apresentam cenário e premissas, não resultado realizado.
- DRE gerencial incompleta não é lucro líquido contábil nem apuração fiscal.
- “Completo” descreve a cobertura mostrada e os módulos efetivamente conectados; nunca implica sincronização em tempo real de uma importação.

## Decisão de priorização

Priorizar primeiro a reconciliação de vendas, custos e Ads já persistidos e a ligação à camada semântica. Isso libera valor diretamente nas áreas de dashboard, SKU, campanha e DRE e reduz retrabalho nos módulos de estoque e fornecedores. A conexão OAuth, benchmark externo e MCP só devem ampliar essas jornadas depois de haver fatos consistentes, contratos de autorização e proveniência reutilizáveis.
