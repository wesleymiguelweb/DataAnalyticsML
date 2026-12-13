# BI: estatística e saúde da conta — o que aprovechar das imagens de referência

Leitura de BI (não de curso) de quatro imagens: **(1)** NumPy/Pandas, **(2)** estatística e probabilidade
para ML, **(3)** grade de estatística (descritiva → inferência), **(4)** métricas de marketplace separando
*painel de vendas* de *saúde da conta*. Este documento diz, por conceito, o que entra, o que se adapta e o
que se rejeita — sempre contra o que o código já faz e o que as planilhas sustentam.

## Tese

As imagens são material de estudo, não backlog. O valor aproveitável está em três ideias:

1. **O motor já existe, com regras próprias.** O sistema já usa NumPy/SciPy para estimadores e Polars para
   tabular (`pyproject.toml`). Trocar por Pandas não agregaria nada e quebraria três regras do projeto:
   dinheiro em `Decimal` (nunca `float`), ausente nunca vira zero (`fillna(0)` é exatamente o proibido) e
   nenhum join por título ou entre grãos diferentes (`merge` ingênuo gera fan-out).
2. **Estimador sem uso é código morto.** `backend/app/analytics/statistics.py` concentra Wilson, teste de
   duas proporções, Holm, z-score modificado (MAD), Mann-Kendall, Spearman e previsão walk-forward. Medido
   hoje: **só `forecast_series` e `wilson_interval` têm consumidor**; os demais não são chamados por
   nenhum módulo de analytics/API. A oportunidade da imagem 2 não é escrever estatística nova — é ligar a
   que já existe onde ela responde a uma pergunta real, com tamanho mínimo de amostra.
3. **Incerteza é cidadania de primeira classe em BI.** O defeito típico de painel não é a média errada, é
   o ponto seco sem `n`: uma conversão de 2,41% sobre 74 mil visitas e outra sobre 12 cliques aparecem com
   o mesmo peso visual. Toda taxa com denominador ganha denominador visível e, onde faz sentido,
   intervalo de confiança.

## Imagem 1 — NumPy e Pandas: o que entra e o que não entra

| Conceito da imagem | Veredicto | Por quê |
|---|---|---|
| NumPy `array/mean/std/where/reshape` | já em uso | `statistics.py` opera sobre arrays para estimadores; é o lugar certo: estimativa não é lançamento financeiro, e a fronteira converte para `Decimal` antes de responder |
| Álgebra linear (`dot`, `inv`) | não entra | não há modelo multivariado no produto; regressão causal preço→demanda seria confundida (preço, promoção, foto e sazonalidade mudam juntos) |
| `random.normal` / simulação | não entra como previsão | simular normal em torno da média inventa variância que a fonte não mediu; previsão aqui é walk-forward contra o método ingênuo (`forecast_series`), e sem histórico responde `insufficient_history` |
| Pandas `read_csv` | não entra | entrada é planilha não confiável: parser versionado com preview, quarentena e contrato por dataset — já existe para cada relatório do Mercado Livre |
| `fillna(0)` | **proibido** | ausente é `unavailable`, nunca zero. Zero disfarçado é o erro que este sistema foi desenhado para não cometer |
| `merge` | só com chave e grão declarados | join fato-fato sem pré-agregação infla receita; relação por título é proibida. O caminho atual é agregação no servidor por `workspace/perfil/moeda/período/grão` |
| `groupby` | já existe, no servidor | agregações por SQL/Polars com razão = soma÷soma; a tela nunca agrupa 10 mil linhas no browser |
| `rolling/head/loc` | já existe por outro nome | média móvel está nos modelos de forecast; `head/loc` viraram paginação de servidor com teto |

## Imagem 2 — Estatística e probabilidade: mapa conceito a conceito

| Conceito | Estado no sistema | Decisão de BI |
|---|---|---|
| Média × mediana | razões usam soma÷soma (correto para taxa); mediana de pedidos **não existe** porque o grão disponível é mensal/período | **P1**: mediana e p95 de ticket/CPC onde houver grão de pedido ou de anúncio; no grão mensal, mediana de 4 pontos é teatro — `unavailable` |
| Desvio padrão / z-score / boxplot IQR | `modified_z_scores` (MAD, robusto) pronto e **sem consumidor** | **P1**: sinalizar dia/semana outlier no cockpit/forecast quando `n` mínimo for atingido; nunca remover outlier da soma financeira |
| Correlação | `spearman_correlation` (postos) pronto e sem consumidor | **P1 exploratória** com guardas: `n` mínimo, gráfico de dispersão ao lado, frase "não é causalidade", candidato a Exploratória — nunca como KPI |
| Probabilidade condicional | o funil visitas→clique→venda já é condicional determinística por período | manter como contabilidade; modelo probabilístico só com grão diário e validação temporal |
| Distribuição normal / Poisson / TCL | nenhum pressuposto adotado — e bem | receita é assimétrica, contagens têm tendência e sazonalidade (não são i.i.d.); usar Wilson/bootstrap em vez de normal por padrão |
| Intervalo de confiança | **P0 entregue**: Wilson 95% na conversão da Evolução da conta (mês completo); CVR de Ads já tinha Wilson em duas telas, com implementação duplicada | estender a toda taxa com denominador (CTR, CVR, cancelamento) e unificar as três implementações de Wilson numa só |
| Teste A/B | `two_proportion_test` + `holm_adjust` prontos, sem consumidor | **não chamar de A/B**: o vendedor não randomiza anúncio no Mercado Livre. O desenho honesto é pré/pós com janela de atribuição declarada, cálculo de poder amostral antes, correção de Holm quando compara muitos anúncios — e rótulo "observacional" |
| Entropia cruzada | — | rejeitar: é perda de classificador; não há classificador no produto |
| Regressão | `forecast_series` escolhe modelo por walk-forward e compara ao ingênuo | manter; qualquer regressão nova passa pela mesma régua (origem móvel, nunca ajuste no treino, nunca embaralhar série temporal) |

## Imagem 3 — A grade, traduzida para maturidade de BI

- **Descritiva** (módulos 01–02): done — somas, razões de somas, Pareto, participação dentro da mesma fonte.
- **Probabilidade** (03–05): vira gramática das taxas (condicional no funil), não modelo.
- **Regressão** (06): só como previsão validada; nada de "elasticidade" a partir de planilha.
- **Inferência** (07–12): é a camada que falta — intervalo de confiança, teste com correção para múltiplas
  comparações, reamostragem. É também a última a entrar, porque inferência sobre base parcial sem
  cobertura declarada produz precisão falsa. Por isso a ordem é: cobertura → ponto com `n` → intervalo →
  teste → previsão.

## Imagem 4 — Painel de vendas × saúde da conta (a ideia mais valiosa)

A separação é o desenho certo de BI: **painel de vendas é lagging** (medi o que passou), **saúde é
leading** (o que sustenta a venda seguinte). Hoje o sistema mistura os dois: TACOS, concentração e
vazamentos convivem com faturamento sem dizer qual é qual. O alvo:

| Pilar da imagem | Fonte que existe | O que falta (dito, não escondido) |
|---|---|---|
| **Painel de vendas**: visitas → pedidos → faturamento bruto | desempenho dos produtos + evolução do negócio (`account_trend`, Inteligência comercial) | — |
| **Catálogo**: anúncios completos, Buy Box | nenhum relatório exportável traz completude nem Buy Box | `unavailable` por falta de fonte; o desempenho **por anúncio** cobriria presença e qualidade |
| **Preço**: margem de contribuição, TACOS | TACOS bruto e sobra depois dos Ads (Inteligência comercial) | margem de contribuição exige CMV + tarifa + frete + imposto: planilha de Vendas + custo por SKU |
| **Estoque**: ruptura dos campeões, dias de cobertura | `calculate_inventory_coverage_days` existe; nenhum snapshot é importado hoje | snapshot de estoque vendável + janela de vendas declarada |
| **Reputação**: nota, reclamações, tempo de resposta | `/analytics/account-health` calcula cancelamento/devolução **a partir dos pedidos** | mediação, atraso, reclamação e nota não estão em planilha exportável: ficam `unavailable` |

Duas cautelas sobre a imagem 4:

- **Saúde não é um score único inventado.** O `account_health` atual combina cancelamento e devolução com
  pesos fixos (1,5 e 2,0) — útil como triagem interna, mas exibir um número 0–100 como "saúde da conta"
  sem validar esses pesos contra consequência real (queda de visibilidade, penalidade) seria precisão
  falsa. O desenho de BI correto é **quatro pilares com estado próprio** (`ok`/`partial`/`unavailable`),
  cada um com fonte, cobertura e `data_as_of` — não uma média que esconde pilar faltante.
- **Pizza/roda não comunica pilar faltante.** Quatro fatias com uma em branco parecem 75% de saúde. O
  equivalente honesto é uma linha por pilar com selo de cobertura, como o restante do sistema já faz.

## O que foi entregue (P0) e o roadmap

**P0 — entregue:** intervalo de confiança de Wilson (95%) ao lado da conversão em Evolução da conta, só em
mês completo (mês parcial continua sem conversão nem intervalo); origem do mês visível na tabela
(`mes`/`dia`/`negócio`); correção de um defeito latente — o backend emitia `source="negocio"` e o contrato
do frontend só aceitava `mes|dia`, então a tela falharia exatamente no mês coberto só pela evolução do
negócio.

**P1 — ligar o que já existe:** unificar as três implementações de Wilson; z-score modificado como sinal
de outlier na série diária do cockpit; correção de Holm ao ranquear muitos anúncios/campanhas (hoje o
"melhor" por ponto pode ser só ruído de `n` pequeno); tela **Saúde da conta** com os quatro pilares acima,
reusando os endpoints atuais; mediana/p95 onde o grão for pedido/anúncio.

**P2 — inferência com desenho:** calculadora de poder amostral para leitura pré/pós (sem rótulo de A/B);
Spearman exploratória com `n` mínimo e dispersão; bootstrap determinístico (semente registrada) para o
IC de razões como ticket e TACOS; previsão com sazonalidade quando houver 12 meses fechados ou série
diária — até lá, `insufficient_history` é a resposta certa.

## Regras que não mudam com nenhuma imagem

1. Dinheiro é `Decimal` de ponta a ponta; `float` só dentro do estimador estatístico, que devolve
   estimativa — nunca um lançamento.
2. Ausente é `null`/`unavailable` com motivo e próximo passo; nunca zero, nunca imputado.
3. Toda taxa publicada carrega numerador, denominador e cobertura; razão é soma÷soma, nunca média de razões.
4. Correlação e decomposição descrevem associação e contas — a tela diz "não é causa" onde isso importa.
5. Série temporal valida andando para frente (walk-forward); embaralhar para validar é proibido.
6. Nenhum número novo sem fonte declarada: o que a planilha não traz vira `unavailable`, com o que
   importar para destravá-lo.
