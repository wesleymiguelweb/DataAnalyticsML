# ADR 0024 — Inteligência comercial sobre a evolução do negócio e conferência de fontes

- **Data**: 2026-12-13
- **Status**: aceita
- **Contexto relacionado**: ADR 0002 (perfis de persistência), ADR 0014/0023 (leitura macro→micro),
  `docs/TELAS_ESTADO.md` (estado medido de cada tela)

## Contexto

Três problemas distintos apareceram juntos ao conferir o sistema contra o painel do Mercado Livre com a
base real de um vendedor (seis relatórios exportáveis, sem a planilha de Vendas por pedido):

1. **O mesmo número tem mais de uma fonte, e as fontes não concordam.** Vendas brutas do mês aparecem em
   dois relatórios (desempenho dos produtos, com centavos, e evolução do negócio, arredondado ao real);
   publicidade aparece em quatro exportações (campanhas, anúncios, espaços, vendas por publicidade) que
   divergem de forma sistemática nas vendas atribuídas, porque cada uma conta uma coisa. Enquanto a tela
   não diz qual exportação está por trás, qualquer diferença contra o painel parece erro de cálculo.
2. **O relatório de evolução do negócio era importado e nenhuma tela o lia.** Faturamento, ticket,
   conversão, cancelados, devolvidos, compradores novos e recorrentes, faixas de preço — tudo gravado em
   `ml_business` e invisível. Um mês inteiro da série (o primeiro, coberto só por esse relatório)
   simplesmente desaparecia da Evolução da conta.
3. **Faltava a leitura de decisão do negócio.** As telas financeiras existentes dependem da planilha de
   Vendas e respondem `unavailable` sem ela; não havia nenhuma tela que respondesse "quanto entrou por
   mês, onde o dinheiro está concentrado, onde ele vaza e onde focar" com o que as planilhas sustentam.

## Decisão

### 1. Uma única série mensal no sistema

`account_trend.account_months()` continua sendo a **única** origem da série mensal, e passa a aceitar o
relatório de evolução do negócio como fonte para meses que o relatório de desempenho não cobre. Cada mês
declara a origem (`mes`, `dia`, `negocio`); o rodapé da tela diz que a evolução do negócio arredonda ao
real e não traz visitas totais, curtidas nem intenção. A ordem de preferência é: mês completo do
desempenho › dias completos do desempenho › mês completo da evolução › mês parcial do desempenho › mês
parcial da evolução.

A Inteligência comercial **reusa** esse builder (e `ads_months()`, exposto para isso) em vez de recalcular.
Duas telas que calculassem "o faturamento deste mês" por conta própria seriam a mesma doença que esta onda
veio curar.

### 2. Conferência de fontes é uma tela, não uma nota de rodapé

`GET /analytics/source-reconciliation` mede, por mês:

- vendas brutas nos dois relatórios, com tolerância de **R$ 1,00** declarada como arredondamento da
  origem (a evolução do negócio é inteira); acima disso, "divergente";
- cada campo de publicidade (investimento, receita de Ads, vendas, cliques, impressões) nas quatro
  exportações, com o desencontro em % do maior valor e um veredicto por faixa (<1% igual, <5% pequena,
  <15% relevante, acima disso grande);
- o relatório de evolução do negócio **contra si mesmo**: a soma dos meses, a das faixas de preço e a dos
  tipos de comprador dão três totais diferentes para o mesmo período, porque cada bloco arredonda por
  conta própria.

Regra: **nenhuma fonte é escolhida em silêncio e nenhuma é somada com a outra.** Cada exportação declara o
que mede e em que telas é usada, para a conferência com o painel do Mercado Livre ser feita nos mesmos
termos.

### 3. Inteligência comercial entrega o que a origem sustenta, e nomeia o resto

`GET /analytics/business-intelligence` responde faturamento por mês, resultado possível, concentração,
produtos, vazamentos, foco, tendência e participação de mercado. Os limites são parte do contrato:

- **Faturamento menos gasto em Ads é "sobra depois dos Ads", não lucro.** CMV, tarifa de venda, frete e
  imposto vêm listados como componentes ausentes, cada um com o que importar para fechá-lo.
- **Só mês fechado com relatório de Ads do mês inteiro** entra na soma de resultado, na variação mês a mês
  e no TACOS bruto. Mês parcial mantém o faturamento que a origem declara e fica sem razão, sem sobra e
  sem comparação.
- **Receita por produto é receita de Ads** (atribuição do Mercado Ads, podendo ser de outro produto do
  vendedor), não receita total do produto. O relatório identifica o anúncio (MLB), não o SKU: a **margem
  por produto fica `unavailable`**, nunca estimada em silêncio. O ranking tem dois critérios — receita e
  número de vendas — porque "mais vendido" e "o que mais fatura" raramente são o mesmo produto.
- **Vazamento só com evidência**: campanha abaixo do ROAS objetivo configurado nela (excesso medido contra
  o próprio objetivo), gasto em anúncio sem venda atribuída, cancelados e devolvidos como o relatório
  declara (zero declarado é valor, não ausência) e queda de conversão entre meses fechados — esta última
  rotulada **estimada**, com a conta à vista.
- **Tendência exige 3 meses fechados; sazonalidade, 12.** Com menos, `insufficient_history` dizendo
  quantos faltam e o que exportar. Média de dois meses não é tendência.
- **Participação de mercado é `unavailable` por falta de fonte**, com o que seria necessário e um aviso de
  que participação dos Ads nas vendas da conta é outra coisa.

### 4. Lugar no menu

A Inteligência comercial **abre a área Financeiro** (as DREs seguintes dependem da planilha de Vendas e,
sem ela, a área abria numa tela indisponível). A Conferência de fontes fica em **Dados**, por ser checagem
de origem. Para manter o teto de 8 abas por área, a Consulta livre passou para **Produtos**, junto das três
consultas prontas que são a mesma tela com filtro — nenhum endereço mudou.

## Alternativas consideradas

- **Recalcular a série mensal dentro da Inteligência comercial**: rejeitada; criaria duas respostas para
  "quanto vendi em novembro", exatamente a divergência que a tela de conferência expõe.
- **Escolher a melhor exportação de Ads e usar só ela**: rejeitada; cada relatório é a melhor fonte para
  uma pergunta (anúncio tem detalhe por anúncio, campanha tem o total da campanha), e esconder a escolha
  reproduz o problema.
- **Estimar margem por produto rateando custo de campanha ou aplicando margem média**: rejeitada pelo
  `AGENTS.md` §8 e §17; margem inventada por produto é pior que margem ausente.
- **Preencher setembro com a soma dos dias**: impossível, o relatório diário não cobre o mês; usar a
  evolução do negócio com origem declarada é a leitura honesta.

## Consequências

- O sistema passa a mostrar um mês que antes desaparecia, e a dizer de qual relatório cada mês veio.
- Comparar com o painel do Mercado Livre fica verificável: a tela de conferência mostra o desencontro e a
  causa, em vez de deixar o usuário supor erro de cálculo.
- A Inteligência comercial é a primeira consumidora do relatório de vendas por publicidade (antes só o
  Laboratório SQL o lia) e do relatório de evolução do negócio.
- Fica registrado em `docs/TELAS_ESTADO.md` o estado medido de cada tela, com duas aposentadorias
  pendentes de decisão do usuário (Detalhe publicitário e Ferramentas) e um rótulo a corrigir
  ("Tendências (antigo)" é dependente de fonte, não obsoleta).
- A margem por produto, a sazonalidade e a participação de mercado continuam indisponíveis **por desenho**,
  cada uma dizendo o que falta.
