# Contrato do dataset `ml_listing_performance` (Desempenho dos anúncios / Mercado Livre)

Relatório **Métricas de desempenho dos seus anúncios** (Métricas › Desempenho das publicações). Conferido
contra a exportação real de 31/10 a 30/11/2026 (5.115 linhas de dados, 18 colunas, uma aba `Relatório` e uma
`Definições`). Leitor: `backend/app/imports/ml_listing_performance_report.py`.

**Grão:** anúncio × variação × período (`listing_variation_period`). O período vem escrito na 3ª linha do arquivo
("de 31 de outubro de 2026 até 30 de novembro de 2026") e vale para todas as linhas: é um **retrato do período**, não
uma série por dia.

**Chave natural:** `desempenho_anuncio|<início>|<fim>|<ID do anúncio>|<variação>`. A versão mais recente (lote
publicado por último) vale por chave, e a anterior é apagada na publicação (ADR 0019): reverter o lote novo **não** traz
a anterior de volta. Períodos diferentes têm chaves
diferentes: ficam lado a lado e **nunca são somados** (a tela mostra um período por vez).

**Reconhecimento:** pelo cabeçalho (`ID do anúncio`, `Visitas únicas`, `Quantidade de vendas`, `Vendas brutas`, e
`Anúncio` ou `Publicação` como título) e pelo topo do arquivo: título escrito ou, no formato de dez/2026, as células
do topo como fórmulas não resolvidas (`=PRODUCT_PERFORMANCE_REPORT_TITLE`, `#NAME?`).

**Formato de dez/2026** (exportação real de 27/11 a 04/12/2026, 193 linhas):
- O topo vem sem título e sem período. O período é lido do nome que o ML dá ao arquivo
  (`Relatorio_desempenho_publicacoes_AAAA_MM_DD-AAAA_MM_DD`), com aviso para conferir. `period_source = file_name`.
- Com datas no topo, elas prevalecem sobre o nome.
- A coluna do título chama-se `Publicação`.
- Vendas brutas trazem centavos.
- **Só anúncios com venda:** quando todas as linhas têm venda > 0, o arquivo é marcado `sold_only` e cada linha leva
  `sold_only_export`. Sem os anúncios com visita e sem venda, a conversão somada fica acima da real. A tela de funil e
  a rotina avisam, e a rotina trata o período como parcial.

## Campos

| Coluna no arquivo | Campo | Tipo | Observação |
|---|---|---|---|
| ID do anúncio | `listing_id` | texto | Obrigatório. Só dígitos neste relatório (sem o prefixo `MLB`); `listing_key` guarda só os dígitos para amarrar com outros relatórios |
| Anúncio | `title` | texto | Só para exibir; **nunca** chave de junção |
| Status atual | `status`, `active` | texto, bool | `Ativa`/`Inativa`; vazio → `active = null` |
| Variação | `variation` | texto | Vazio é válido (anúncio sem variação) |
| SKU | `sku` | texto | Pode faltar e pode se repetir; chave secundária |
| Qualidade do anúncio | `quality` | texto | `Básica`, `Sem calcular`… guardado como veio |
| Experiência de compra | `experience` | texto | `Boa`, `Média`, `Ruim`, `Sem calcular` |
| Visitas únicas | `visits_unique` | inteiro ≥ 0 | Por anúncio |
| Quantidade de vendas | `sales_count` | inteiro ≥ 0 | Contagem do ML; maior que pedidos do relatório de Vendas |
| Compradores únicos | `buyers` | inteiro ≥ 0 | Só a contagem agregada |
| Unidades vendidas | `units` | inteiro ≥ 0 | — |
| Vendas brutas (BRL) | `gross` | decimal ≥ 0 | Reais inteiros até nov/2026 (o ML arredondava); com centavos a partir de dez/2026 |
| % de participação | `share_pct` | decimal (pontos %) | Arredondado pelo ML |
| Conversão de visitas em vendas | `conversion_sales_pct` | decimal (pontos %) | Arredondado e pode passar de 100 |
| Conversão de visitas em compradores | `conversion_buyers_pct` | decimal (pontos %) | Idem |
| Total de opiniões / ruins / boas | `reviews_total`, `reviews_bad`, `reviews_good` | inteiro ≥ 0 | — |

Percentuais ficam em pontos percentuais (`7,2%` → `7.2`). Número sem formato `%` numa base tratada tem a escala
decidida pela própria linha (ADR 0019): vendas ÷ visitas, compradores ÷ visitas e vendas brutas ÷ total do arquivo,
× 100. Fração comprovada é multiplicada por 100, com aviso. Sem comprovação, o valor vira `null`, com aviso, em vez de
ser adivinhado. Zero fica zero. Nenhum indicador lê esses três campos: conversão e participação são recalculadas dos
componentes. Dinheiro e contagens são `Decimal` e vão ao payload como
texto. Colunas de nome, documento, endereço ou rastreio de comprador **não existem** neste relatório e nunca são lidas.

## Regras de leitura (todas com teste em `tests/test_listing_performance.py`)

1. **Tudo vem como texto**, inclusive números: `"1.646"`, `"R$ 1.646"`, `"9,9%"`. O ponto é separador de milhar.
2. **Vazio é indisponível (`null`), nunca zero.** `"0"` escrito no arquivo é zero de verdade. Um anúncio sem visitas
   *registradas* não é igual a um anúncio com zero visitas.
3. **Linha final em branco** (a exportação termina com uma) é ignorada, sem ir para a quarentena.
4. **Quarentena:** linha sem ID (`sem_id_anuncio`) ou com valor que não é número ou é negativo (`metrica_ilegivel`).
5. **Linha repetida (mesmo ID e mesma variação):** o relatório repete as visitas do anúncio e divide as vendas entre
   as linhas (caso real: `152` visitas nas duas, `0` venda numa e `9` na outra). Somar contaria as visitas em dobro,
   então vale o **maior valor de cada métrica** e o aviso diz quantos casos houve. Mesmo ID com variações diferentes são
   linhas legítimas e ficam separadas.
6. **Período obrigatório** (ADR 0018). A precedência é:
   1. a frase "de … até …" escrita acima do cabeçalho (`period_source = file`);
   2. o período informado pelo vendedor (`informed`), que é ignorado com aviso se discordar do escrito;
   3. o nome do arquivo (`file_name`), com aviso para conferir.

   Sem nenhum deles, a prévia responde `needs: ["period"]` e a tela pede as duas datas; o arquivo não é recusado. O
   período informado entra na identidade do lote.
7. **Base tratada como Tabela do Excel:** a linha de totais da Tabela fica fora. Sem ela, essa linha dobrava as vendas
   brutas em silêncio. Uma linha "Total" digitada fora da Tabela só é reconhecida na coluna do ID do anúncio. Filtro
   ligado não remove linha. Percentual com formato `%` é lido em pontos percentuais. O cabeçalho é encontrado nas 15
   primeiras linhas, com ou sem título.

## Cuidados na análise (`backend/app/analytics/listing_performance.py`)

- **Conversão** = Σ vendas ÷ Σ visitas, só nas linhas com os dois valores conhecidos. Nunca a média das conversões
  por anúncio. A conversão por linha é recalculada; a do arquivo é guardada só como origem.
- **Amostra mínima:** abaixo de 30 visitas (`min_visits`, configurável) a conversão de um anúncio é ruído (1 venda em
  10 visitas = 10%). A tela marca "amostra pequena", e "converte acima da média" exige ≥ 2 vendas e visitas suficientes.
- **Soma de visitas** passa das visitas únicas da conta (o mesmo comprador em dois anúncios conta duas vezes): serve
  para comparar anúncios entre si, não para dizer quantas pessoas visitaram a loja.
- **Vendas brutas arredondadas:** servem para ordenar e fazer Pareto; o faturamento exato sai do relatório de Vendas.
- **Sem custo, tarifa, frete nem Ads:** nada aqui fala de margem ou lucro. É diagnóstico de funil (visita → venda).
- Segmentos (exclusivos): `vendem`, `trafego_sem_venda`, `pouco_trafego`, `sem_visita`, `sem_dados`. Filtros
  sobrepostos: `converte_acima_media`, `experiencia_ruim`. As leituras de cada segmento são hipóteses a conferir.
- Visitas somadas entre **variações do mesmo anúncio** podem repetir o total do anúncio; no arquivo real isso aparece
  num único caso (0 visitas), sem efeito. Se aparecer em mais casos, revisar.

## Reconciliação

Unidades vendidas do arquivo real somam 2.486 no período 31/10–30/11, contra 2.434 do relatório mensal da conta em
novembro: a diferença de 52 é compatível com o 31/10 estar só no relatório por anúncio. Não há reconciliação
automática quando o período cruza dois meses.

**Como conferência de completude da planilha de Vendas** (`sales_completeness`, ADR 0015 e 0030): vale o período que a
planilha cobre inteiro. Um período maior que ela (ex.: o ano até hoje) só é usado quando não há nenhuma conferência
exata (nenhum mês fechado do relatório da conta coberto inteiro pela planilha), e a mensagem diz que a comparação não é
no mesmo intervalo.

**Colunas ausentes:** um campo com dois nomes aceitos (título: `Anúncio` ou `Publicação`) só entra em `columns_missing`
se nenhum dos dois estiver no arquivo.

## API

`GET /api/v1/listings/performance` — envelope de paginação do servidor (`items`, `page`, `page_size`, `total`,
`filtered_total`, `has_more`, `sort`, `tie_breaker = source_row`) mais `kpis`, `segments`, `concentration`,
`quality`, `periods`, `data_as_of`, `calculated_at`. Parâmetros validados por lista fechada: `period`, `segment`,
`status`, `q` (≤ 80), `sort` (`gross`, `visits`, `sales`, `units`, `conversion`, `title`, `listing_id`, `result`), `direction`,
`min_visits`, `page`, `page_size` (≤ 200). Ausente é sempre o último, nos dois sentidos de ordenação.

Cada item traz também `inputs` (custo, tarifa e taxa fixa), `estimated_result`, `result_missing` e `economics` (a cascata
abaixo, ou `null` sem vendas no relatório de Vendas); o envelope traz `costs_masked` e `economics` (a cascata do período).
Implementação: `backend/app/analytics/listing_economics.py` (cascata) e `listing_costs.py` (custo, tarifa, taxa, máscara);
testes em `tests/test_listing_economics.py` e `tests/test_listing_costs.py`.

## Resultado por anúncio: da venda bruta à contribuição, com e sem Ads

O custo do produto é **opcional**. Sem ele a cascata vai até `after_ads_before_cost`; com ele acrescenta as duas
contribuições. Fontes: relatório de Vendas (linhas do período do relatório de desempenho, todos os status), relatório de
anúncios patrocinados por anúncio (gasto e receita atribuída) e Configurações (imposto e embalagem). Ausente é `null`, nunca
zero; `missing` lista o que falta (`platform_costs`, `unit_cost`, `ads_spend`, `tax_rate`, `packaging`).

Ordem do cálculo (valores positivos; o que sai é subtraído):

| Campo | Definição |
|---|---|
| `gross` | Σ valor das linhas, todos os status. `gross_ads` = linhas com "Venda por publicidade" do Vendas; `gross_organic` = o resto |
| `cancelled` | parte do `gross` de linhas canceladas/devolvidas (base do imposto: o imposto incide só sobre `gross − cancelled`) |
| `refunds`, `fee`, `shipping`, `bonus` | cancelamentos/devoluções, "Tarifa de venda e impostos" + parcelamento + acréscimo no preço, frete líquido pago pelo vendedor, bônus do Mercado Livre |
| `other_deductions` | `repasse − (gross − refunds − fee − shipping + bonus)`: o que o Total do relatório desconta sem coluna própria |
| `repasse` | Σ "Total (BRL)" do Vendas: o que cai na conta |
| `tax`, `packaging` | alíquota efetiva declarada × venda reconhecida; custo de embalagem declarado × unidades reconhecidas. Sem declaração: `null`, `tax_included`/`packaging_included` = `false` e a conta fica antes do imposto |
| `before_cost_before_ads` | `repasse − tax − packaging` |
| `spend`, `ads_revenue` | gasto e receita atribuída do relatório de Ads por anúncio. `acos = spend ÷ ads_revenue`; `tacos = spend ÷ gross` (pontos percentuais) |
| `after_ads_before_cost` | `before_cost_before_ads − spend` |
| `product_cost` | custo unitário do SKU × unidades reconhecidas; só com custo informado |
| `contribution_before_ads` / `contribution_after_ads` | `before_cost_before_ads − product_cost` / `… − spend`; só com custo |

`pct_of_gross` traz cada etapa em pontos percentuais da venda bruta do anúncio (`7.2` = 7,2%).

**Gasto de Ads só é conhecido (`ads_known`) quando o relatório cobre ao menos 95% dos dias do período.** Entram só relatórios
que cabem inteiros no período; os que o ultrapassam aparecem em `ads.excluded`. Com a cobertura suficiente, anúncio ausente do
relatório tem gasto `0.00`; com cobertura menor, o gasto é `null` para **todos** (ausência num relatório parcial não prova
gasto zero) e `ads_known = false`. Linhas vindas de pacote com vários produtos têm o dinheiro repartido por preço × unidades:
contam em `allocated_lines` e são estimativa.

**Resumo do período** (`economics` no envelope): mesma cascata somada sobre os anúncios com venda no Vendas
(`listings`), mais `ads_share_pct`, `unmatched_gross` (vendas de anúncios que não estão no relatório de desempenho, fora da
soma) e `ads` (`known`, `coverage_pct`, `covered_days`, `period_days`, `excluded`). Etapa com algum anúncio sem o dado vira `null`
no total (não se soma só o que existe). `with_cost` repete a parte que depende do custo **só sobre os anúncios com custo**
(`listings`, `share_of_gross_pct`, `gross`, `before_cost_before_ads`, `product_cost`, `contribution_*`, `pct_of_gross` sobre
o bruto desses anúncios): misturar anúncios com e sem custo daria uma contribuição que parece maior do que é.
`sales_vs_report` compara o bruto do Vendas com o do relatório de desempenho (`report_gross`, `sales_gross`, `ratio_pct`,
`matches`, `direction`). Fora de ±2% a tela avisa: `below` (Vendas soma menos: cobre só parte do período) ou `above` (soma mais:
períodos ou contas diferentes). Nos dois casos a cascata não é confiável até o Vendas ser reexportado.

**Ordem** (`sort=result`): `after_ads_before_cost` quando `ads_known`, senão `before_cost_before_ads`; nunca depende do custo
do produto. Sem vendas no Vendas cai para `estimated_result`; ausente é sempre o último.

**Modo privado:** `unit_cost`, `product_cost`, `contribution_before_ads`, `contribution_after_ads`, as razões deles em
`pct_of_gross` e `with_cost.*` viram `••••••` (`economics.masked = true`); o que vem antes do custo do produto continua
visível. `sort=result` volta para `gross` (ordenar pela contribuição revelaria o custo).

**Limites conhecidos:** `repasse` usa o Total do relatório (inclui o que o Mercado Livre desconta sem coluna própria, visível em
`other_deductions`); o relatório de desempenho arredonda as vendas em reais inteiros, o Vendas não; o imposto é a alíquota
efetiva declarada, não apuração fiscal; receita atribuída de Ads é atribuição, não incremento causal.

## Custo, tarifa e taxa (campos que a planilha completa, e que se digitam onde ela não traz)

Este relatório não traz custo, tarifa nem taxa (a tarifa real de cada anúncio vem do Vendas, na cascata acima). Três campos por anúncio aceitam digitação **somente onde nenhuma planilha
já traz o dado**; onde a planilha traz, o campo fica travado, com a origem.

| Campo (`field`) | Onde fica gravado | Entidade | Observação |
|---|---|---|---|
| `unit_cost` — custo do produto, R$/un. | `sku_unit_cost` | SKU | É o mesmo registro que a DRE e "SKUs sem custo" leem. Vale para todos os anúncios com o mesmo SKU (a tela mostra ×N). Anúncio sem SKU: travado, com o motivo. |
| `fee_rate` — tarifa de venda, % do preço | `listing_sale_fee_rate` | anúncio | Pontos percentuais (`14.5` = 14,5%). |
| `fixed_fee` — taxa fixa, R$/un. vendida | `listing_fixed_fee` | anúncio | |

**Precedência (a planilha manda):**

1. Vendas (`sale_fee`, que já soma tarifa, parcelamento e impostos): a tarifa efetiva do anúncio é a razão entre somas
   (Σ tarifa ÷ Σ valor das linhas) das linhas reconhecidas do período do relatório, sem canceladas/devolvidas e sem linhas
   com tarifa ou valor ausente. Com ela, a tarifa fica travada e a taxa fixa aparece como "na tarifa" (já incluída).
2. Planilha de custos (entrada com origem `planilha`, ou justificativa antiga "Planilha de custos…"): trava o custo.
3. Senão, o campo aceita digitação. Valor digitado nunca sobrescreve a planilha.

**Versionamento (AGENTS.md §6.2):** o digitado vale a partir do primeiro dia do período do relatório e entra aprovado, com
operador, justificativa e `origin = digitado`. Corrigir (mesmo início de vigência) cria entrada nova que substitui a
anterior; mesmo valor não grava; **não existe apagar**. Vigência futura ou entrada pendente não é usada. Valores são
`Decimal`, positivos, com ponto decimal e até 4 casas (a tela converte a vírgula); `fee_rate` de 0 a 100.

**Sobra estimada** (`estimated_result`, ordenável por `sort=result`, ausente sempre por último):
`vendas brutas − custo × unidades − tarifa% × vendas brutas − taxa × unidades`. Só existe com custo, tarifa e taxa (ou taxa
"incluída") conhecidos e com vendas no período; senão é `null` e `result_missing` diz o que falta. Zero digitado conta como
informado; ausente nunca vira zero. É uma estimativa: as vendas brutas vêm arredondadas pelo ML e não há frete, imposto nem
Ads. Serve para comparar anúncios, não para fechar resultado. **Só é usada quando o anúncio não tem vendas no relatório de
Vendas**; com Vendas, a tela mostra `economics` (frete, tarifa real, cancelamentos e Ads incluídos).

**Modo privado** (cabeçalho `X-Mask-Sensitive`, ou papel `analyst`/`viewer`): o servidor troca o custo do produto e a sobra
por `••••••`, trava o campo de custo e ignora `sort=result` (ordenar revelaria a margem relativa). Tarifa e taxa continuam
visíveis.

`PUT /api/v1/listings/inputs` (papéis `admin` e `manager`) — corpo `{listing_id, variation, period, field, value}`, com
`period = AAAA-MM-DD_AAAA-MM-DD` e `value` com ponto decimal. Respostas: `200` com os campos atualizados e a nova sobra;
`404` anúncio ou variação inexistente; `409` a planilha já traz o dado (nada é gravado); `422` valor ou período inválido.
