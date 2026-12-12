# Inteligência de anúncios de Ads (`/api/v1/management/ads-intelligence`)

Tela **Anúncios de Ads** (Onde investir › Anúncios, `/ads/anuncios`). Tipos de análise: **descritiva**, **diagnóstica**,
**inferencial**, **prescritiva** (hipóteses), **exploratória** (perfis) e **texto** (termos dos títulos). Preditiva,
coorte e sentimento aparecem em `coverage` como indisponíveis, com o motivo.

Fonte: relatório de anúncios patrocinados, dataset `ml_ads` (ver `product_ads.md`). Um arquivo pode trazer
vários períodos que não se sobrepõem (export mensal: o anúncio se repete mês a mês); sem recorte, o painel
**soma todos os períodos publicados** (`period.scope="todos"`, dias = soma dos blocos) e um período pode ser
escolhido explicitamente.
Código: `backend/app/analytics/ads_intelligence.py` (funções puras), `ads_intelligence_service.py` (cache e paginação),
`backend/app/api/v1/ads_intelligence.py` (rotas). Tela: `src/features/adsintel/`.

## Rotas

| Rota | O que devolve |
|---|---|
| `GET /api/v1/management/ads-intelligence` | O painel inteiro, **sem** a tabela de anúncios (`ads_total` diz quantas linhas há) |
| `GET /api/v1/management/ads-intelligence/ads` | A tabela de anúncios, paginada, filtrada e ordenada **no servidor** |

Parâmetros comuns: `report=AAAA-MM-DD_AAAA-MM-DD` (um período do relatório; **sem o parâmetro, vale a soma de
todos os períodos publicados**, com `period.scope="todos"` e `periods` listando cada bloco), `workspace_id`,
`profile_id`. O recorte global de período da tela **não vale aqui**: o painel é por período(s) de relatório.

Tabela: `page` (≥ 1), `page_size` (1–200), `sort` (`spend`, `revenue`, `roas`, `roas_shrunk`, `clicks`, `orders`,
`cvr_percent`, `cpc`, `expected_orders`, `p_value_low`, `clicks_missing`, `stop_loss_spend`, `campaign`, `title`),
`direction` (`asc`|`desc`), `campaign`, `verdict`, `status_group`, `q`, `highlight`. Desempate sempre por `key`
(`tie_breaker`), valor ausente vai para o fim, e o envelope é o de `backend/app/api/pagination.py`
(`total`, `filtered_total`, `has_more`).

- `verdict`: um código de leitura (ver abaixo), ou `waste` (**gastou e nenhum pedido**, qualquer leitura, o mesmo critério
  de `waste.zero_order_rows`), ou `evidence` (`sem_venda_forte` ou `sem_venda_provavel`).
- `status_group`: `ativo`, `pausado`, `desativado`, `movido`, `desconhecido`, `no_ar` (ativo ou sem status) ou `fora`
  (pausado, desativado ou movido).
- `q`: título, código do anúncio ou campanha, sem acento e sem diferença de maiúsculas.

O resultado fica em memória por (workspace, perfil, versão dos dados, período), no máximo 6. Importar ou reverter um
lote troca a versão dos dados e a próxima chamada recalcula. Nada é persistido como `analysis_run`: o painel é derivado e
recalculável, e `version`, `seed` e a versão dos dados reproduzem o mesmo resultado.

## Linha da tabela de anúncios

Grão: **anúncio dentro de uma campanha** (`key = campanha::anúncio`). O mesmo anúncio em duas campanhas é duas linhas, e o
painel diz isso (`totals.rows` linhas, `totals.ads` anúncios distintos). A concentração por anúncio conta cada anúncio
uma vez.

| Campo | Regra |
|---|---|
| `spend`, `revenue`, `clicks`, `impressions`, `orders` | Do relatório. `orders` ausente é `null`, nunca zero |
| `roas`, `cpc`, `ticket`, `cvr_percent` | Razões entre os valores da própria linha; `null` com denominador zero ou ausente |
| `status`, `status_group` | `ativo`, `pausado`, `desativado`, `movido` ou `desconhecido` (relatórios importados antes do status existir) |
| `campaign_cvr_percent`, `expected_orders` | Conversão dos **outros** anúncios da campanha, sem este, e `cliques × essa conversão` |
| `p_value_low`, `p_value_high` | Binomial: chance de **tantos pedidos ou menos** / **tantos ou mais** com a conversão da campanha |
| `verdict`, `verdict_label`, `action`, `evidence` | Leitura em português, a ação sugerida (hipótese) e a evidência com os números |
| `clicks_to_conclude`, `clicks_missing`, `stop_loss_spend` | Regra de parada (só para linha sem pedido e testável) |
| `roas_shrunk` | ROAS ajustado (ver abaixo) |
| `highlight` | Candidato a mais espaço (ver abaixo) |
| `cluster` | Número do perfil, quando há perfis |

## Regras estatísticas

1. **Base de comparação sem o próprio anúncio.** A conversão de referência de cada linha é a da campanha *sem* ela
   (`(pedidos da campanha − os dela) ÷ (cliques da campanha − os dela)`). Sem pedido conhecido, sem clique ou com base
   igual a zero: `sem_base` ou `sem_cliques`, nunca um veredito.
2. **Correção de múltiplos testes.** São milhares de anúncios testados: com 5% de erro por teste, dezenas aparecem "fora
   do esperado" só por acaso. `abaixo_do_esperado`, `acima_do_esperado` e `sem_venda_forte` exigem passar pela correção
   de **Benjamini–Hochberg a 10%** de falsas descobertas, feita separadamente para o teste de "menos" e o de "mais".
3. **Sem venda.** Com zero pedidos, `sem_venda_forte` passa pela correção; `sem_venda_provavel` tem chance de acaso
   ≤ 5% **sem** correção (e diz isso); o resto é `sem_venda_aguardar` (compatível com acaso).
4. **Regra de parada.** Cliques sem nenhum pedido a partir dos quais a chance de acaso fica abaixo de 5%:
   `n* = ⌈ln 0,05 ÷ ln(1 − p)⌉`, com `p` a conversão da campanha sem o anúncio. `clicks_missing = máx(0, n* − cliques)` e
   `stop_loss_spend = n* × CPC da campanha` (gasto ÷ cliques da campanha). Quanto menor a conversão da campanha, mais
   cliques são necessários, e muitas vezes mais do que qualquer anúncio recebe.
5. **ROAS ajustado (`roas_shrunk`).** `(receita + λ × ROAS da campanha) ÷ (gasto + λ)`, com λ = gasto mediano das linhas
   da campanha com gasto. Puxa para o ROAS da campanha quando o gasto é pequeno: uma venda em R$ 2 não vira campeã.
6. **Candidato a mais espaço (`highlight`).** `roas_shrunk ≥ 1,25 × ROAS da campanha`, ≥ 30 cliques, ≥ 2 pedidos e
   anúncio **no ar**. É hipótese a testar, não efeito medido.
7. **Anúncio fora do ar não é economia.** O gasto de linhas pausadas, desativadas ou movidas já passou: aparece em
   `waste.already_out_of_air` e na história, mas não entra em `running_with_evidence` nem em `still_inconclusive`.

## Blocos do painel

| Bloco | Conteúdo |
|---|---|
| `totals` | Soma e razões entre somas: ROAS, ACOS, CPC, CTR, conversão do clique e ticket de Ads (`orders_known` falso: conversão e ticket `null`) |
| `reconciliation` | Totais deste relatório contra os do relatório de campanha (`ml_campaign_summary.md`) **dos mesmos períodos**: com um período escolhido, só ele; com todos somados, a referência soma as linhas de campanha de cada período correspondente. `confere`, `diverge` (gasto e receita deste relatório e do de campanha, a diferença em R$ e %, as campanhas que só aparecem de um lado e as 5 maiores diferenças) ou `sem_base` (não há relatório de campanha daqueles períodos). Tolerância: R$ 0,05 ou 0,01% da campanha, o que for maior. O relatório por anúncio pode não trazer tudo que a campanha gastou e **os arquivos não dizem por quê**: a tela mostra o tamanho da diferença e não inventa a causa |
| `story` | Achados em ordem de leitura (`desperdicio`, `destaques`, `campanhas`, `concentracao`, `fora_do_ar`), cada um com `tone`, texto com os números do painel, `section` (onde se explica) e `cut` (recorte da tabela que lista os casos). Só existe o achado que o dado mostra |
| `concentration` | Curva de Pareto por anúncio (`curve`), quantos anúncios fazem 80% da receita, os 10 maiores e o gasto sem receita |
| `by_status` | Linhas e gasto por situação do anúncio |
| `verdicts` | Quantos anúncios, quanto gasto e quantos no ar em cada leitura. Cada anúncio cai em uma só |
| `campaigns` | Por campanha: gasto, receita, ROAS com **intervalo de 95%** (bootstrap por anúncio, 1.000 reamostras, semente fixa), conversão com intervalo de Wilson, `roas_vs_account` e `factors` |
| `waste` | Gasto em linhas sem pedido, separado em com evidência no ar, inconclusivo, já fora do ar e sem base, com o custo de tirar a dúvida |
| `highlights` | Quantos candidatos, o gasto e os 10 de maior gasto |
| `profiles` | Agrupamento (ver abaixo) |
| `terms` | Termos dos títulos com ROAS e intervalo |
| `coverage` | Os 9 tipos de análise, cada um `disponivel`, `parcial` ou `indisponivel`, com o motivo |

**Frente à conta (`roas_vs_account`).** `acima` ou `abaixo` só quando o intervalo de 95% da campanha **exclui** o ROAS da
conta **e** a diferença é de pelo menos 5% (`PRACTICAL_GAP`): amostra homogênea dá intervalo apertado e "significativo"
com diferença de 0,5%, que não muda decisão. Caso contrário, `indistinguivel`; sem dado, `indisponivel`.

**Decomposição do ROAS (`factors`).** `ROAS = conversão do clique × ticket de Ads ÷ CPC` é uma identidade. Em logaritmo,
a diferença da campanha para a conta é a **soma** de três efeitos exatos (conversão, ticket e custo por clique), e a
tela mostra cada um em %, que se **multiplicam**. Indisponível quando os pedidos são desconhecidos. Mostra onde olhar:
não é a causa.

**Perfis (`profiles`).** K-means (k-means++, semente fixa) sobre gasto, CPC, conversão encolhida e ROAS ajustado, em
logaritmo e padronizados. K entre 2 e 6, escolhido pela silhueta: vale o **menor K** cuja silhueta fica a até 0,02 da
melhor (dividir um grupo por ganho marginal só cria perfil que é ruído). Silhueta abaixo de 0,20: `structure = fraca` e a
nota diz para ler como faixas, não como tipos. Precisa de 60 anúncios com cliques, gasto e pedidos conhecidos
(`poucos_dados` senão). Nome: `Perfil N: Grandes|Pequenos, com retorno acima|abaixo da conta`, com N = posição por gasto
(1 = o que mais gasta, o número mantém o nome único); grande é gasto mediano do grupo igual ou acima do gasto mediano dos
anúncios, e retorno é o ROAS do grupo contra o da conta. O mapa (`points`) é uma amostra de até 1.200 anúncios
(`sampled`); a tabela de grupos conta todos.

**Termos (`terms`).** Palavras e pares de palavras dos títulos (sem acento, ≥ 3 letras, sem número solto nem palavra de
ligação), contados uma vez por anúncio. Entram termos em pelo menos 15 anúncios e R$ 50,00 de gasto; os 24 de maior
gasto, com ROAS e intervalo de 95% contra o da conta.

## O que a análise não afirma

* Receita e pedidos são os **atribuídos** pelo Mercado Ads (bruta, janela não declarada): não é lucro, não desconta custo,
  tarifa, frete nem imposto, e não prova que a venda só aconteceu por causa do anúncio.
* "Abaixo do esperado" é **diferente dos outros da campanha**, não "ruim": o modelo supõe cliques independentes com a
  mesma conversão dentro da campanha, e anúncios de preço ou categoria diferentes não convertem igual. As ações
  (`action`) são hipóteses a testar, não efeito medido; nada é alterado no Mercado Livre.
* Os totais deste relatório podem ser **menores** que os do relatório de campanha do mesmo período (`reconciliation`).
  A análise vale para o que o relatório por anúncio traz; comparar com o painel do Mercado Ads exige olhar essa diferença.
* Retorno alto com poucos pedidos pode ser ticket alto ou venda de outro produto da loja (ver `ml_ads_sales.md`).
* Perfis e termos descrevem associação, não causa. Termo ligado a retorno alto pode refletir a categoria.
* Não há previsão: os fatos vêm como blocos de período (sem série por dia), então não há base temporal para
  backtest (`coverage.preditiva`). Sentimento não é calculável: os relatórios trazem só a contagem de opiniões,
  não o texto.

## Determinismo e testes

Mesma entrada, mesma saída: a semente é fixa (`seed` na resposta), nada de numpy, `Decimal` ou `NaN` vaza no JSON e o
painel é igual a cada chamada. Testes: `tests/test_ads_intelligence.py` (estatística com dados sintéticos de resposta
conhecida), `tests/test_ads_intelligence_api.py` (rotas, paginação, isolamento, as contagens dos recortes iguais às do
painel) e, no frontend, `src/features/adsintel/*.test.ts(x)`.

`src/features/adsintel/fixtures/panel.json` é a saída **real** da API para dados sintéticos: o teste de contrato do
frontend (zod) lê esse arquivo, e `tests/test_ads_intelligence_api.py::test_the_response_keeps_the_keys_the_screen_contract_reads`
falha se as chaves da API mudarem. Para regenerar depois de mudar a API de propósito:
`UPDATE_GOLDEN=1 python -m pytest tests/test_ads_intelligence_api.py -k keeps_the_keys`.
