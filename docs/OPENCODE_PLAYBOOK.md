# Playbook — orientar o OpenCode a construir o equivalente a Cargoos/AdMan a partir das planilhas do Mercado Livre

**Contexto:** este documento vale para o repositório Dash Analytics (FastAPI + React/TypeScript), que já tem a fundação de importação, catálogo semântico, orçamento/Ads e DRE da empresa. O objetivo é chegar à **inteligência financeira interna** que Cargoos e AdMan entregam — sem extensão, sem API, só planilhas.
**Versão:** 1.0 · **Revisão:** 25/11/2026

---

## 1. Resposta curta

Não peça "construa o sistema igual ao Cargoos". Peça **uma capacidade por vez**, com três coisas sempre juntas:

1. **Contrato de dados** — quais colunas reais da planilha alimentam quais campos canônicos.
2. **Regra de cálculo** — fórmula, grão, moeda, cobertura e o que fazer quando falta dado.
3. **Critério de aceite verificável** — teste + número esperado + tela/endpoint que prova.

No OpenCode, isso significa: `/samples` com exports reais anonimizados → `AGENTS.md` com as regras → `docs/` com o contrato do dataset → prompt de uma fase → rodar testes → só então a próxima fase.

## 2. Stack deste projeto (não é a do tutorial genérico)

| O tutorial sugere | Este repositório usa | Por quê |
|---|---|---|
| Python + **Pandas** | **Polars** para transformação e **DuckDB** para staging/SQL | Performance, tipagem e o padrão já registrado em `AGENTS.md`; Pandas não é dependência |
| Flask/Django | **FastAPI** + Pydantic | Contratos tipados, OpenAPI, SSE e testes já existentes |
| PostgreSQL | **SQLite local** (`data/sqlite/app.db`) | Local-first, zero servidor; PostgreSQL/Alembic é trilha hospedada (ADR 0002) |
| Tailwind/Tremor/Recharts | **Design system próprio + ECharts 6** | Já implementado; não introduzir segunda stack visual |
| JOIN por "código do anúncio e SKU" | Chaves estáveis: `order_id`, `order_item_id`, `ad_id`/`MLB`, `SKU` como chave secundária | Nunca relacionar por título; SKU pode faltar ou repetir |

**Relatórios já suportados hoje:** itens de pedidos (CSV/XLSX, preview + publicação) e Product Ads (preview + publicação). Histórico de COGS existe só como prévia temporal. **Ainda faltam:** pagamentos/liquidações, devoluções/reembolsos, estoque Full, tabela de tarifas e DRE por pedido.

## 3. Passo 0 — preparar o contexto que a IA vai ler

### 3.1 Amostras reais em `/samples`

Crie `samples/` na raiz (já previsto no `.gitignore`; o README é versionado). Regras:

- 10–20 linhas por relatório, **anonimizadas** (troque nomes, e-mails, endereços e IDs de pedido por valores fictícios; mantenha o formato).
- Um arquivo por relatório e por formato: `vendas_2026-11.csv`, `product_ads_2026-11.xlsx`, `estoque_full_2026-11.csv`, `tarifas_ml_2026.xlsx`, `custos_sku.csv`.
- O cabeçalho original **não muda** — é ele que ensina o parser. Não traduza colunas.
- `samples/README.md` deve registrar: origem (Seller Center → qual relatório), período, delimitador, codificação, formato numérico (vírgula decimal?), aba/Tabela no XLSX e o que foi anonimizado.

Sem amostra real, a IA inventa nome de coluna. Com amostra, ela mapeia o que existe.

### 3.2 O que acrescentar no `AGENTS.md`

O arquivo já contém as regras financeiras e de segurança. Acrescente um bloco operacional (ou referencie este playbook) com:

```markdown
## Contratos de planilhas do Mercado Livre

- Antes de implementar qualquer parser, leia `samples/README.md` e a amostra do relatório.
- Não invente nome de coluna: mapeie o cabeçalho real para o campo canônico e registre o alias.
- Todo dataset declara grão, chave, moeda, período e política de nulos em `docs/contracts/<dataset>.md`.
- Relatório de vendas: manter TODOS os status; cancelado/devolvido não é receita líquida.
- Tarifa, frete, imposto e Ads são componentes separados; nunca somar dois impostos ou copiar custo de campanha para anúncio.
- Ausente = `unavailable`/`incomplete` com motivo; nunca zero.
- Dinheiro em Decimal/string decimal; percentual em pontos percentuais (7.2 = 7,2%).
- Amostras em `samples/` são dados do vendedor: não versionar, não enviar a serviço externo, não logar conteúdo.
- Só considerar pronto com teste de domínio + teste de API + atualização do catálogo semântico quando a métrica for nova.
```

### 3.3 Ordem de leitura obrigatória do agente

1. `AGENTS.md` · 2. `docs/SPEC.md` · 3. `docs/03-ETL-INGESTION-AND-RECONCILIATION.md` · 4. `docs/04-ANALYTICS-STATISTICS-AND-ML-ENGINE.md` · 5. `metrics/metric_catalog.yml` · 6. `docs/contracts/<dataset>.md` + `samples/` · 7. ADRs.

## 4. Mapa Cargoos/AdMan → este repositório

| Pilar | Planilhas necessárias | O que já existe | Lacuna a construir |
|---|---|---|---|
| **DRE & lucro real** | Relatório de Vendas (pedidos/itens) + Custos/CMV + tabela de tarifas | Importação de itens, COGS em prévia, DRE da empresa, motor de desvios | Ingestão de pagamentos/tarifas/frete/impostos/devoluções por pedido; DRE por pedido e por SKU |
| **Performance de Ads** | Product Ads / Campanhas | Fatos de Ads por grão, ACOS/ROAS, orçamento e reconciliação, fixture de referência | Ingestão da planilha de Ads amarrada a campanha/anúncio; TACOS com receita total do período; detecção de campanha em prejuízo |
| **Saúde dos anúncios** | Vendas + Estoque Full | Clusters `champion`/`drain`/`opportunity_*` no portfólio | Ingestão de estoque Full; semáforo Saudável/Em Risco/Prejuízo cruzando margem, devolução e cobertura |
| **Simulador de preço** | Tabela de tarifas + CMV + alíquota | `calculate_markup_price`, simulador com perfil da empresa | Tabela de tarifas versionada por faixa/modalidade; preço mínimo (lucro zero) e preço-alvo |
| **Curva ABC** | Vendas + margem | — | Curva ABC por faturamento e por margem, com corte configurável |

**Limite honesto:** planilhas não dão concorrência, Buy Box, visitas em tempo real nem leilão. O sistema deve brilhar em custo, tarifa, frete, devolução, Ads e estoque — e dizer "indisponível" para o resto.

## 5. Prompts prontos (copiar, colar e adaptar ao lote real)

> Use o modo de planejamento antes de cada prompt de construção. Um prompt = uma capacidade. Sempre inclua "não implemente nada fora do escopo".

### Prompt 1 — Contrato e ingestão do Relatório de Vendas

```text
Contexto: leia AGENTS.md, docs/03-ETL-INGESTION-AND-RECONCILIATION.md,
docs/contracts/ e samples/README.md + a amostra de vendas.

Tarefa: criar o contrato do dataset "order_items" e a ingestão do Relatório de
Vendas do Mercado Livre (CSV/XLSX) no pipeline existente de staging.

Requisitos:
- Mapear as colunas reais da amostra para campos canônicos: order_id, order_item_id,
  order_date, sku, listing_id (MLB), quantity, gross_item_amount, unit_price,
  sale_fee, shipping_cost_seller, taxes, discount, status, currency.
- Preservar TODOS os status (cancelado, devolvido, reembolsado) e o valor bruto;
  não excluir linhas e não tratar status como receita.
- Se tarifa/frete/imposto vierem agregados no relatório, registrar o componente
  agregado e o campo de origem; não separar por estimativa silenciosa.
- Chave única: order_item_id quando existir; senão (order_id, sku, linha).
- Decimal para dinheiro, datas com timezone declarado, moeda por linha ou do lote.
- Criar docs/contracts/order_items.md com grão, chave, colunas, nulos e reconciliação.
- Testes: CSV com BOM + decimal brasileiro; coluna ausente; status devolvido;
  total de controle vs soma das linhas.

Aceite: preview e validação mostram pedidos distintos, unidades, valor bruto,
tarifa, frete e imposto por linha; ausentes aparecem como indisponíveis.
Não altere o frontend nesta etapa.
```

### Prompt 2 — DRE por pedido e por SKU + Curva ABC

```text
Contexto: leia o contrato order_items, o motor de métricas e o catálogo
metrics/metric_catalog.yml.

Tarefa: implementar o motor de DRE por pedido/item e a agregação por SKU.

Fórmulas (documentar no catálogo com id e versão):
- receita_liquida = valor_bruto - descontos - devolucoes_reembolsos
- contribuicao_pre_ads = receita_liquida - cmv - tarifa - frete_vendedor - impostos - embalagem
- lucro_por_venda = contribuicao_pre_ads - custo_ads_atribuido
- margem_percentual = contribuicao / receita_liquida * 100 (pontos percentuais)

Regras:
- Imposto: usar a alíquota efetiva da empresa; NUNCA somar imposto do canal.
- CMV: último custo com valid_from <= data do pedido; sem custo = "unavailable".
- Ads: só atribuir quando houver vínculo explícito por campanha/anúncio e mesma
  janela; sem vínculo, mostrar "não atribuído" (não ratear).
- Cancelado/devolvido não compõe receita líquida; mostrar o efeito separadamente.
- Curva ABC por faturamento e por margem, corte configurável (padrão 80/15/5),
  sempre sobre somas no período.

Aceite: teste com 3 pedidos (um devolvido, um sem CMV, um com Ads) provando
que nenhum ausente vira zero, que o devolvido não infla receita e que a soma
por SKU reconcilia com o total do período.
```

### Prompt 3 — Ads por planilha + campanha em prejuízo

```text
Contexto: leia backend/app/analytics/ads_metrics_service.py, a fixture de
Product Ads e samples/ do relatório de Ads.

Tarefa: ligar a planilha de Product Ads/Campanhas ao pipeline de fatos diários.

Requisitos:
- Grão explícito: campaign, ad_group ou ad — o relatório declara o nível.
- Campos: data, campanha/ID, grupo/ID, anúncio/ID, impressões, cliques,
  investimento, receita atribuída, janela e regra de atribuição.
- Rejeitar (409) consulta que misture janelas, regras ou moedas incompatíveis.
- ACOS = investimento / receita atribuída (razão entre somas);
  TACOS = investimento / receita total do MESMO perfil/período/moeda.
- Campanha em prejuízo = ACOS > ACOS de equilíbrio (contribuição pré-Ads /
  receita atribuída), somente quando os componentes existirem; senão, explicar a lacuna.
- Não copiar gasto de campanha para anúncio; resíduo não alocado permanece visível.

Aceite: fixture de referência reconciliada (380 cliques, R$ 67,25, ACOS 7,2001%);
teste de campanha com ACOS acima do equilíbrio marcada como "prejuízo";
teste de mistura de janelas rejeitada.
```

### Prompt 4 — Estoque Full + saúde do anúncio

```text
Contexto: leia a Central de SKUs (backend/app/analytics/sku_portfolio.py) e os
clusters de saúde existentes.

Tarefa: ingerir o relatório de Estoque Full e classificar cada anúncio/SKU.

Regras:
- Snapshot com data de referência; nunca somar snapshots de dias diferentes.
- Cobertura em dias = estoque vendável / média diária de vendas da janela
  declarada; sem histórico suficiente = "insufficient_history".
- Semáforo:
  Saudável: contribuição pós-Ads > 0, devolução abaixo do limite e cobertura
            entre o mínimo e o máximo configurados.
  Em Risco: contribuição > 0, mas cobertura fora da faixa ou devolução alta.
  Prejuízo: contribuição pós-Ads <= 0 com custos completos.
- Se faltar CMV, tarifa ou frete, classificar como "indeterminado" e dizer o motivo.

Aceite: teste com 4 SKUs (saudável, risco por cobertura, prejuízo, indeterminado);
snapshot de estoque não é somado; semáforo visível na Central de SKUs.
```

### Prompt 5 — Tabela de tarifas versionada + preço mínimo

```text
Contexto: leia backend/app/analytics/pricing.py, o perfil da empresa e
samples/ da tabela de tarifas.

Tarefa: cadastrar a tabela de tarifas do Mercado Livre com vigência e faixas.

Requisitos:
- Tarifa por modalidade (Clássico/Premium), faixa de preço e site, com
  valid_from/valid_to; nunca sobrescrever o histórico usado em vendas passadas.
- Preço mínimo (lucro zero) = (CMV + frete + embalagem + custo fixo alocado)
  / (1 - aliquota_imposto - tarifa_percentual) - componente fixo da tarifa.
- Preço-alvo = preço que entrega a margem desejada pelo perfil.
- Simulação é cenário: não altera anúncio, não grava como realizado.
- Se a faixa de tarifa não cobrir o preço simulado, recalcular ou informar
  que a faixa é indeterminada (nunca usar a faixa errada em silêncio).

Aceite: teste de preço mínimo com tarifa percentual + fixa + imposto + CMV;
teste de faixa de preço que muda a tarifa; teste de preço abaixo do mínimo
sinalizado; histórico de tarifa preservado.
```

### Prompt 6 — Dashboard React (KPIs + semáforo + Ads)

```text
Contexto: leia src/design-system, frontend/contracts, src/lib/format.ts e as rotas
já existentes. NÃO criar segunda stack visual nem calcular métrica no componente.

Tarefa: montar a tela principal com dados exclusivamente da API:
- cards: Faturamento, Lucro/Contribuição, Margem %, TACOS, ACOS;
- tabela de anúncios com colunas ordenáveis e semáforo de saúde;
- aba de Ads com ACOS vs. ACOS de equilíbrio e destaque de campanhas em prejuízo;
- upload de planilhas (vendas, Ads, estoque, custos, tarifas) com preview,
  mapeamento e confirmação;
- faixa de contexto com período, moeda, origem, data_as_of e cobertura.

Regras:
- Todo número vem da API como string decimal; formatar sem float.
- Estados loading/empty/unavailable/partial/estimated/error implementados.
- Nenhum cálculo de ACOS/TACOS/margem no React.
- Contratos Zod + query keys contendo workspace/perfil/período/filtros.

Aceite: build + lint limpos; teste de contrato; tela responde "quanto sobrou"
em até 3 cliques; números da tela idênticos aos da API para a mesma fixture.
```

### Prompt 7 (opcional) — Exportação com manifesto

```text
Tarefa: exportar XLSX multi-abas (DRE, SKUs, Ads, estoque) + HTML autocontido,
com manifesto de filtros, período, moeda, versões de catálogo, cobertura,
data_as_of e lineage. Neutralizar formula injection. Testar reprodutibilidade.
```

## 6. Erros que fazem a IA se perder (evite no prompt)

| Erro | Consequência | Faça assim |
|---|---|---|
| "Crie o sistema completo igual ao Cargoos" | A IA inventa colunas, mistura grãos e entrega tela sem dado | Uma capacidade por prompt, com contrato e aceite |
| Pedir Pandas porque o tutorial usou | Duas stacks tabulares, retrabalho | Exija Polars/DuckDB, já padrão do repo |
| Não fornecer amostra real | Nome de coluna inventado, parser quebrado | `samples/` anonimizado + `docs/contracts/` |
| Aceitar "zero quando faltar" | Margem falsa | Exija `unavailable` com motivo |
| Join por título/SKU aproximado | Dupla contagem e vínculo errado | Exija `order_id`/`order_item_id`/`MLB` |
| Copiar gasto da campanha para anúncios | ACOS por anúncio falso | Fato no grão nativo; resíduo visível |
| Somar imposto do canal + imposto da empresa | Dupla contagem | Imposto efetivo da empresa substitui o do canal |
| Pedir "dados de concorrentes" | Promessa impossível sem API/extensão | Foco em inteligência interna; dizer o que é indisponível |

## 7. Ordem de execução recomendada

1. **P1 Vendas** → 2. **P2 DRE/ABC** → 3. **P3 Ads** → 4. **P4 Estoque/saúde** → 5. **P5 Tarifas/preço** → 6. **P6 Dashboard** → 7. **P7 Exportação**.
   Cada fase: testes verdes → validadores de catálogo → build → próxima.

**Definição de pronto por fase:** contrato documentado em `docs/contracts/`; teste de domínio com caso de borda; teste de API; métrica nova no `metric_catalog.yml` (com `python scripts/validate_metric_catalog.py`); nenhuma chamada externa; nenhum `float` em dinheiro; nenhum ausente virando zero.

## 8. Checklist final de paridade (o que provar na demo)

- [ ] DRE por pedido e por SKU com tarifa, frete, imposto, CMV e devolução separados.
- [ ] ACOS, TACOS, ROAS e ACOS de equilíbrio por campanha/anúncio, com janela declarada.
- [ ] Campanhas em prejuízo destacadas e resíduo não alocado visível.
- [ ] Semáforo Saudável/Em Risco/Prejuízo/Indeterminado com motivo.
- [ ] Preço mínimo e preço-alvo a partir da tabela de tarifas vigente.
- [ ] Curva ABC por faturamento e margem.
- [ ] Exportação com manifesto e lineage.
- [ ] Nenhuma afirmação de concorrência/Buy Box/visitas em tempo real.
