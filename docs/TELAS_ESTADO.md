# Estado das telas, medido contra uma base real de planilhas do Mercado Livre

Inventário de todas as telas do menu, com o estado **medido** (não estimado) e uma decisão por tela.

**Como foi medido.** Banco descartável, importação dos relatórios que o vendedor exporta hoje do Mercado
Livre — campanhas, espaços (placements), Product Ads, vendas por publicidade, desempenho dos produtos
(mensal) e evolução do negócio — e chamada de cada endpoint que as telas usam, lendo `status`, listas
preenchidas e marcas de `unavailable`/`partial`. Nenhum número do vendedor entra neste documento.

**A planilha de Vendas (por pedido) não estava na base**, porque o vendedor não a exporta hoje. Ela é a
causa única de quase toda tela vazia abaixo: sem pedido, tarifa, frete e CMV não existe DRE, margem real,
fluxo de caixa nem curva por SKU. Isso é limite de fonte, não defeito de código — e cada tela precisa
dizer exatamente isso, em vez de mostrar tela branca ou zero.

Legenda dos estados: **ok** = tela cheia; **parcial** = responde com componentes declarados ausentes;
**vazio/indisponível** = diz o que falta e como obter; **legado** = depende de recurso que o fluxo de
planilhas não alimenta.

## Visão geral

| Tela | Endpoint | Estado medido | Causa | Decisão |
|---|---|---|---|---|
| Mês atual | `/management/story` | vazio | precisa da planilha de Vendas | estado vazio aponta a importação; manter |
| Resumo | `/management/summary` | vazio | idem | manter |
| Projeção e meta | `/management/projection` | vazio | idem | manter |
| Evolução da conta | `/analytics/account-trend` | ok | — | **corrigido nesta onda**: mês coberto só pela evolução do negócio entra na série com a origem declarada (antes desaparecia) |
| Rotina semanal | `/management/routine` | indisponível | as raias são diárias/semanais e a base só tem grão mensal | correto; a tela já lista o que exportar por raia |
| Painel da loja | `/management/dashboard` + `/analytics/imported-summary` | ok + mensagem errada | o resumo importado só lê as bases genéricas (`order_items`, `product_ads`), não os relatórios do Mercado Livre | **corrigido nesta onda**: a mensagem nomeia a base que faltou e diz onde os relatórios do Mercado Livre são resumidos |
| Indicadores por período | `/management/weekly-indicators` | ok | — | manter |
| Estratégias | `/intelligence/skills` | ok | — | manter |

## Produtos

| Tela | Endpoint | Estado medido | Causa | Decisão |
|---|---|---|---|---|
| Produtos e SKUs | `/query` (consulta pronta) | vazio | a base `vendas` da consulta vem da planilha de Vendas | manter; o preset fica desabilitado com o motivo |
| Funil por anúncio | `/listings/performance` | indisponível | precisa do relatório de desempenho **por anúncio**, que não está entre os exportados | manter; a tela já diz onde exportar |
| Produtos cadastrados | `/skus/portfolio` | vazio | precisa de SKU cadastrado e custo | manter |
| Promoções | `/promotions/simulate` | ok | simulador, não depende de base | manter |
| Vendas por mês | `/query` (consulta pronta) | vazio | planilha de Vendas | manter — **o faturamento por mês existe** na Inteligência comercial, a partir dos relatórios da conta |
| Cancelamentos | `/query` (consulta pronta) | vazio | planilha de Vendas | manter — cancelados e devolvidos **por mês** passam a aparecer na Inteligência comercial, como a origem declara |
| Consulta livre | `/query/catalog` | ok para Ads, vazio para vendas | idem | **movida para Produtos** nesta onda, junto das três consultas prontas que são a mesma tela |

## Publicidade

| Tela | Endpoint | Estado medido | Causa | Decisão |
|---|---|---|---|---|
| Plano de ajustes (e diagnóstico do período) | `/management/ads-adjustments`, `/management/campaign-diagnosis` | ok | — | manter |
| Teto por campanha | `/management/ads-budget` | ok | — | manter |
| Verba por marca (por anúncio, por campanha, regras) | `/management/brand-allocation`, `/management/brand-plan`, `/management/brand-budget` | ok | — | manter |
| CPC e ROAS objetivo | `/management/cpc` | ok (parcial declarado) | — | manter |
| Campanhas | `/management/ads-intelligence` | ok | — | manter |
| Anúncios | `/management/ads-intelligence/ads` | ok | — | manter |
| Funil de Ads | `/analytics/cockpit` | parcial | componentes de custo ausentes, declarados | manter |
| Detalhe publicitário | nenhum endereço próprio: lê `analyses` (análises manuais) e `/analytics/conversion-funnel` | **legado** | o gráfico de margem vem da tabela de análises manuais, que o fluxo de planilhas não preenche | **a decidir com o usuário**: reconstruir sobre os relatórios ou aposentar. Não foi alterada nesta onda |

## Financeiro

| Tela | Endpoint | Estado medido | Causa | Decisão |
|---|---|---|---|---|
| Inteligência comercial | `/analytics/business-intelligence` | ok | — | **nova nesta onda**; abre a área porque é a única leitura de resultado que as planilhas sustentam sozinhas |
| DRE do mês | `/analytics/financial-overview` | parcial | componentes de custo ausentes, declarados | manter |
| DRE por pedido e SKU | `/analytics/order-dre` | indisponível | planilha de Vendas | manter |
| Fluxo de caixa | `/analytics/admin-overview` | indisponível | planilha de Vendas e liquidação | manter |
| DRE da empresa | `/company/dre` | indisponível | planilha de Vendas e custos gerais | manter |
| Calculadora de preço | `/company/pricing/product-calculator` | ok | entradas manuais | manter |

## Análises

| Tela | Endpoint | Estado medido | Causa | Decisão |
|---|---|---|---|---|
| Descritiva, Exploratória, Diagnóstica | `/analytics/templates` + `/analytics/run` | templates listados, execução sem base | os templates do catálogo rodam sobre a tabela de **análises operacionais**, que o fluxo de planilhas não preenche | a faixa "Confiança da base" e os playbooks já apontam as leituras que funcionam; **candidato a apontar os templates para os fatos importados** |
| Preditiva | `/analytics/forecast` | `insufficient_history` | os fatos de Ads são totais de período, sem série diária | correto; a tela diz o que falta |

## Dados

| Tela | Endpoint | Estado medido | Causa | Decisão |
|---|---|---|---|---|
| Importar planilhas | `/ml-reports/*`, `/datasets/batches` | ok | — | manter |
| Custos e impacto | `/costs/*` | ok | — | manter |
| Resultado líquido | `/net/result` | parcial | lucro depende de imposto e custo | manter |
| Origem das vendas | `/sales/origin` | ok | direta e indireta pedem Vendas por publicidade | manter |
| Qualidade dos dados | `/data/quality`, `/data/ads-exports` | ok | — | manter |
| Configurações | `/company/profile`, `/analytics/admin-overview` | ok | — | manter |
| Conferência de fontes | `/analytics/source-reconciliation` | ok | — | **nova nesta onda** |
| Laboratório SQL | `/lab/catalog`, `/lab/query` | ok | — | manter |
| Ferramentas | nenhum: catálogo de atalhos | **legado** | é um índice de telas que já estão no menu de 6 áreas | **a decidir**: aposentar ou virar índice de roadmap. Não foi alterada nesta onda |
| Tendências (antigo) | `/analytics/indicator-review` | indisponível | depende do DRE por pedido (planilha de Vendas) | é dependente de fonte, não morta; **o rótulo "(antigo)" engana** e deveria mudar |
| Envelopes (avançado) | `/advertising/budgets/*` | ok, sem dados | nenhum envelope criado; o fluxo de planilhas não cria | manter como avançado |

## Superfície de API sem tela

Endpoints que nenhuma tela chama hoje. Não quebram nada, mas são código a manter e um risco de resposta
grande sem limite:

| Endpoint | Observação |
|---|---|
| `/analytics/campaign-tree` | resposta sem limite de linhas (megabytes numa conta com muitos anúncios) |
| `/analytics/ad-profitability` | idem |
| `/management/sales-completeness` | usado por outros módulos no servidor, não pela tela |
| `/ads-spreadsheet/*` | caminho de importação anterior ao de relatórios do Mercado Livre |
| `/intelligence/memory` | leitura de memória do copiloto |
| `/advertising/metrics` | leitura genérica de métricas de Ads |

**Decisão**: antes de ligar qualquer um destes a uma tela, pôr limite de linhas e paginação de servidor
(regra do `AGENTS.md` §18). Enquanto não há tela, ficam documentados aqui.

## O que fecharia a maior parte das lacunas

1. **Planilha de Vendas (por pedido)** — Vendas › Relatório de vendas (Excel). Destrava DRE por pedido e
   por SKU, fluxo de caixa, margem real, tarifa por faixa, curva ABC, cancelamentos por pedido e as três
   consultas prontas de Produtos.
2. **Custo por SKU** — Financeiro › Custos e impacto. Destrava margem por produto e saúde do anúncio.
3. **Desempenho por anúncio** — relatório de desempenho dos anúncios. Destrava o Funil por anúncio.
4. **Desempenho dos produtos mês a mês desde janeiro** — destrava a tendência do ano. A comparação com o ano
   anterior exige também os meses do ano anterior (o mesmo relatório com o período do ano anterior; ADR 0030).
