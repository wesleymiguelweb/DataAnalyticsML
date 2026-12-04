# Crescimento no Mercado Livre

Aplicação de análise de dados para anúncios e campanhas do Mercado Livre.
Frontend em React + TypeScript + Tailwind CSS; servidor em Python (FastAPI) que faz **todo** o cálculo.
A interface só desenha os blocos que o servidor devolve, então não existe segunda cópia da lógica para divergir.

## Como usar

### Na web (recomendado: nada para instalar)

O app está publicado como artefato no claude.ai: https://claude.ai/artifact/G5TGevKsC8Rq3MMyBvbQyA

- O cálculo roda em Python **dentro do navegador** (Pyodide 0.27.7: pandas 2.2, scipy 1.14, scikit-learn 1.6), com o mesmo código e os mesmos testes da versão servidor.
- Na primeira abertura o navegador baixa cerca de 50 MB (motor Python e pacotes); depois fica em cache. A abertura leva de 15 a 40 segundos, conforme a conexão.
- Premissas, diário de ajustes, status das decisões e vínculos ERP × ML ficam no banco do artefato e valem em qualquer computador. Relatórios enviados ficam salvos como arquivos do artefato (só o dono e editores salvam relatórios).
- Os arquivos baixados (planilha da Central de Promoções, plano semanal, conferência, modelo de custos) passam pela confirmação de download do claude.ai.
- O artefato é privado até você compartilhar. Ele contém os relatórios de exemplo da sua conta: compartilhe só com quem pode ver esses números.

Para republicar depois de mudar o código: `cd frontend && npm run build:web` (gera `dist-web/` e `dist-assets/`; os arquivos de `dist-assets/` sobem como assets do artefato e `pyodide/arquivos.json` aponta para eles).

### No seu computador ou servidor (opcional)

Precisa de Python 3.10+. A interface já vem compilada em `backend/static`.

```bash
cd backend
./run.sh            # cria o ambiente, instala as dependências e abre em http://localhost:8000
```

Testes: `cd backend && python -m pytest tests -q`. Interface em desenvolvimento: `cd frontend && npm install && npm run dev`.

## Como o app está organizado

A navegação é **por decisão**: o menu tem uma central para cada decisão que o analista toma, e as telas de detalhe ficam aninhadas dentro da central a que servem.

| Menu | Telas | Para quê |
|---|---|---|
| **Visão geral** | Início (Dia · Semana · Mês) | Como está a conta, a fila de decisões e a porta de entrada de cada central |
| **Decidir por área** | Anúncios pagos · Preço e promoção · Estoque e catálogo · Resultado e meta | Uma decisão por central, sempre nas mesmas quatro etapas (abaixo) |
| Análises (recolhido) | Descritiva · Diagnóstica · Preditiva · Prescritiva · Exploratória · Coorte · Texto · Cruzamento | Apoio estatístico, para quando a central pede mais profundidade |
| **Configurar** | Premissas · Dados · Auditoria | O que você define, o que está carregado e a conferência dos números |

### Centrais de decisão

| Central | Decisão | Telas de detalhe |
|---|---|---|
| Anúncios pagos | Quanto investir em Ads e em qual campanha | Investimento · Campanhas · Ajuste semanal |
| Preço e promoção | Que preço e que desconto a margem aguenta | Precificação · Promoções |
| Estoque e catálogo | Onde repor, recuperar ou levar para o Mercado Livre | Oportunidades · Produtos |
| Resultado e meta | Quanto sobra depois de Ads e se a meta fecha | Resultado |

Dentro de cada central a sequência é fixa: **1 Situação** (o que aconteceu) → **2 Causa** (por que aconteceu) → **3 Projeção** (o que esperar, sempre com faixa) → **4 Ação** (o que decidir agora, com a fila de decisões da área e o botão Feito/Ignorar). No topo, quatro cartões resumem cada etapa em uma linha e levam a ela; no fim de cada etapa, "Aprofundar" abre a tela de detalhe já rolada até o bloco certo (`#investimento/inv-simulador`) e a tela de detalhe tem o caminho de volta às quatro etapas.

Regras que valem para todas as centrais:

- **O selo de cada etapa é calculado, não decorativo**: ● Em ordem, ▲ Pede atenção (na etapa 4, Pede decisão) ou ■ Falta informação, sempre com símbolo e texto. Exemplos: a Situação de Ads só fica em ordem se o limite inferior da faixa do ROAS passa do ROAS de equilíbrio (sem margem, fica em "Falta informação"); a Causa de Preço só pede atenção se uma faixa de preço com visitas suficientes converte menos de 70% da referência da conta **e** a diferença não é acaso (teste binomial unilateral, p < 1%); a Projeção de Resultado pede atenção quando o modelo não supera "repetir o último mês".
- **Os números são os das telas de origem** (mesmo valor, mesma origem ● medido ◆ calculado ▲ estimado ■ premissa); a central não recalcula nada, só reúne. As telas de detalhe compartilham o cache, então abrir a central e depois o detalhe não repete o cálculo.
- **Sem margem informada** a central mostra "falta margem" no lugar de lucro, desconto ou ponto de equilíbrio; zero nunca substitui "não calculado".
- Faixa de preço não prova causa (anúncio caro costuma ser outro produto): a Causa de Preço diz isso e usa a faixa para priorizar onde investigar, não para mandar baixar preço.

- **Painel de instrumentos** (topo de todas as telas): vendas do mês, venda por dia, conversão, ROAS de 4 semanas, TACOS, decisões abertas, margem e idade dos dados, cada um com luz de status (círculo = dentro do esperado, losango = atenção, quadrado = pede ação) e tendência. Completo no Início; nas outras telas vira uma fileira de leituras e, ao rolar, uma barra fina fixa no topo. Clicar num instrumento abre a tela que explica o número. Quando o relatório de campanhas diverge do painel do Mercado Ads (Premissas › Conferência), ROAS e TACOS ficam em atenção com o tamanho da diferença.
- **Início**: o cartão "Decidir por área" (quantas decisões abertas por central e a de maior valor) e a **fila de decisões** unificada (estoque, produtos para recuperar/escalar/levar ao ML, ajustes de Ads da semana, promoções, vínculos pendentes, dados desatualizados), ordenada por urgência e valor. Cada decisão pode ser marcada como feita ou ignorada; o status fica salvo no servidor.
- **Oportunidades**: cruza o relatório do ERP (estoque e vendas de todos os canais) com o desempenho no ML e com o retorno de Ads da marca. Decide por produto: Repor estoque, Estoque curto, Recuperar no ML, Escalar no ML, Levar ao ML, Girar estoque ou Manter. Mostra a conferência do casamento ERP × ML e a lista de anúncios para vincular com um clique.
- **Dados**: todos os relatórios, situação (em dia, exemplo, desatualizado, falta), período, frequência de atualização e o que cada um habilita. Nas demais telas, as fontes daquela tela aparecem numa linha compacta com botão de envio.

### Casamento ERP × Mercado Livre

O ML usa EAN no SKU e o ERP usa código interno: não há chave comum. Ordem de prioridade:
1. vínculo feito na tela (Oportunidades › Revisar vínculos) — inclui “Não é do ERP”;
2. coluna “Código no ERP” do arquivo de custos;
3. código numérico do ERP escrito no título do anúncio;
4. semelhança de título ponderada por raridade das palavras, com regras: cores explícitas diferentes nunca casam; quantidades diferentes (4 × 12 peças, 14 × 30 peças) derrubam a nota; o tipo de produto (primeira palavra do anúncio) precisa existir na descrição do ERP.

Só entram nas contas casamentos de confiança alta ou média (nota ≥ 0,67 e folga sobre o segundo colocado). O resto vira sugestão para confirmar. O relatório de mais vendidos do ERP não traz período: informe em Premissas › Estoque e outros canais (padrão: o período do relatório longo de publicações).

## Telas

| Tela | O que faz |
|---|---|
| **Premissas** | O que os relatórios não trazem e você define: margem (direta ou por componentes), margem por marca, tarifa, imposto, frete, incrementalidade de Ads, TACOS máximo, limiares da rotina semanal, piso de margem para promoção, período e regras de estoque do ERP, meta mensal. Cada valor mostra a fonte (informado, medido, calculado, padrão, ausente) |
| Descritiva | Conta mês a mês e dia a dia, compradores novos × recorrentes e faixas de preço, anúncios (curva ABC) e campanhas |
| Diagnóstica | Decomposição exata da receita (LMDI), anúncios em queda com causa provável, funil, anomalias, correlações, diagnóstico de campanhas |
| **Ads semanal** | Semana × anterior × média das 4 anteriores; uma ação por campanha com de → para e motivo; 8 semanas; rotina; diário de ajustes com efeito medido; plano em Excel |
| **Resultado** | Do faturamento ao resultado, mês a mês: tarifa do Mercado Livre, impostos, frete e embalagem por pedido, outros variáveis, custo dos produtos, margem antes de Ads, Ads, resultado após Ads, custos fixos e resultado do mês. Custos editáveis na própria tela (valem para o app todo). Ponto de equilíbrio: faturamento que paga Ads e fixos, ROAS de equilíbrio, TACOS máximo, custo de venda por pedido. Sem custo dos produtos, mostra o custo máximo que ainda deixa lucro |
| **Produtos** | Funil dos anúncios (visitas › compradores › vendas › receita), conversão por faixa de preço, concentração, mapa visitas × conversão relativa e o funil de cada anúncio com o que fazer e o potencial em R$/mês: inativos que venderam, muita visita e pouca venda, converte bem e tem pouca visita |
| **Campanhas** | Janela de 4, 8, 12 semanas ou tudo, comparada com o mesmo número de semanas anteriores. Funil de Ads (impressões › cliques › vendas › receita, com CTR, conversão e ticket), matriz de decisão (investimento × ROAS sem atípicos, quadrantes escalar/proteger/corrigir/testar), o que pede decisão, árvore grupo › campanha › espaço de publicidade com decisão, uso do orçamento e tendência, espaços (parte do gasto × parte da receita), funil da conta e receita atribuída a Ads × orgânica por mês. Grupo = marca no nome da campanha; curva = texto entre colchetes |
| **Investimento** | Para onde vai o dinheiro de Ads e quanto deve render, a partir do relatório de Ads por anúncio. Oito blocos, cada um com a pergunta que responde e a rotina (semana ou mês): onde está o dinheiro (situação dos anúncios: converte acima, esperado, sem venda pouco dado, sem venda comprovado), campanhas (ROAS = conversão × ticket ÷ CPC, e qual fator separa cada campanha da conta), retorno esperado por anúncio, “e se a margem for X?”, projeção e realocação de verba com simulador, candidatos fora do Ads, vendas assistidas e como o modelo se saiu. O retorno esperado sempre vem com faixa de 80%; sem margem informada o app mostra a margem mínima, não o lucro |
| **Custo por código** | A tabela de preço do fornecedor vira fonte de custo. Calculadora por EAN, SKU OPECO, SKU da marca, número do anúncio ou palavras do produto (ou com o preço digitado à mão): preço final, líquido que paga o produto, equilíbrio de Ads por venda, ACOS, ROAS e CPC de equilíbrio, objetivo, preço em que o equilíbrio zera e cliques para um teste justo, cada número com a origem (da tabela, digitado, medido, padrão provisório). Controle do investimento: cada anúncio de Ads contra o equilíbrio do item ligado (ou do preço médio, se couber na faixa da tabela), por situação, campanha e código. Ligação de anúncios a itens (sugestão pelo título, confirmação, recusa e desfazer) e mapa de como as bases se ligam, com a cobertura de cada ligação |
| **Promoções** | Desconto máximo por anúncio sem passar do piso de margem; aumento de vendas necessário para empatar; planilha pronta para a Central de Promoções e conferência |
| **Precificação** | Calculadora no modelo da Cargoos (preço, custo, Clássico/Premium, regime, envio, embalagem) ampliada com reserva de Ads, outros custos, desconto e margens mínima e alvo. Mostra lucro, margem, ROI, markup, quanto o ML repassa, preço mínimo, preço para a margem alvo, desconto máximo, ROAS de equilíbrio, Clássico × Premium no mesmo preço, escada de preço e custo de cada desconto. Puxa preço e custo de um anúncio; começa pelo que mais vende |
| Preditiva | Previsão com validação de origem móvel e faixa de 80%; modelo de chance de venda por anúncio |
| Prescritiva | Plano de ação, distribuição do investimento entre campanhas, simulador de cenários e de meta |
| Exploratória e confirmatória | Distribuições e correlações; testes de hipótese com correção de Holm |
| Coorte e agrupamento | Compradores novos × recorrentes, coorte de campanhas, K-means |
| Texto e sentimento | Palavras dos títulos associadas à conversão; sentimento por contagem de opiniões |
| Cruzamento de bases | Campanhas × conta × anúncios, com os limites de cada cruzamento |
| Auditoria | Totais recalculados de forma independente; divergências entre relatórios do ML à parte |

### Premissas: como o app trata o que falta

- Nenhum cálculo de lucro usa valor inventado sem dizer. Sem margem, as análises mostram receita e retorno; Ads semanal usa o ROAS objetivo de cada campanha como referência; a planilha de promoções não é gerada.
- Padrões declarados (incrementalidade 100%, piso de promoção 10%, limiares semanais) aparecem como “padrão” e podem ser trocados.
- Medidos: ticket médio e TACOS (meses inteiramente cobertos pelo relatório de campanhas). O TACOS medido é a reserva de Ads padrão na promoção.
- Precedência da margem por anúncio: arquivo de custos (margem) → arquivo de custos (custo) → margem da marca → componentes → margem média.
- Arquivo de custos: baixe o modelo em Premissas ou Promoções (já vem com IDs, SKUs e preço médio), preencha custo, margem ou preço atual do que souber e envie.

### Precificação: a conta

Por unidade, com preço P (já com desconto), comissão c, imposto t, outros variáveis o e Ads a (todos sobre o preço), envio E, embalagem e operação F e custo C:
`lucro = P·(1 − c − t − o − a) − E − F − C`; `preço mínimo = (C + E + F) / (1 − c − t − o − a)`; `preço para a margem m = (C + E + F) / (1 − c − t − o − a − m)`; `ROAS de equilíbrio = P / lucro antes de Ads`.
Comissão do Mercado Livre: 10% a 14% no Clássico e 15% a 19% no Premium, conforme a categoria (padrão do app: 12% e 17%; use a do seu anúncio). Desde março de 2026, abaixo de R$ 79 o custo fixo por unidade deu lugar a um custo de envio por peso e medidas (Full, Coleta, Agência) e continua só no Flex; por isso o envio é um campo seu, e a calculadora avisa quando o preço (ou o desconto) cruza R$ 79. Sem custo do produto, o app mostra quanto sobra para pagar o produto e não calcula preço mínimo, desconto máximo nem ROAS de equilíbrio. Ao trocar de anúncio, custo e envio voltam ao valor do novo anúncio ou das Premissas, para não herdar os do produto anterior.

### Produtos: como cada anúncio é classificado

Referência = conversão dos anúncios com 30+ visitas na mesma faixa de preço (até R$ 50, 50–150, 150–500, acima de 500); preço do período ou, sem venda, do histórico do ano.
“Muita visita, pouca venda”: visitas acima da mediana da faixa e limite superior do intervalo de Wilson (95%) abaixo da referência; potencial = visitas × (referência − limite superior) × ticket.
“Converte bem, pouca visita”: visitas abaixo da mediana e limite inferior acima da referência; potencial = dobrar as visitas convertendo no limite inferior.
“Inativa com venda recente”: potencial = receita do período (teto: o anúncio pode ter sido pausado de propósito ou substituído).

### Ads na precificação

Só as vendas que vêm de Ads pagam clique. Com aporte s (parte das vendas do anúncio que veio de Ads, Mercado Ads › Aporte para publicidade) e ROAS R:
custo de Ads por unidade, na média = `s × P / R`; lucro da venda orgânica = lucro antes de Ads; lucro da venda via Ads = lucro antes de Ads − P / R; lucro médio = `(1 − s) × orgânica + s × via Ads`.
ROAS para a margem mínima m na venda via Ads = `P / (lucro antes de Ads − m·P)`. Ganho real por venda atribuída = `incrementalidade × lucro antes de Ads − P / R`.
O ROAS padrão é o do painel (Premissas › Conferência); ao escolher um anúncio, passa a ser o das campanhas da marca nas últimas 8 semanas. O aporte padrão é o informado nas Premissas; sem ele, a participação de Ads na receita da conta toda, que é menor porque inclui anúncios sem campanha.

### Desconto suportado

Por unidade, com preço P, custos variáveis v (tarifa, imposto, outros), reserva de Ads a, custo fixo K (produto, frete, embalagem) e piso m:
`d_max = 1 − K / (P · (1 − v − a − m))`. O valor enviado ao Mercado Livre é `P · d_max` em R$, arredondado para baixo. Sem custos variáveis informados, todo custo é tratado como fixo, o que dá o desconto mais conservador.

## Início por horizonte e origem de cada número

A Início tem três leituras: **Dia** (último dia completo contra o mesmo dia da semana anterior e a faixa normal dos 14 dias; referência de Ads para conferir o painel do Mercado Ads, que não entrega relatório por dia), **Semana** (campanhas da semana escolhida contra a média das anteriores, TACOS e decisões de Ads) e **Mês** (fechamento, resultado após Ads, previsão com faixa de 80%, distância da meta se houver meta, mês a mês). Cada decisão da fila é marcada com o horizonte a que pertence.

Todo número traz, ao lado, a **natureza** (● medido, ◆ calculado, ▲ estimado, ■ premissa sua), o relatório de onde vem, o período usado e o aviso de “dado de exemplo” quando o arquivo é o que veio com o app. Um clique abre a fórmula e a data real que o relatório cobre. Probabilidades de simulação nunca aparecem como certeza: valem só se o modelo estiver certo.

## Arquivos aceitos

Relatórios do Mercado Livre em `.xlsx`, `.xls` ou `.csv`, reconhecidos pelo conteúdo:
campanhas por espaço de publicidade; desempenho das publicações (até 62 dias entra como “recente”, acima disso como “período longo”; envie os dois para ver anúncios em queda);
desempenho dos produtos (mensal e diário); evolução do negócio; modelo “Recomendações proativas” da Central de Promoções; relatório de estoque e vendas por produto do ERP
(colunas Código, Descrição, Estoque, Qtde, Total; opcionalmente Seller/Marca e Canal); Ads por anúncio (investimento e retorno de cada anúncio patrocinado); vendas por publicidade (anúncio patrocinado × anúncio vendido); o seu arquivo de custos; e a tabela de preço do fornecedor (EAN, SKU, varejo pretendido e percentuais), reconhecida pelo conteúdo.
Os arquivos de exemplo estão em `backend/sample_data`.

### Custo por código: como a conta funciona

- A tabela é lida pelo conteúdo (colunas “EAN” e “Varejo pretendido”). Os seis percentuais e o acréscimo do canal saem dela; nada é inventado.
- Preço final = S + acréscimo. Líquido = S × (1 − soma dos percentuais); ele paga o produto e **não é a margem real**, que o app não finge conhecer.
- Equilíbrio por venda = acréscimo + reserva da tabela para o ML (marketplaces + frete sobre S, se a tabela já provisiona) − comissão × preço final − frete e custo fixo do ML − outros. ACOS = equilíbrio ÷ preço final; ROAS = preço final ÷ equilíbrio; CPC máximo = equilíbrio × conversão mínima.
- Tipo de anúncio, comissão, custo do ML e provisão começam com valores padrão (Premium, 17%, R$ 6,65, sim). Enquanto forem padrão o resultado vem marcado como **provisório**, no Início, nas centrais e na própria tela. Informe os seus em Premissas › Tabela de preço e custos do Mercado Livre.
- Custo de Ads por venda: o do próprio código, quando há anúncio ligado a ele; senão, a média das campanhas cujo ticket cai na faixa de preços da tabela (mínimo de 30 vendas, faixa de 80% por bootstrap), rotulada como **referência** e nunca como veredito do produto. Escolher por campanha evita o viés de olhar só anúncios que venderam.
- Veredito por anúncio: Dentro do objetivo · Entre objetivo e equilíbrio · Acima do equilíbrio · Sem equilíbrio · Sem venda com cliques suficientes (o mínimo para um teste justo, 99 cliques a 3% de conversão) · Sem venda e poucos cliques · Fora da faixa da tabela (sem veredito). O investimento de cada anúncio cai em exatamente uma situação, então os totais fecham.
- Os anúncios são somados por número (um anúncio em duas campanhas conta uma vez). A planilha `CALCULO_DE_PRECO_PLASTILANIA_custo_por_anuncio.xlsx` agrupa por campanha × anúncio, então os totais de “sem venda” diferem entre as duas por desenho.
- Ligação: automática quando o SKU do anúncio é um EAN OPECO, EAN da marca ou SKU OPECO (o SKU curto da marca só entra com 5 ou mais caracteres e sem repetição); manual pelo número do anúncio, guardada em `elos.json` e exportada com o restante do estado. A ligação manual vale mais que a automática e pode recusar (“não é da tabela”).
- Sem margem real, o Início, a central de Anúncios e a fila de decisões usam o equilíbrio da tabela como base; a comparação do ROAS da conta com o equilíbrio só vale se o ticket médio da conta cair na faixa de preços da tabela, senão o app diz que não dá para concluir.

## O que "100% de acurácia" significa aqui

- **Aritmética descritiva** (somas, médias, taxas, decomposições): confere centavo a centavo. Os totais são recalculados nas células cruas do arquivo, por um caminho separado do parser, e comparados com a tabela usada nas análises e com a linha de totais do próprio relatório. A aba Auditoria mostra cada conferência e os testes em `backend/tests` repetem isso com um leitor independente.
- **Previsões, simulações e modelos** não têm acurácia de 100% e nenhum método teria. O que o sistema garante é transparência: erro de teste real, comparação com o método ingênuo, intervalos e premissas à vista.

## Conferência com o painel do Mercado Ads

O relatório "campanhas por espaço" pode não trazer todas as campanhas (o painel inclui campanhas excluídas). Em Premissas › Conferência, copie investimento e receita do painel para um período; a Auditoria, o Ads semanal e o Início mostram a diferença. Nos dados de novembro/2026 o relatório tem 24,5% menos investimento que o painel (R$ 5.367 × R$ 7.105), o que deixa o ROAS do app em 18,9x contra 15,7x no painel.

## Limites dos dados (por desenho)

- O relatório de campanhas não tem ID de anúncio: o cruzamento anúncio × campanha só é possível por marca, de forma heurística.
- O relatório de evolução do negócio separa compradores novos e recorrentes por mês, mas não identifica o comprador: não há coorte individual de retenção.
- Cancelamentos e devoluções vêm zerados no relatório de evolução do negócio; não use para medir perda pós-venda.
- O preço usado nas promoções é o preço médio realizado (já inclui promoções passadas). Informe o preço atual no arquivo de custos para precisão.
- Não há texto de avaliações; o sentimento é medido só pela contagem de opiniões boas e ruins.
- Com menos de dois anos de histórico não dá para estimar sazonalidade.
- A receita atribuída a Ads inclui vendas indiretas; ROAS e TACOS devem ser lidos com isso em mente.
- O relatório mensal rotula a receita como "ARS", mas os valores estão em reais.

## Estrutura

```
backend/app/   parsers.py (leitura) · premissas.py · core.py (métricas) · stats.py · conta_extra.py · tab_*.py (uma por aba) · main.py (API)
backend/app/   casamento.py (ERP × ML) · tab_inicio.py (fila de decisões) · tab_oportunidades.py · tab_dados.py
backend/app/   central.py (centrais de decisão: reúne blocos das telas de detalhe em Situação · Causa · Projeção · Ação)
backend/app/   api.py (operações sem servidor) · web.py (ponte para o navegador) · clock.py (data local) · main.py (servidor FastAPI opcional)
frontend/src/web/runtime.ts · frontend/public-web/worker.js   versão web (Pyodide, banco e assets do artefato, downloads)
backend/tests/ test_accuracy.py · test_premissas_promo.py · test_oportunidades.py · test_web.py · test_investimento.py · test_central.py
backend/state/ relatórios enviados, premissas.json, ajustes.json, acoes.json (status das decisões), vinculos.json (criado ao rodar)
frontend/src/  App.tsx · components/ (CentralView, InvestmentView, ActionQueue, Chart, Table, Heatmap, UploadBar…)
```
