# Quais planilhas exportar e onde enviar

O app não usa API: tudo vem das exportações do Mercado Livre. Este guia diz o que exportar, de qual menu, para qual período e onde enviar, e o que cada planilha libera. Os menus abaixo são os que o próprio app reconhece (`backend/app/imports/report_catalog.py`); se o Mercado Livre mudar um nome, o app ainda identifica a planilha pelo conteúdo, não pelo nome do arquivo.

## O mínimo para a cascata completa de cada anúncio

Três exportações dão, por anúncio, o faturamento bruto com e sem Ads, a tarifa, o frete, os cancelamentos, o gasto com Ads e a sobra antes e após o Ads. O custo do produto é **opcional**: sem ele a conta vai até “Sobra após Ads, antes do custo do produto”.

| # | Planilha | Onde exportar | Período |
|---|---|---|---|
| 1 | Desempenho das publicações | Métricas › Desempenho das publicações | Um mês fechado (ex.: 31/10 a 30/11). Define o período de toda a tela |
| 2 | Vendas | Vendas › Exportar (Excel) | O período inteiro do item 1 (pode cobrir mais; o app recorta pelas datas) |
| 3 | Anúncios patrocinados por anúncio | Mercado Ads › Relatórios › Anúncios patrocinados | O mesmo mês fechado, dentro do período do item 1 |

Sem a planilha 2, o Funil por anúncio mostra só visitas, conversão e uma estimativa pelo relatório de desempenho. Sem a 3, a cascata para em “Sobra antes do Ads” e o gasto aparece como “—”, nunca como zero.

## Todas as planilhas que o app lê

| Planilha | Onde exportar | Período | O que libera |
|---|---|---|---|
| Desempenho das publicações | Métricas › Desempenho das publicações | Mês fechado | Vendas › Funil por anúncio: visitas, conversão, anúncios com tráfego e sem venda; é a base do período |
| Vendas | Vendas › Exportar (Excel) | Período inteiro, pode ser mais | Faturamento bruto, tarifa, frete, cancelamentos, bônus e “venda por publicidade” por anúncio; DRE por pedido; Resultado do período |
| Anúncios patrocinados por anúncio | Mercado Ads › Relatórios › Anúncios patrocinados | Mês fechado (ou vários meses de uma vez) | Gasto, receita atribuída, ACOS e TACOS por anúncio; sobra após Ads; **Onde investir › Anúncios**: evidência por anúncio, regra de parada, perfis e termos (`docs/contracts/ads_intelligence.md`). Com vários meses no arquivo, a tela soma todos os períodos por padrão e permite escolher um. Reimporte se o arquivo é anterior ao status do anúncio: sem o status não dá para separar o que já saiu do ar |
| Vendas por publicidade | Mercado Ads › Relatórios › Vendas por publicidade | O mesmo período do relatório de anúncios patrocinados | Para onde vai a receita atribuída: do próprio anúncio ou de outro produto da loja. A prévia confere a receita por campanha contra o relatório de campanha (`docs/contracts/ml_ads_sales.md`) |
| Campanhas por espaço | Mercado Ads › Relatórios › Campanhas | Semanas fechadas | Ads por campanha e por semana (CPC, orçamento, ROAS objetivo) |
| Relatório de campanha | Mercado Ads › Campanhas › Relatório de campanha | Semanas fechadas | **Por que a campanha não aparece**: impressões ganhas e perdidas por orçamento ou por classificação (contrato em `docs/contracts/ml_campaign_summary.md`) |
| Desempenho dos produtos | Métricas › Exportar, por dia ou por mês | Dia a dia, do início do mês até ontem | Visitas e conversão da conta; conferência diária contra o relatório de Vendas |
| Evolução do negócio | Métricas › Evolução do negócio | Janeiro até o último mês fechado | Compradores novos × recorrentes, taxa de recompra, visitas, vendas e conversão por mês; composição por faixa de preço e por tipo de comprador (só números agregados, nenhum dado de comprador) |
| Custo do produto (sua planilha) | Você mesmo monta: coluna de SKU (ou EAN/código) e coluna de custo unitário | Data de início da vigência | Contribuição antes e após Ads; DRE com custo |

## Onde enviar

1. **Custos e dados › Importar planilhas.** Arraste todos os arquivos de uma vez. O app reconhece cada um pelo conteúdo, mostra uma prévia (período, linhas lidas, o que foi para quarentena e por quê) e só publica quando você confirma.
2. **Pasta de entrada `data\entrada`.** Salve os arquivos lá. Com o app aberto, a pasta é lida a cada 5 minutos, ou na hora em **Custos e dados › Configurações › Importação › Sincronizar agora**. Cada arquivo vai para `processados/AAAA-MM`, `nao-usados` (conhecido, mas o app ainda não lê) ou `com-erro` (com o motivo ao lado).
3. **Custos.** Em **Financeiro › Custos e impacto** você informa imposto, embalagem, custo de cada produto (digitando ou por planilha) e custos gerais. Ao salvar, a tela mostra o antes e o depois, e os indicadores de lucro, ACOS de equilíbrio e CPC mudam nas outras telas. Reenviar a mesma planilha não muda nada; valor diferente vira correção, e o histórico fica guardado.

O mesmo arquivo enviado duas vezes não duplica nada.

A prévia de cada arquivo lista as **colunas lidas**, as sem uso e quantas são do comprador (nunca lidas). Se o arquivo não trouxer uma coluna que o anterior do mesmo tipo tinha, a prévia avisa antes de publicar.

## Regras de período (o que faz o app aceitar ou recusar)

- **Vendas** pode cobrir mais que o mês, nunca menos. Se a soma de Vendas for menor que o bruto do relatório de desempenho em mais de 2%, a tela mostra o aviso “O relatório de Vendas não cobre o período inteiro” com as datas a exportar.
- **Anúncios patrocinados** tem de caber inteiro dentro do período do relatório de desempenho e cobrir pelo menos 95% dos dias. Cobrindo menos, o gasto fica em branco para todos os anúncios (um anúncio ausente de um relatório parcial não significa gasto zero). Um relatório maior que o período aparece como “excluído”. Um arquivo pode trazer **vários períodos que não se sobrepõem** (o export mensal repete cada anúncio mês a mês): a prévia lista os blocos e eles são acrescentados aos já publicados. Blocos sobrepostos dentro do arquivo recusam o arquivo inteiro; período idêntico já publicado bloqueia um arquivo novo (reenviar o mesmo arquivo não duplica nada); o mesmo mês em andamento mais longo substitui o mais curto.
- **Desempenho das publicações** é um retrato do período inteiro; enviar o mesmo período de novo substitui o anterior.
- **Vendas por publicidade** também é um período fechado, e a receita de dois períodos que se sobrepõem seria contada duas vezes. O **mesmo período** substitui a versão anterior por inteiro (o Mercado Livre revisa a atribuição, e uma campanha renomeada vira outra chave); o **mesmo mês em andamento, mais curto** (01–07/12 e depois 01–14/12) também é substituído; **qualquer outra sobreposição é recusada** com a explicação. Vários períodos que não se sobrepõem no mesmo arquivo são aceitos (um bloco por período); sobreposição dentro do arquivo recusa o arquivo, e linha com período ilegível vai para a quarentena.
- **Campanhas** e **Desempenho dos produtos** não entram na cascata por anúncio; servem às telas de Ads e de tráfego.
- **Relatórios de publicidade: no máximo 90 dias por arquivo.** Importe quantos precisar. As datas exatas, sem buraco nem repetição, estão em Dados › Qualidade dos dados › Relatórios de publicidade para baixar. Campanhas e Campanhas por espaço por dia; Anúncios patrocinados por mês. Repetir dias no mesmo detalhe substitui, não soma.
- **Comparar com o ano anterior pede o ano anterior.** Um arquivo de 01/01 até hoje traz só o ano corrente: dá a tendência do ano, mas nenhum mês tem o mesmo mês do ano anterior. Para a comparação, exporte também *Desempenho dos produtos* (por mês) e *Evolução do negócio* com o período do ano anterior (ex.: 01/01/2025 a 31/12/2025). Os meses do ano anterior entram na mesma série sem substituir os do ano corrente, e a Inteligência comercial passa a pôr cada mês ao lado do mesmo mês do ano anterior.
- **Desempenho dos produtos por mês: exporte a partir do dia 1º.** Se o relatório começa no meio de um mês (ex.: 12/09), a linha desse mês mistura dias de dentro e de fora do período e o arquivo não diz se ela conta só os de dentro: o app a deixa **de fora** (quarentena) e a prévia diz qual mês e por quê. Os meses seguintes entram normalmente.
- **Duas exportações do mesmo relatório e período** (ex.: duas *Evolução do negócio*, uma de manhã e outra à noite) **não se somam**: vale a que for publicada por último. Como o arquivo não traz uma data de exportação confiável (passa pelo Excel), o app não escolhe sozinho qual é a mais nova: a tabela de importação avisa quando dois arquivos da mesma seleção são o mesmo relatório e período e diz qual substitui qual. Confira antes de publicar; a mais recente costuma ter o mês corrente preenchido e mais vendas nos meses fechados.
- **As exportações de Mercado Ads não fecham entre si.** Anúncios patrocinados, Campanhas e Campanhas por espaço dão totais um pouco diferentes para o mesmo período, porque cada uma é um recorte gerado em hora diferente (a atribuição do Mercado Livre é revisada com o tempo). Cada tela diz de qual relatório vem o número; a diferença não é erro do app.

## O que não vem de planilha

- **Imposto e embalagem:** Custos e dados › Configurações (alíquota efetiva e custo de embalagem por unidade). Se não forem declarados, a cascata diz “Imposto (não informado)” e a sobra fica antes do imposto. O imposto do Mercado Livre já está dentro da coluna “Tarifa de venda e impostos” do Vendas; o imposto da sua empresa não está.
- **Custo do produto:** opcional, veja acima.

## Como saber se ficou completo

Abra **Vendas › Funil por anúncio** e leia o bloco **Resultado do período**:

- “Gasto com Ads: —” com a nota “O relatório de Ads cobre X de Y dias” → falta exportar Anúncios patrocinados para o mês inteiro.
- “Imposto (não informado)” → declare a alíquota em Configurações.
- Aviso de Vendas que não cobre o período → exporte Vendas de novo cobrindo as datas indicadas.
- “Sem vendas do período no relatório de Vendas” → ainda não há Vendas publicado para esse mês.
- Linhas “Contribuição antes/após Ads” em “—” → nenhum SKU com custo informado; é opcional.

## Depois de importar: investigar no Laboratório SQL

**Dados › Laboratório SQL** consulta tudo o que foi importado com SQL, mostra o perfil dos dados e exporta CSV. Se uma análise precisa de uma tabela que o app ainda não monta, prepare a planilha com uma linha por registro e uma coluna de código de anúncio (MLB ou só os números) e importe pelo caminho normal; o que não for reconhecido continua indo para `nao-usados` com o motivo.

## Reconhecidos, mas ainda não lidos

- **Recomendações proativas** (promoções sugeridas pelo Mercado Livre).

Esse arquivo vai para `nao-usados` com a explicação, sem erro. (O relatório **Vendas por publicidade** do Mercado Ads já é lido: veja a tabela acima. A divisão “com Ads / sem Ads” do Funil por anúncio continua vindo da coluna **Venda por publicidade** do relatório de Vendas, não dele.)

## O que cada planilha acrescenta

Só **Vendas** é indispensável. Cada tela mostra no topo a pergunta que responde e, se faltar uma planilha, qual detalhe ela
traria. Exemplo: sem **Vendas com problemas**, só o motivo dos cancelamentos fica em branco. Confira tudo em
**Dados › Qualidade dos dados**.

Quem importou Vendas antes desta versão deve importar de novo para ler loja, estado do comprador e tipo de comprador.

## Privacidade

Nome, documento, endereço e rastreio do comprador que vêm no relatório de Vendas **não são lidos nem guardados**; ficam só o estado (UF) e se é empresa ou pessoa física. A pasta `data\entrada` guarda os arquivos originais no seu computador e fica fora do Git.

## Rotina sugerida

- **Início de cada mês (dias 1 a 3):** Desempenho das publicações, Anúncios patrocinados e Vendas do mês anterior fechado; envie os três juntos.
- **Toda segunda:** Campanhas por espaço (semana fechada) e Desempenho dos produtos por dia, se você acompanha Ads e tráfego na semana.
- **Para decidir o que fazer com cada anúncio de Ads:** Anúncios patrocinados e Vendas por publicidade do **mesmo período** (de preferência 30 dias ou mais: com poucos cliques, “sem venda” ainda é compatível com acaso). Depois, **Onde investir › Anúncios**.
- **Quando mudar um custo:** digite no Funil por anúncio ou reenvie a planilha de custos com a nova vigência.
