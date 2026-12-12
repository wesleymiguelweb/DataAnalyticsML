# Contrato — Laboratório SQL

Tela **Dados › Laboratório SQL** (`/dados/laboratorio`). Consulta SQL somente leitura sobre cópias de análise das bases publicadas, com perfil estatístico do resultado (EDA), visão por dia, semana e mês, consultas prontas e exportação CSV. Decisão e limites de segurança: `docs/adr/0013-laboratorio-sql-somente-leitura.md`.

**É exploratório.** Os números das telas do menu continuam sendo a referência. Nada aqui calcula KPI para outra tela, e correlação não é causa.

## Rotas (`/api/v1/lab`)

| Rota | Faz |
|---|---|
| `GET /catalog` | Tabelas (papel `fato` ou `dimensao`, colunas com tipo, descrição e papel na agregação, linhas, datas), consultas prontas, limites, `data_as_of`, `data_version`. |
| `POST /query` | Executa um `SELECT`. Corpo: `sql`, `limit` (1–50.000, padrão 1.000), `workspace_id`, `profile_id`. Devolve colunas com tipo, linhas, `row_count`, `total_rows`, `truncated`, `cells_truncated` (células de texto cortadas em 2.000 caracteres), `fingerprint`, `data_version`, `run_id`. |
| `POST /profile` | Perfil do resultado (até 50.000 linhas): por coluna (ausentes, distintos, mín/mediana/média/máx, quantis, fora da faixa 1,5×IQR, histograma, valores mais frequentes, granularidade e lacunas de série) e correlações Spearman e Pearson com o número de linhas usadas e aviso de amostra pequena (< 30). |
| `POST /export` | CSV pt-BR (`;`, vírgula decimal, BOM) com manifesto no topo (`# Consulta`, `# Dados até`, `# Impressão digital`) e neutralização de fórmula e aviso quando células de texto foram cortadas. Até 50.000 linhas. |

Erros de SQL e consultas recusadas voltam como `422` com mensagem em português. Workspace fora do escopo é `403`.

## Regras

- **Só `SELECT`**, uma instrução, até 20.000 caracteres, 10 s por consulta. `DESCRIBE` e `SUMMARIZE` valem só para tabelas de análise; `SHOW`, `EXPLAIN`, `PRAGMA`, `SET`, `ATTACH`, `COPY`, `INSTALL`, `LOAD` e escrita são recusados.
- **Só as tabelas abaixo.** Sistema (`information_schema`, `duckdb_*`, `pragma_*`), funções de arquivo (`read_*`, `glob`, `query`…) e outros esquemas são recusados. O motor roda em memória, sem acesso a arquivo, com a configuração travada.
- **Escopo:** workspace e perfil da requisição. O recorte global de período do topo da tela **não** se aplica ao Laboratório: o filtro de data é escrito na consulta.
- **Tipos:** dinheiro `DECIMAL(18,2)` (volta como texto decimal, sem float), contagens `BIGINT`, razões e percentuais `DOUBLE` em pontos percentuais (`7.2` = 7,2%). Ausente é `NULL`, nunca zero.
- **Versão dos dados:** o banco de análise é refeito quando um lote é importado ou revertido; o `fingerprint` muda junto (consulta + versão + `lab/v2`). `lab/v2` acrescentou as dimensões e o papel de agregação por coluna; as tabelas de fato e os seus valores não mudaram.
- **"Dados até"** (`data_as_of`) vem só das tabelas de fato; o calendário (`dim_data`) é derivado delas e não o desloca.
- **Rastro:** cada consulta e cada perfil viram um `analysis_run` (`lab_sql`, `lab_profile`) com SQL, `fingerprint`, versão dos dados e contagem de linhas. Idempotente por `fingerprint`.
- **Sem dado pessoal de comprador:** não há nome, documento, endereço nem rastreio em nenhuma tabela.
- **Cruzar anúncios:** cada relatório escreve o código de um jeito (`MLB5892761182` ou `5892761182`). Use `anuncio_num` (só dígitos, vazio se o código não tiver formato de anúncio) para juntar vendas, Ads e desempenho. Não junte por título.
- **Cruzar fatos de grãos diferentes:** agregue cada lado antes do `JOIN` (CTE por anúncio, por semana…), senão a junção multiplica linhas e infla receita e gasto. As consultas prontas fazem isso.
- **Razões:** use a razão das somas (`sum(receita) / sum(gasto)`), não a média das razões.

## Tabelas

### `vendas_itens` — Vendas por item de pedido

- Grão: um item de um pedido. Fonte: Relatório de Vendas (Vendas › Exportar).
- Todos os status, inclusive cancelado e devolvido: filtre por status para ter o líquido. Itens de pacote vêm rateados (rateio_pacote).
- Coluna de data: `data` (acrescenta `semana`, segunda-feira, e `mes`, primeiro dia do mês).

| Coluna | Tipo | Descrição |
|---|---|---|
| `data` | DATE | Data da venda. |
| `pedido` | VARCHAR | Número do pedido. Um pedido pode ter vários itens: use COUNT(DISTINCT pedido). |
| `sku` | VARCHAR | SKU do vendedor; pode faltar ou se repetir entre anúncios. |
| `anuncio` | VARCHAR | Código do anúncio como o relatório de vendas escreve (MLB…). |
| `anuncio_num` | VARCHAR | Número do anúncio sem o prefixo MLB (só dígitos): a chave para cruzar vendas, Ads e desempenho, porque cada relatório escreve o código de um jeito. Vazio se o código não tiver o formato de anúncio. |
| `produto` | VARCHAR | Título no momento da venda (rótulo, nunca chave de junção). |
| `tipo_anuncio` | VARCHAR | classic ou premium. |
| `status` | VARCHAR | entregue, em_andamento, cancelada, devolvida, nao_entregue, em_reclamacao. |
| `status_original` | VARCHAR | Status como o Mercado Livre escreve. |
| `venda_por_ads` | BOOLEAN | Venda marcada como feita por publicidade. |
| `forma_entrega` | VARCHAR | Forma de entrega. |
| `rateio_pacote` | BOOLEAN | Valor repartido entre os produtos de um pacote. |
| `quantidade` | BIGINT | Unidades do item. |
| `valor_linha` | DECIMAL(18,2) | Receita por produtos do item (faturamento bruto). |
| `tarifa_venda` | DECIMAL(18,2) | Tarifa de venda cobrada. |
| `frete` | DECIMAL(18,2) | Frete líquido (tarifa de envio menos o que o comprador pagou). |
| `reembolso` | DECIMAL(18,2) | Reembolso ao comprador. |
| `bonus` | DECIMAL(18,2) | Bônus do Mercado Livre. |
| `repasse_ml` | DECIMAL(18,2) | Coluna Total do relatório de Vendas. |
| `semana` | DATE | Segunda-feira da semana de data. |
| `mes` | DATE | Primeiro dia do mês de data. |

### `ads_campanha_semana` — Ads por campanha e semana

- Grão: uma campanha numa semana. Fonte: Relatório de campanha (Mercado Ads › Campanhas).
- Semana vem da exportação (segunda a domingo; semana curta tem parcial = true). Percentuais de impressão não se somam nem se tiram em média entre campanhas.
- Coluna de data: `semana_inicio`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `semana_inicio` | DATE | Primeiro dia do período. |
| `semana_fim` | DATE | Último dia do período. |
| `dias` | BIGINT | Dias do período. |
| `parcial` | BOOLEAN | Período com menos de 7 dias. |
| `campanha` | VARCHAR | Nome da campanha. |
| `status` | VARCHAR | Status na exportação. |
| `orcamento_diario` | DECIMAL(18,2) | Orçamento diário configurado. |
| `roas_objetivo` | DOUBLE | ROAS objetivo configurado. |
| `impressoes` | BIGINT | Impressões. |
| `cliques` | BIGINT | Cliques. |
| `pedidos` | BIGINT | Pedidos atribuídos (diretos + indiretos). |
| `unidades` | BIGINT | Unidades atribuídas. |
| `gasto` | DECIMAL(18,2) | Investimento em Ads. |
| `receita` | DECIMAL(18,2) | Receita atribuída a Ads (bruta; não é lucro nem prova de causa). |
| `receita_direta` | DECIMAL(18,2) | Receita de vendas diretas. |
| `receita_indireta` | DECIMAL(18,2) | Receita de vendas indiretas. |
| `pedidos_diretos` | BIGINT | Pedidos diretos. |
| `pedidos_indiretos` | BIGINT | Pedidos indiretos. |
| `cpc` | DOUBLE | Custo por clique (R$), como o relatório entrega. |
| `ctr_pct` | DOUBLE | CTR em pontos percentuais. |
| `cvr_pct` | DOUBLE | Conversão em pontos percentuais. |
| `acos_pct` | DOUBLE | ACOS em pontos percentuais. |
| `roas` | DOUBLE | Receita atribuída ÷ gasto. |
| `perc_impr_ganhas` | DOUBLE | % de impressões ganhas (não aditivo). |
| `perc_perdidas_orcamento` | DOUBLE | % de impressões perdidas por orçamento (não aditivo). |
| `perc_perdidas_classificacao` | DOUBLE | % de impressões perdidas por classificação (não aditivo). |
| `perc_topo_busca` | DOUBLE | % de impressões ganhas no topo da busca (não aditivo). |

### `ads_campanha_espaco_semana` — Ads por campanha, espaço e semana

- Grão: uma campanha num espaço numa semana. Fonte: Campanhas por espaço (Mercado Ads › Relatórios › Campanhas).
- Mesmo grão semanal, aberto por espaço (busca, vitrine…).
- Coluna de data: `semana_inicio`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `semana_inicio` | DATE | Primeiro dia da semana. |
| `semana_fim` | DATE | Último dia da semana. |
| `dias` | BIGINT | Dias da semana no relatório. |
| `parcial` | BOOLEAN | Semana incompleta. |
| `campanha` | VARCHAR | Nome da campanha. |
| `status` | VARCHAR | Status na exportação. |
| `espaco` | VARCHAR | Espaço onde o anúncio apareceu. |
| `pagina` | VARCHAR | Página do espaço. |
| `orcamento_diario` | DECIMAL(18,2) | Orçamento diário. |
| `roas_objetivo` | DOUBLE | ROAS objetivo. |
| `impressoes` | BIGINT | Impressões. |
| `cliques` | BIGINT | Cliques. |
| `pedidos` | BIGINT | Pedidos atribuídos. |
| `gasto` | DECIMAL(18,2) | Investimento. |
| `receita` | DECIMAL(18,2) | Receita atribuída (bruta). |

### `ads_anuncio_periodo` — Ads por anúncio e período

- Grão: um anúncio patrocinado num período. Fonte: Anúncios patrocinados por anúncio (Mercado Ads › Relatórios).
- O período inteiro do relatório, sem repartição por dia. Períodos publicados não se sobrepõem.
- Coluna de data: `periodo_fim`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `periodo_inicio` | DATE | Primeiro dia do período. |
| `periodo_fim` | DATE | Último dia do período. |
| `campanha` | VARCHAR | Campanha do anúncio. |
| `anuncio` | VARCHAR | Código do anúncio como o relatório de Ads escreve (MLB…). |
| `anuncio_num` | VARCHAR | Número do anúncio sem o prefixo MLB (só dígitos): a chave para cruzar vendas, Ads e desempenho, porque cada relatório escreve o código de um jeito. Vazio se o código não tiver o formato de anúncio. |
| `titulo` | VARCHAR | Título do anúncio (rótulo). |
| `impressoes` | BIGINT | Impressões. |
| `cliques` | BIGINT | Cliques. |
| `pedidos` | BIGINT | Pedidos atribuídos. |
| `gasto` | DECIMAL(18,2) | Investimento. |
| `receita` | DECIMAL(18,2) | Receita atribuída (direta + indireta). |
| `receita_direta` | DECIMAL(18,2) | Receita de vendas diretas. |
| `receita_indireta` | DECIMAL(18,2) | Receita de vendas indiretas. |
| `pedidos_diretos` | BIGINT | Pedidos diretos. |
| `pedidos_indiretos` | BIGINT | Pedidos indiretos. |

### `anuncios_desempenho` — Desempenho por anúncio e período

- Grão: um anúncio (e variação) num período. Fonte: Desempenho das publicações (Métricas › Desempenho das publicações).
- Um retrato por período exportado; períodos diferentes ficam lado a lado e não se somam. Vendas brutas vêm arredondadas ao real pelo Mercado Livre.
- Coluna de data: `periodo_fim`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `periodo_inicio` | DATE | Primeiro dia do período. |
| `periodo_fim` | DATE | Último dia do período. |
| `anuncio` | VARCHAR | Código do anúncio como o relatório de desempenho escreve (só os números). |
| `anuncio_num` | VARCHAR | Número do anúncio sem o prefixo MLB (só dígitos): a chave para cruzar vendas, Ads e desempenho, porque cada relatório escreve o código de um jeito. Vazio se o código não tiver o formato de anúncio. |
| `titulo` | VARCHAR | Título (rótulo). |
| `variacao` | VARCHAR | Variação do anúncio. |
| `sku` | VARCHAR | SKU. |
| `status` | VARCHAR | Status do anúncio. |
| `ativo` | BOOLEAN | Anúncio ativo. |
| `qualidade` | VARCHAR | Qualidade do anúncio. |
| `experiencia` | VARCHAR | Experiência de compra. |
| `visitas_unicas` | BIGINT | Visitas únicas. |
| `vendas` | BIGINT | Quantidade de vendas (contagem do Mercado Livre). |
| `compradores` | BIGINT | Compradores únicos. |
| `unidades` | BIGINT | Unidades vendidas. |
| `vendas_brutas` | DECIMAL(18,2) | Vendas brutas (arredondadas ao real). |
| `conversao_vendas_pct` | DOUBLE | Visitas em vendas, em pontos percentuais. |
| `conversao_compradores_pct` | DOUBLE | Visitas em compradores, em pontos percentuais. |
| `participacao_pct` | DOUBLE | Participação nas vendas, em pontos percentuais. |
| `opinioes_total` | BIGINT | Total de opiniões. |
| `opinioes_boas` | BIGINT | Opiniões boas. |
| `opinioes_ruins` | BIGINT | Opiniões ruins. |

### `conta_dia` — Visitas e vendas da conta por dia

- Grão: um dia. Fonte: Desempenho dos produtos, por dia (Métricas › Exportar).
- O dia da exportação vem incompleto (parcial = true).
- Coluna de data: `data` (acrescenta `semana`, segunda-feira, e `mes`, primeiro dia do mês).

| Coluna | Tipo | Descrição |
|---|---|---|
| `data` | DATE | Dia. |
| `parcial` | BOOLEAN | Dia da exportação, ainda incompleto. |
| `visitas_unicas` | BIGINT | Visitas únicas. |
| `visitas_total` | BIGINT | Total de visitas. |
| `curtidas` | BIGINT | Curtidas. |
| `visitantes_intencao` | BIGINT | Visitantes com intenção de compra. |
| `unidades_intencao` | BIGINT | Unidades com intenção de compra. |
| `qtd_intencao` | BIGINT | Quantidade de intenções de compra. |
| `valor_intencao` | DECIMAL(18,2) | Valor bruto das intenções de compra. |
| `vendas` | BIGINT | Quantidade de vendas (contagem do Mercado Livre). |
| `compradores` | BIGINT | Compradores únicos. |
| `unidades` | BIGINT | Unidades vendidas. |
| `vendas_brutas` | DECIMAL(18,2) | Vendas brutas do dia. |
| `semana` | DATE | Segunda-feira da semana de data. |
| `mes` | DATE | Primeiro dia do mês de data. |

### `conta_mes` — Visitas e vendas da conta por mês

- Grão: um mês. Fonte: Desempenho dos produtos, por mês (Métricas › Exportar).
- Sem unidades nem vendas brutas: o relatório mensal não as traz (ficam NULL).
- Coluna de data: `mes`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `mes` | DATE | Primeiro dia do mês. |
| `parcial` | BOOLEAN | Mês que contém o dia da exportação. |
| `visitas_unicas` | BIGINT | Visitas únicas. |
| `visitas_total` | BIGINT | Total de visitas. |
| `curtidas` | BIGINT | Curtidas. |
| `visitantes_intencao` | BIGINT | Visitantes com intenção de compra. |
| `qtd_intencao` | BIGINT | Quantidade de intenções de compra. |
| `vendas` | BIGINT | Quantidade de vendas (contagem do Mercado Livre). |
| `compradores` | BIGINT | Compradores únicos. |

### `negocio_mes` — Evolução do negócio por mês

- Grão: um mês. Fonte: Evolução do negócio (Métricas › Evolução do negócio).
- Compradores novos × recorrentes, recompra, visitas, vendas e conversão do mês. Valor por comprador = vendas_brutas ÷ compradores_unicos.
- Coluna de data: `mes`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `mes` | DATE | Primeiro dia do mês. |
| `parcial` | BOOLEAN | Mês incompleto no período do relatório. |
| `visitas` | BIGINT | Visitas únicas. |
| `compradores_unicos` | BIGINT | Compradores únicos no mês. |
| `compradores_novos` | BIGINT | Compradores sem compra nos 12 meses anteriores. |
| `compradores_recorrentes` | BIGINT | Compradores que já tinham comprado e voltaram. |
| `recompra_pct` | DOUBLE | Recorrentes ÷ únicos, recalculado (o arquivo arredonda a 2 casas). |
| `vendas` | BIGINT | Quantidade de vendas. |
| `unidades` | BIGINT | Unidades vendidas. |
| `vendas_brutas` | DECIMAL(18,2) | Vendas brutas. |
| `conversao_pct` | DOUBLE | Vendas ÷ visitas, em pontos percentuais. |
| `ticket_medio` | DECIMAL(18,2) | Valor médio por venda. |
| `preco_medio_unidade` | DECIMAL(18,2) | Preço médio por unidade. |
| `cancelamentos_qtd` | BIGINT | Vendas canceladas. |
| `cancelamentos_valor` | DECIMAL(18,2) | Valor cancelado. |
| `devolucoes_qtd` | BIGINT | Vendas devolvidas. |
| `devolucoes_valor` | DECIMAL(18,2) | Valor devolvido. |

### `negocio_faixa_preco` — Vendas por faixa de preço

- Grão: uma faixa de preço no período do relatório. Fonte: Evolução do negócio › Vendas por faixa de preço.
- Compradores por faixa somam mais que os compradores únicos (o mesmo comprador compra em várias faixas): não use a soma como total.
- Coluna de data: `periodo_fim`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `periodo_inicio` | DATE | Primeiro dia do período. |
| `periodo_fim` | DATE | Último dia do período. |
| `faixa` | VARCHAR | Faixa de preço, como o Mercado Livre escreve. |
| `compradores` | BIGINT | Compradores únicos na faixa. |
| `compradores_pct` | DOUBLE | % de compradores, em pontos percentuais. |
| `vendas_brutas` | DECIMAL(18,2) | Vendas brutas da faixa. |
| `conversao_pct` | DOUBLE | Conversão da faixa, em pontos percentuais. |

### `negocio_tipo_comprador` — Vendas por tipo de comprador

- Grão: um tipo de comprador no período do relatório. Fonte: Evolução do negócio › Vendas por tipo de comprador.
- Novos × frequentes no período todo.
- Coluna de data: `periodo_fim`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `periodo_inicio` | DATE | Primeiro dia do período. |
| `periodo_fim` | DATE | Último dia do período. |
| `tipo` | VARCHAR | Novos ou Frequentes. |
| `compradores` | BIGINT | Compradores. |
| `compradores_pct` | DOUBLE | % de compradores, em pontos percentuais. |
| `vendas_brutas` | DECIMAL(18,2) | Vendas brutas. |
| `participacao_vendas_pct` | DOUBLE | Participação nas vendas, em pontos percentuais. |
| `conversao_pct` | DOUBLE | Conversão do tipo, em pontos percentuais. |

## Modelo dimensional (constelação de fatos)

Base: Aula 12 e notebooks Olist e Flags em `docs/references/icd-bi-guide.md`. As tabelas acima são **fatos**, cada uma no grão do relatório de origem. As três **dimensões** abaixo descrevem o contexto que os fatos compartilham e são remontadas a cada versão dos dados (`backend/app/analytics/lab_dimensions.py`), a partir das mesmas colunas convertidas dos fatos: nada é digitado nem inventado.

### Matriz de barramento (qual fato liga a qual dimensão)

| Fato | `dim_data` (por) | `dim_anuncio` (`anuncio_num`) | `dim_campanha` (`campanha`) |
|---|---|---|---|
| `vendas_itens` | `data`, `semana`, `mes` | sim | — |
| `ads_campanha_semana` | período `semana_inicio`–`semana_fim` | — | sim |
| `ads_campanha_espaco_semana` | período `semana_inicio`–`semana_fim` | — | sim |
| `ads_anuncio_periodo` | período `periodo_inicio`–`periodo_fim` | sim | sim |
| `anuncios_desempenho` | período `periodo_inicio`–`periodo_fim` | sim | — |
| `conta_dia` | `data`, `semana`, `mes` | — | — |
| `conta_mes`, `negocio_mes` | `mes` | — | — |
| `negocio_faixa_preco`, `negocio_tipo_comprador` | período `periodo_inicio`–`periodo_fim` | — | — |

Fato com período (semana ou intervalo) não é repartido por dia: junte pelo período inteiro ou agregue o outro lado no mesmo período.

### Regras

- **Uma linha por chave** em cada dimensão (conferida em teste e na consulta pronta `modelo_chaves_unicas`). Juntar fato e dimensão pela chave não multiplica linhas.
- **Último valor visto (tipo 1).** Título, SKU, tipo de anúncio, campanha do anúncio, status, orçamento e ROAS objetivo são o valor mais recente; a dimensão não guarda histórico. Para a evolução no tempo, use a coluna do próprio fato.
- **Desempate fixo.** Mesma data: título do desempenho antes do Ads e do Ads antes das vendas; configuração do relatório semanal de campanha antes do relatório por espaço; depois, ordem alfabética. A mesma base gera sempre a mesma dimensão.
- **Presença não é prova de ausência.** `em_vendas = false` diz que o anúncio não está no relatório de vendas importado, não que ele não vendeu: pode ser período fora da exportação. O mesmo vale para `com_venda_importada` e os campos `coberto_…` de `dim_data`.
- **Sem chave, sem membro.** Linha de fato sem código no formato de anúncio não entra em `dim_anuncio`; continua no fato e aparece em `modelo_linhas_sem_anuncio`.
- **Calendário limitado** a 3.660 dias terminando no dia mais recente: uma data absurda num relatório não cria milhões de linhas.

### Papel de cada coluna na agregação (`aggregation`)

| Valor | Significa | Exemplos |
|---|---|---|
| `chave` | Identifica a linha e liga tabelas | `anuncio_num`, `pedido`, `campanha`, `dim_data.data` |
| `data` | Eixo de tempo | `data`, `semana`, `mes`, `periodo_fim` |
| `atributo` | Descreve; agrupe ou filtre, não some | `status`, `tipo_anuncio`, `dias`, números das dimensões (`ano`, `skus`) |
| `soma` | Medida aditiva entre linhas do mesmo grão | `valor_linha`, `gasto`, `cliques`, `visitas_total` |
| `nao_somar` | Razão, média, configuração ou contagem distinta: recalcule a partir das somas | `roas`, `acos_pct`, `ticket_medio`, `orcamento_diario`, `visitas_unicas`, `compradores` |

A tela marca `chave`, `soma` e `não somar` ao lado do tipo da coluna.

### `dim_data` — Calendário

- Grão: um dia. Do primeiro ao último dia que algum fato cobre (datas de venda e de conta, períodos de Ads e de desempenho, meses inteiros dos relatórios mensais).

| Coluna | Tipo | Descrição |
|---|---|---|
| `data` | DATE | Dia (chave). |
| `ano`, `trimestre`, `mes_num`, `dia` | BIGINT | Ano civil, trimestre (1–4), mês (1–12), dia do mês. |
| `nome_mes`, `nome_dia` | VARCHAR | Nome do mês e do dia da semana. |
| `mes`, `semana` | DATE | Primeiro dia do mês e segunda-feira da semana, iguais às colunas `mes` e `semana` dos fatos. |
| `ano_iso`, `semana_iso` | BIGINT | Ano e número da semana ISO. |
| `dia_semana` | BIGINT | 1 = segunda-feira … 7 = domingo (ISO). |
| `fim_de_semana` | BOOLEAN | Sábado ou domingo. |
| `com_venda_importada`, `com_conta_dia` | BOOLEAN | Há item de venda / linha de `conta_dia` nesta data. |
| `coberto_ads_campanha`, `coberto_ads_anuncio`, `coberto_desempenho` | BOOLEAN | O dia está dentro de um período publicado do relatório correspondente. |

### `dim_anuncio` — Anúncios

- Grão: um anúncio (`anuncio_num`). Fontes: `vendas_itens`, `ads_anuncio_periodo`, `anuncios_desempenho`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `anuncio_num` | VARCHAR | Chave, a mesma dos fatos. |
| `titulo` | VARCHAR | Título mais recente (rótulo; nunca chave de junção). |
| `sku`, `skus` | VARCHAR, BIGINT | SKU só quando há um único; `skus` conta os diferentes (variações). |
| `tipo_anuncio` | VARCHAR | classic ou premium, na venda mais recente. |
| `campanha`, `campanhas` | VARCHAR, BIGINT | Campanha do período de Ads mais recente (rótulo do momento) e quantas o anúncio teve. |
| `em_vendas`, `em_ads`, `em_desempenho`, `fontes` | BOOLEAN, BIGINT | Em quais dos três relatórios aparece. |
| `primeira_venda`, `ultima_venda` | DATE | Primeira e última venda importada. |
| `ultimo_periodo_ads`, `ultimo_periodo_desempenho` | DATE | Fim do período mais recente em que aparece. |
| `ativo` | BOOLEAN | Ativo no período de desempenho mais recente (alguma variação ativa); vazio se não aparece lá. |

### `dim_campanha` — Campanhas

- Grão: uma campanha (nome como a exportação escreve). Fontes: `ads_campanha_semana`, `ads_campanha_espaco_semana`, `ads_anuncio_periodo`.

| Coluna | Tipo | Descrição |
|---|---|---|
| `campanha` | VARCHAR | Chave. |
| `status`, `orcamento_diario`, `roas_objetivo` | VARCHAR, DECIMAL(18,2), DOUBLE | Da linha mais recente; vazio nessa linha fica vazio (campanha só no relatório por anúncio não tem configuração). |
| `primeira_data`, `ultima_data` | DATE | Primeiro e último dia em que aparece em algum relatório de Ads. |
| `semanas`, `anuncios` | BIGINT | Semanas no relatório semanal e anúncios diferentes no relatório por anúncio. |
| `em_relatorio_semanal`, `em_relatorio_espaco`, `em_relatorio_anuncio` | BOOLEAN | Em quais relatórios aparece. |

## Consultas prontas

| Grupo | Consulta | Pergunta |
|---|---|---|
| Vendas | Faturamento por semana (`vendas_semana`) | Como o faturamento bruto, os pedidos e o ticket evoluem semana a semana? |
| Vendas | Faturamento por mês (`vendas_mes`) | Qual o faturamento, a tarifa e o frete como parte da venda, mês a mês? |
| Vendas | Faturamento médio por dia da semana (`vendas_dia_da_semana`) | Em quais dias da semana a loja vende mais? |
| Vendas | Pedidos por status (`vendas_status`) | Quanto do faturamento bruto foi cancelado, devolvido ou ainda não entregue? |
| Vendas | 20 produtos que mais faturam (`vendas_top_skus`) | Quais SKUs concentram o faturamento e quanto vai em tarifa e frete? |
| Ads | Ads por semana: gasto, receita atribuída, ROAS e ACOS (`ads_semana`) | O retorno dos anúncios está melhorando ou piorando semana a semana? |
| Ads | Campanhas contra o ROAS objetivo (`ads_campanhas_roas`) | Quais campanhas ficam abaixo do ROAS que você definiu como objetivo? |
| Ads | Onde o gasto perde impressão: orçamento ou classificação (`ads_gargalo`) | O gargalo é verba ou posição do anúncio? |
| Anúncios | Anúncios com visita e sem venda (`anuncios_visita_sem_venda`) | Quais anúncios recebem tráfego e não vendem? |
| Anúncios | Conversão por qualidade do anúncio (`anuncios_conversao`) | Anúncios de qualidade diferente convertem diferente? |
| Ads | Gasto de Ads e vendas por anúncio, no mesmo período (`ads_x_vendas_anuncio`) | Os anúncios em que mais se gasta são os que mais vendem? |
| Ads | Anúncios com gasto de Ads e nenhuma venda no período (`ads_gasto_sem_venda`) | Onde o dinheiro de Ads saiu sem vender nada? |
| Negócio | Visitas, vendas e conversão da conta por semana (`conta_semana`) | O tráfego e a conversão da conta estão estáveis? |
| Negócio | Funil mensal: visitas, compradores, vendas e conversão (`negocio_funil_mes`) | O volume caiu porque entra menos gente ou porque converte menos? |
| Negócio | Compradores novos × recorrentes e recompra (`negocio_recompra`) | Os clientes voltam a comprar? |
| Negócio | Vendas e conversão por faixa de preço (`negocio_faixa_preco`) | Em quais faixas de preço a loja converte e fatura mais? |
| Modelo de dados | Em quais relatórios cada anúncio aparece (`modelo_anuncios_por_fonte`) | Quantos anúncios aparecem em vendas, em Ads e no desempenho, e quantos só em um deles? |
| Modelo de dados | Linhas sem código de anúncio reconhecido (`modelo_linhas_sem_anuncio`) | Quantas linhas de cada relatório ficam fora do cruzamento por anúncio? |
| Modelo de dados | Dias com dado por fonte, mês a mês (`modelo_calendario_cobertura`) | Em quais dias de cada mês há vendas, visitas e Ads publicados? |
| Modelo de dados | Conferência: uma linha por chave em cada dimensão (`modelo_chaves_unicas`) | Cada dimensão tem exatamente uma linha por chave? |

Cada uma roda também com as tabelas vazias (devolve zero linhas) e é testada contra dados sintéticos em `tests/test_lab_queries.py`; as de modelo de dados também em `tests/test_lab_dimensions.py`.

## Fora do escopo desta entrega

- Classificação, regressão e previsão com modelos. Entram em entrega própria, com baseline, validação temporal (walk-forward), incerteza e `insufficient_history` (`AGENTS.md` §6.1). O Laboratório entrega a base para isso: SQL para montar a tabela de exemplos, perfil para ver amostra, ausentes e relações antes de modelar.
- Histórico de atributos nas dimensões (tipo 2: título, SKU ou campanha com vigência) e camada Gold persistida. As dimensões de hoje são derivadas em memória a cada versão dos dados.
