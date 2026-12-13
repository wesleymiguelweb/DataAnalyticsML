# Cases do Analista de Marketplace — resolvidos dentro do Mercado Livre, com as planilhas anexadas

Escopo: **somente Mercado Livre**, usando exclusivamente os relatórios que o vendedor exporta e o sistema
importa sem vínculo (CSV/XLSX, sem OAuth): relatório de campanhas, relatório de espaços (placements),
Product Ads por anúncio, vendas por publicidade, desempenho dos produtos (mês) e evolução do negócio.
O arquivo duplicado da evolução do negócio é idempotente (mesma versão, sem dupla contagem).

Valores monetários do vendedor **não** estão neste documento de propósito. Onde o enunciado de um case
traz números próprios (ex.: o exercício de preço do Case 2), eles aparecem rotulados como premissas do
enunciado. Todo achado sobre a base real é descrito pelo método e pela tela — o valor é o que a tela
mostra na importação.

## Mapa: pergunta do case → tela → fonte → limite

| Pergunta | Tela do sistema | Fonte na planilha | O que fica `unavailable` |
|---|---|---|---|
| Faturamento/vendas/conversão por mês | Evolução da conta, Inteligência comercial | desempenho dos produtos + evolução do negócio | série semanal: nas anexadas o grão é mês/período |
| Decomposição da variação (visitas × conversão × cesta × preço) | Evolução da conta (LMDI, efeitos somam a variação) | desempenho dos produtos | mês parcial não entra em razão nem decomposição |
| Onde está o dinheiro (faixa de preço, comprador novo/recorrente) | Inteligência comercial | evolução do negócio (blocos) | blocos não somam entre si (cada um arredonda por conta própria) |
| Produto mais vendido × maior receita | Inteligência comercial (dois rankings) | vendas por publicidade | margem por produto: exige vínculo anúncio→SKU→custo |
| Vazamento de mídia | Inteligência comercial (vazamentos), Diagnóstico, Funil de Ads | campanhas + anúncios | atribuição é revisada pelo ML após a exportação |
| Margem/lucro real | DRE por pedido e SKU **se** a planilha de Vendas for importada | não está entre as anexadas | CMV, tarifa, frete, imposto: listados como componentes ausentes |
| Estoque/ruptura, Buy Box, preço de concorrente, avaliações | nenhuma tela promete | não exportável nestas planilhas | `unavailable` por falta de fonte, com o que importar quando existir |
| Fidelidade dos números vs. painel do ML | Conferência de fontes | as três exportações de Ads + os dois relatórios da conta | painel é ao vivo; comparação exige mesma exportação e mesma janela |

---

# CASE 1 (perna Mercado Livre) — Performance e crescimento

> O case original é multi-canal. Dentro do escopo ML, o sistema resolve a perna do Mercado Livre;
> Amazon/Shopee não são fontes importáveis aqui e entrariam como colunas manuais fora do sistema,
> com o mesmo método. Nenhuma conclusão multi-canal é tirada de planilha de um canal só.

## 1. Diagnóstico — o que as anexadas mostram e como se lê

1. **Série mensal com cobertura explícita.** Só meses completos entram em soma, variação e razão;
   setembro vem só da evolução do negócio (declarado na tela) e dezembro está parcial na exportação —
   comparar dezembro cheio contra mês fechado é o erro que a tela impede por desenho.
2. **Crescimento puxado por preço/mix, não por volume.** A decomposição LMDI da Evolução da conta separa
   a variação do faturamento em visitas, conversão, unidades por venda e preço/unidade: nos meses
   fechados da base, o efeito positivo é preço/mix, enquanto volume e conversão recuam. Leitura de BI:
   faturamento maior com menos vendas é fragilidade, não tração — depende de mix continuar favorável.
3. **Conversão com denominador e intervalo.** A conversão mensal carrega o IC de Wilson de 95% sobre as
   visitas únicas. Entre os dois meses fechados, os intervalos se sobrepõem na borda: a queda pontual
   **não** deve ser vendida como fato estatístico isolado — deve-se olhar o vazamento estimado e a
   decomposição juntos (ver Case 2).
4. **Onde está o dinheiro (evolução do negócio).** A faixa de maior preço concentra a maior parte do
   faturamento com a minoria dos compradores; as faixas baixas concentram compradores e pouca receita.
   Compradores novos são a quase totalidade — recorrência é o vazamento estrutural: a operação vive de
   aquisição, e qualquer perda de tráfego dói inteira.
5. **Ads: atribuição ≠ incrementalidade.** A receita atribuída equivale a cerca de um terço das vendas
   brutas nos meses fechados, com TACOS bruto estável. Isso diz peso da atribuição, não venda a mais por
   causa dos Ads. Tratar como "a mídia gera 35% das vendas" seria o erro clássico.
6. **Vazamentos medidos (não opinião):** parcela expressiva do gasto em anúncios sem nenhuma venda
   atribuída no período e campanhas abaixo do ROAS objetivo configurado nelas — excesso calculado contra
   o próprio objetivo. É aqui que nasce verba antes de pedir verba nova.

## 2. Priorização (30 dias, perna ML)

| # | Ação | Por quê (evidência na base) | KPI de acompanhamento |
|---|---|---|---|
| 1 | **Estancar o gasto sem retorno**: pausar/reduzir anúncios sem venda atribuída e campanhas abaixo do ROAS objetivo; realocar para o que sustenta margem | é o vazamento medido, maior e mais rápido que qualquer ganho de conversão | gasto sem venda atribuída (R$ e % do investimento), excesso vs. objetivo |
| 2 | **Proteger o topo de receita de Ads**: conteúdo, estoque e preço dos produtos do Pareto (poucos produtos fazem a maior parte da receita atribuída) | concentração alta: mexer no topo move o resultado; na cauda, quase nada | Pareto de receita de Ads, conversão com IC do top |
| 3 | **Atacar recompra e faixa intermediária**: quem compra uma vez não volta; a faixa do meio converte menos que a baixa | 96%+ de compradores novos é dependência de aquisição paga | compradores recorrentes, conversão por faixa de preço |

## 3. Investimento adicional — regra antes do valor

Com vazamento medido na casa de um terço do gasto, o primeiro "investimento" é **realocar o que já
existe**: nenhum real novo entra em anúncio sem venda atribuída nem em campanha abaixo do objetivo sem
hipótese registrada (o que muda: criativo, lance, público — e quando se lê o resultado). Verba nova, se
houver, vai para: (a) os produtos do Pareto com conversão saudável e margem de mídia positiva; (b) teste
pré/pós com janela declarada para provar incrementalidade; (c) cupom/promocional pontual — nunca corte
permanente de preço sem a conta do Case 2. Leitura por **contribuição depois dos Ads**, nunca por ROAS
médio sozinho.

## 4. Gestão de SKUs com as anexadas

| Grupo | Como identificar com estas planilhas | Limite |
|---|---|---|
| Merece investimento | topo do Pareto de receita de Ads + vendas, conversão com IC saudável | margem por SKU: `unavailable` sem planilha de Vendas + custo |

| Problema de conversão | visitas/vendas por anúncio vendido; faixa de preço que converte menos | sem desempenho **por anúncio**, o diagnóstico é por produto vendido, não pela página |
| Vende bem, rentabilidade duvidosa | volume alto com ticket baixo vs. margem de mídia do mês | contribuição real por SKU exige CMV/tarifa/frete |
| Risco de ruptura / estoque excessivo | **não identificável** nestas planilhas | exige snapshot de estoque vendável + janela de vendas declarada |
| Curva ABC | Pareto sobre receita de Ads e sobre faturamento por faixa | ABC de receita total por SKU exige a planilha de Vendas |

## 5. Acompanhamento semanal

Roteiro fixo: **Resumo** (o que mudou) → **Evolução da conta** (decomposição + IC) → **Inteligência
comercial** (sobra depois dos Ads, concentração, vazamentos) → **Funil de Ads/Diagnóstico** (objetivo ×
realizado) → **Conferência de fontes** (a fonte que sustenta cada número). Toda taxa com numerador,
denominador e cobertura na pauta.

---

# CASE 2 (perna Mercado Livre) — Queda e recuperação

> O enunciado fala em −28% em 7 dias. As anexadas têm grão **mensal/período** (não semanal): a queda
> semanal hipotética **não é verificável** nestas bases, e o sistema não inventa série diária. O
> método abaixo é o que se aplica quando o relatório por dia for exportado; com as anexadas, ele se
> aplica à comparação entre meses fechados — fora o mês parcial, que a tela marca e exclui de razões.

## 1. Investigação

**Passo 0 — validar o número.** Confirmar janela comparável (mesmo regime de dias), feriado/promocional,
e se a queda é de faturamento, pedidos ou ticket. Mês parcial exportado no último dia produz queda falsa
de ~98%: o sistema marca o parcial e manda reexportar com data final de hoje.

**Passo 1 — decompor.** Evolução da conta (LMDI): visitas × conversão × unidades/venda × preço/unidade.
Nos meses fechados da base anexada, a leitura é: faturamento sobe por preço/mix enquanto visitas,
vendas e conversão recuam — queda de volume mascarada por preço. Sinais de alerta antes do faturamento cair.

**Passo 2 — localizar e classificar cada hipótese:**

| Hipótese | Como testar com as anexadas | Veredito possível |
|---|---|---|
| Conversão | queda em p.p. com IC de Wilson; vazamento estimado (vendas perdidas × ticket do mês) | estimativa rotulada, não fato |
| Mídia | investimento estável + receita de Ads caindo ⇒ eficiência, não verba; campanhas abaixo do objetivo; gasto sem venda | **observado** nas telas |
| Preço/concorrência | preço próprio por faixa/anúncio; concorrente **não está** na planilha | causa do concorrente: `unavailable` (evidência externa) |
| Buy Box/posição | não exportável | `unavailable` |
| Estoque | nenhum snapshot nas anexadas | `unavailable` — importar snapshot destrava |
| Conteúdo do anúncio | desempenho por anúncio (relatório próprio, não anexado); CTR por anúncio de Ads | parcial via Ads |
| Reputação/avaliações | cancelados/devolvidos declarados pela evolução do negócio | reviews/nota: `unavailable` |
| Rentabilidade | sobra depois dos Ads por mês fechado | lucro real: `unavailable` sem Vendas+custos |

**Determinar a causa real:** precedência temporal + concentração (o fator explica os SKUs que caíram e
poupa os que não caíram) + decomposição. O que não precede nem concentra, sai da lista.

## 2. Plano de ação

| Quando | Problema → Ação → Responsável → KPI → Esperado |
|---|---|---|
| 24h | Gasto sem venda / abaixo do objetivo → pausar, realocar, registrar hipótese → Mídia → gasto sem venda (R$) → estancar o vazamento medido |
| 24h | Conversão em queda → revisar preço, frete exibido, conteúdo e quebra de Buy Box (externo) dos afetados → Marketplace → conversão com IC → parar a hemorragia de tráfego qualificado |
| 7 dias | Concentração em faixa/comprador novo → ação de recompra e defesa da faixa que sustenta o faturamento → Comercial → recorrentes, conversão por faixa → reduzir dependência de aquisição |
| 7 dias | Sem estoque (se snapshot confirmar) → reposição dos campeões e trava de mídia → Suprimentos → dias sem estoque do Pareto → recuperar venda perdida |
| 30 dias | Recorrência → rotina diária/semanal com os alertas do §5 e metas por pilar → Analista → alertas em 24h → detectar em dias |

## 3. Preço × margem — premissas do enunciado (não são SKU da base)

Preço R$ 199,90; custo R$ 105,00; comissão 16%; frete subsidiado R$ 18,00; piso de margem 12%.

| | A R$ 199,90 | A R$ 179,90 (preço do concorrente) |
|---|---:|---:|
| Comissão | −R$ 31,98 | −R$ 28,78 |
| **Contribuição/unidade** | **R$ 44,92** | **R$ 28,12** |
| **Margem sobre o preço** | **22,5%** | **15,6%** |

- Preço mínimo para 12%: **R$ 170,83** — R$ 179,90 não viola o piso financeiro.
- Mas empatar a contribuição total exige **+59,8% de unidades** a R$ 179,90.
- **Decisão: não cortar o preço geral.** Paridade não garante Buy Box nem volume; primeiro estoque,
  conteúdo, reputação e eficiência de mídia. Preço só onde a evidência indicar que ele é a causa —
  via Calculadora de preço e Simulador de promoções, com margem pós-promoção ≥ piso.
- Alternativas sem guerra de preços: cupom co-financiado pela campanha, kit/bundle, frete condicionado
  a cesta, defesa de Buy Box pelos outros fatores, realocação de mídia para anúncios eficientes.

Na base anexada real, margem por produto é `unavailable` (sem planilha de Vendas por pedido e sem custo
por SKU): o exercício acima só é válido com as premissas declaradas dele próprio.

## 4. Campanha promocional em 10 dias — scorecard de entrada

Eliminatórios (qualquer "não" tira o SKU): estoque para a duração × uplift; contribuição pós-promoção
≥ piso; ROAS atual ≥ break-even (margem pré-Ads) do SKU. Depois, ranking por **contribuição incremental
estimada**, histórico de vendas/conversão com IC, competitividade de preço dentro de ~5% do concorrente
principal (evidência externa) e potencial limitado pelo estoque. Sem snapshot de estoque e sem margem
por SKU nas anexadas, a seleção real fica **parcial por desenho**: entram os do Pareto de receita de Ads
com margem de mídia do mês saudável, e o restante fica marcado como pendente de fonte — não como aprovado.

## 5. Prevenção — rotina

**Diário:** gasto sem venda atribuída; campanha abaixo do objetivo; conversão fora do IC; preço/Buy Box
dos campeões (externo); ruptura (quando houver snapshot). **Semanal:** decomposição da variação;
faturamento e sobra depois dos Ads; concentração por faixa/produto; recorrência; "o que mudou antes de
qualquer queda?". A Rotina semanal do sistema é esse checklist com a fonte de cada item e o que exportar
quando ela vence.

---

## Roteiro de apresentação (15 min por case)

1. (2 min) Cobertura primeiro: quais meses são comparáveis e quais estão parciais — a queda falsa se desmonta aqui.
2. (4 min) Decomposição: quanto é visita, conversão, cesta e preço — com IC onde há taxa.
3. (4 min) Vazamentos medidos e a decisão com trava de margem — o que não vou fazer.
4. (3 min) SKU/produto: Pareto dos dois rankings e o que é `unavailable` sem Vendas/custo/estoque.
5. (2 min) Rotina de prevenção e as fontes que faltam importar.
