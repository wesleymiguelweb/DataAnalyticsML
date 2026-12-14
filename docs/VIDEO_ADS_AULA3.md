# Vídeo Aula 3 de Ads (Bruno Maciel) — o que entra, o que já existe e o que não entra

Avaliação do vídeo **“Mercado Livre Ads Publicidade — aprenda hoje a criar campanhas de
alta performance — Aula 3”**, do canal Bruno Maciel – Vendas Online (publicado em
08/09/2026, 48min24s, legenda automática em português transcrita e lida por inteiro
nesta avaliação). A aula é a terceira de uma série: o conceito de leilão e as métricas
são das Aulas 1–2 e **não** foram avaliados aqui.

Este documento só registra o que foi possível sustentar na transcrição e confrontar com
o código e com as planilhas que o sistema lê. Resultado de conta de cliente mostrado no
vídeo é material de divulgação do autor (ele vende consultoria e diz isso na própria
aula), não benchmark: nenhum número de conta dele vira meta, teto ou premissa neste
sistema.

## Tese

A parte aproveitável da aula não é nenhuma faixa de ROAS — é a **disciplina pré-gasto**:

1. declarar o objetivo da campanha antes de escolher ROAS e orçamento;
2. separar anúncios por objetivo, margem, ticket, logística e desempenho, em vez de
   aceitar o agrupamento automático que o Mercado Livre propõe;
3. só empurrar com Ads quem já converte bem; quem converte abaixo da média resolve o
   anúncio antes (foto, preço, ficha, promoção, palavra-chave);
4. conferir estoque antes de escalar e registrar o que mudou no anúncio, para saber se
   a mudança ajudou.

O sistema já cobre parte disso como **diagnóstico e planejamento a partir de planilhas**
(controle de CPC, funil de conversão, diagnóstico de campanhas, plano de verba, ACOS de
equilíbrio calculado da própria margem). O que falta são três leituras determinísticas
sobre os fatos que já existem (segmentação interna da campanha, objetivo declarado,
conversão comparada dentro de recorte homogêneo) e um registro declarado de alterações.
Nada disso exige escrever no Mercado Livre — e nada do que exige escrever lá entra.

## Conceito a conceito

| Conceito da aula | O que o vídeo afirma | Estado no sistema (conferido no código) | Decisão |
|---|---|---|---|
| Objetivo antes do ROAS | Lançamento/aposta, escala e ranqueamento, rentabilidade e proteção, recuperação e teste são objetivos diferentes, e cada anúncio está num estágio | `backend/app/analytics/cpc_control.py` já separa tipo de campanha (`rentabilidade`, `crescimento`, `visibilidade`), com origem `informado` ou `sugerido`; o sugerido nasce do ROAS objetivo contra o mínimo da conta | **Adaptar**: estender o campo declarado com a taxonomia da aula (lançamento, escala, recuperação), sempre rotulado `informado` pelo usuário. Nunca inferir o estágio em silêncio a partir do ROAS |
| Proteção por duplicar o anúncio | Ligar Ads duplicaria o anúncio na página; vários anúncios bons ocupariam mais espaços e “blindariam” contra concorrente | Nenhuma fonte nas planilhas mostra posição, página ou espaços ocupados | **Não entra**: afirmação sobre o leilão ao vivo, `unavailable` por desenho. Não modelar “espaços ocupados” |
| Conversão do anúncio × média da conta | Acima da média com pouca visita → falta visita (Ads); abaixo da média → revisar criativo/preço/ficha antes de Ads, senão o clique sai mais caro. Ressalva do próprio autor: categoria muda a média esperada (ex.: moda feminina converte menos) | `backend/app/analytics/listing_performance.py` já tem o recorte `converte_acima_media` e os segmentos `trafego_sem_venda` (visita sem venda), `pouco_trafego` e `sem_visita`, com conversão = soma de vendas ÷ soma de visitas | **Estender**: comparar dentro de recorte homogêneo (categoria/faixa de ticket, quando a fonte trouxer) em vez de só na média global da conta; manter a leitura diagnóstica, nunca causal |
| Dependência de Ads | Mostrar que parte das vendas é orgânica e parte vem de Ads; sem Ads a conta cairia; a ferramenta dele exibe isso sem o vendedor precisar calculá-la | `backend/app/analytics/conversion_funnel.py` já calcula `ads_dependency_percent` por anúncio (receita de Ads ÷ receita reconhecida do mesmo anúncio), com o aviso de que janelas de atribuição diferentes fazem divergir | **Já existe** como receita. Dependência por **contagem de pedidos** só entra quando as janelas forem compatíveis; senão, `unavailable` |
| Estoque antes de escalar | Pouco estoque → não fazer Ads; repor, aumentar rentabilidade ou desligar, em vez de acelerar para a ruptura | `backend/app/analytics/metric_math.py` calcula cobertura de estoque em dias exigindo snapshot e janela de vendas declarada; sem snapshot, o Cockpit responde `unavailable` | **Estender a recomendação**: candidato a escalar só com cobertura conhecida e acima da janela; cobertura desconhecida aparece como motivo explícito, nunca como estoque zero |
| Histórico de alterações do anúncio | Registrar data e o que mudou (foto, preço, ficha, mover de campanha) e conferir visitas/vendas nos dias seguintes; anotar na mão não escala para centenas de anúncios | O sistema tem `analysis_run`, lotes de importação com lineage e trilha de auditoria append-only, mas **não** tem feed de alterações de anúncio — planilha nenhuma traz a foto anterior ou a data em que o preço mudou | **Adaptar como entrada declarada**: registro manual append-only feito pelo vendedor (com data), e leitura antes/depois rotulada observacional. Sem o registro, a resposta é `unavailable`, não reconstrução por aproximação |
| Aceitar a sugestão automática do Mercado Livre | Não ativar os 25 anúncios sugeridos com ROAS e orçamento definidos pela plataforma: ela não conhece margem, estoque nem contexto; e bagunça a estrutura criada | O sistema não cria, move nem pausa campanha no Mercado Livre (regra do projeto); recomendação é cenário de planejamento | **Já alinhado e reforçado**: sugestão externa continua virando premissa declarada do usuário, nunca configuração aplicada |
| Segmentar por margem, ticket, categoria, logística, catálogo, curva ABC, queima e sazonalidade | Anúncios de margens e tickets parecidos andam juntos (ele recusa misturar ticket baixo com ticket alto na mesma campanha); logística (Full × outras) e catálogo × não catálogo também separam; exceções existem | O plano de verba agrupa por marca; o diagnóstico lê campanha a campanha. Não há leitura da **homogeneidade interna** de uma campanha já montada | **P1 novo (leitura)**: diagnóstico de dispersão dentro da campanha (ticket, margem quando conhecida, logística, catálogo). Sinaliza mistura; não move anúncio nenhum |
| Quantidade por campanha | Ideal entre 5 e 25 anúncios; campanha isolada, com 2 ou com 30 acontecem por exceção | Nenhuma regra hoje | **Informação, não regra**: exibir a contagem por campanha no diagnóstico. Não virar validação nem meta |
| Nome da campanha pela intenção | Nomear pelo objetivo e pelo contexto (ex.: performance/rentabilidade/curva A) para bater o olho e entender | O nome vem da fonte, como está | **Não entra como sistema**: é convenção operacional do painel do Mercado Livre, que este sistema não escreve |
| Lançamento: vender orgânico antes | Preferir 1–3 vendas orgânicas antes de pôr Ads; testar 2–3 criativos e concentrar no que performa; exceção quando há capital e pressa declarados | O funil já distingue pouco tráfego, tráfego sem venda e vendas; scripts de estatística sem consumidor atual (`two_proportion_test`, `holm_adjust` em `backend/app/analytics/statistics.py`) foram cobertos por `tests/test_statistics.py` | **Leitura já possível**; comparar criativos é pré/pós observacional com amostra declarada, nunca “teste A/B” — o vendedor não randomiza nada no Mercado Livre |
| ROAS por objetivo (faixas do autor) | Lançamento 2–5; escala 5–10; rentabilidade a partir de 10, em geral 10–25; recuperação caso a caso. Ele mesmo repete “depende do contexto” e que ROAS objetivo ≠ ROAS entregue | O sistema calcula o **ACOS de equilíbrio da própria conta** (`backend/app/analytics/ads_suggestion.py`, `ad_profitability.py`, `product_calculator.py`) e o controle de CPC limita o passo de ajuste do ROAS objetivo | **Rejeitar as faixas como regra**: são heurística de um operador para as contas dele. Entram só como premissa declarada do usuário, comparada ao equilíbrio calculado — nunca como teto universal. A distinção objetivo × entregue merece exposição lado a lado onde o objetivo estiver na fonte |
| Orçamento mínimo e ajuste automático desligado no começo | Começar no mínimo possível, sem ajuste automático; ligar o automático só depois de rodando (ele cita ~30 dias) bem estruturado | Envelope, plano e alocação são internos e separados do gasto efetivo; nada aqui altera o orçamento configurado no Mercado Livre | **Guia operacional, não automação**: caber como texto de orientação no plano de verba. Os “30 dias” são prática do autor, não regra verificada da plataforma |
| Truque “orçamento enorme + ROAS alto” | Não funciona mais (segundo o autor, parou há cerca de dois anos): o algoritmo obedeceria primeiro o ROAS, e orçamento alto não compra entrega | Nada no sistema sugere essa prática | **Rejeitar** (o vídeo também rejeita). Não documentar como tática |
| Distribuição 60/25/15 | 60% da verba para os que mais performam (curva A), 25% para escala, 15% para apostas/lançamentos, qualquer que seja o total mensal | O orçamento interno tem envelope, plano por marca e alocação com resíduo não alocado visível; não há preset 60/25/15 | **P2 como cenário**: preset opcional e editável no planejamento, rotulado cenário/estimado. Alocação não é gasto; o resíduo continua visível |
| Estoque inflado no anúncio | O autor menciona que o Mercado Livre não sabe se o estoque declarado é real | — | **Rejeitar explicitamente**: estoque falso contamina qualquer cobertura calculada e induz o algoritmo com dado errado. Fora do sistema e fora da orientação ao usuário |
| Resultados de contas de clientes | Contas em crescimento, dependência de Ads alta, ROAS entregue muito acima do objetivo | Seleção de casos de quem vende o serviço; sem acesso à base | **Não importar números**: nenhum faturamento, investimento, margem ou ROAS do vídeo vira `benchmark`, meta ou premissa. Sem fonte elegível própria, benchmark continua `benchmark_unavailable` |

## O que é limitação de fonte, não lacuna de código

Estas afirmações da aula dependem de dados que as exportações do Mercado Livre não
trazem, então a resposta honesta do sistema é `unavailable` com o motivo — nunca
estimativa silenciosa:

- posição na página, leilão em tempo real, CPC do concorrente e “espaços ocupados” pela
  duplicação do anúncio;
- score/qualidade do anúncio e histórico de alterações de foto, título, ficha e preço;
- estoque real por anúncio no momento da decisão (só existe snapshot importado);
- se o ajuste automático de orçamento estava ligado na plataforma (configuração, não fato).

## Fatias propostas (nesta ordem)

1. **P1 — Homogeneidade interna da campanha** (leitura): dispersão de ticket, margem
   conhecida, logística e catálogo dentro de cada campanha, com o motivo da mistura.
   Só diagnóstico; nenhuma escrita externa.
2. **P1 — Objetivo declarado por campanha**: taxonomia da aula como campo informado
   (lançamento, escala, rentabilidade/proteção, recuperação, teste), coexistindo com o
   tipo sugerido pelo ROAS no controle de CPC, cada um com sua origem rotulada.
3. **P1 — Conversão comparada no recorte certo**: média da categoria/faixa de ticket
   quando a fonte trouxer o campo; quando não trouxer, a média global rotulada como
   global, com o aviso de que categorias diferentes convertem diferente.
4. **P1 — Gate de estoque na recomendação de escala**: escalar só com cobertura
   conhecida; cobertura ausente vira motivo explícito na decisão, não ausência silenciosa.
5. **P2 — Cenário 60/25/15 no plano de verba**: preset editável, rotulado cenário,
   com resíduo não alocado visível e gasto efetivo separado da alocação.
6. **P2 — Registro declarado de alterações de anúncio**: entrada manual append-only
   (data, tipo de alteração, autor) e leitura antes/depois observacional, com janela e
   `n` declarados. Exige catálogo de entrada manual antes de qualquer tela.

## O que ficou de fora de propósito

- As faixas de ROAS do autor como padrão do sistema (ver tabela: viram, no máximo,
  premissa declarada comparada ao equilíbrio próprio).
- Qualquer escrita no Mercado Livre: criar, mover, pausar campanha ou mexer em orçamento
  continua fora do MVP, como já está nas regras do projeto.
- Os números das contas de exemplo do vídeo, inclusive margem e TACOS citados de passagem.
