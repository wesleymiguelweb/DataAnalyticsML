# ADR 0019 — Não guardar informação obsoleta

- Status: aceito
- Data: 2026-12-10
- Substitui, em parte: a regra "reverter o lote traz a versão anterior de volta" (contratos de `ml_listing_performance`,
  `ml_campaign_summary` e `_facts_sql`) e a limitação "lote antigo não é revertido" da ADR 0018.

## Contexto

No uso diário, o vendedor reexporta as mesmas janelas (diário, semanal, 30/60/90 dias). Cada reexportação repete dias e
semanas já publicados. A regra até aqui era guardar todas as versões e, na leitura, mostrar só a mais recente de cada
chave. Assim, reverter o lote novo trazia a versão anterior de volta.

O vendedor decidiu: **"para o sistema ser otimizado ele não deve guardar informações obsoletas"**.

Medido com as bases reais num banco novo:
- Antes desta decisão, cada rodada de republicação das cinco bases tratadas deixava cerca de **557 linhas mortas**:
  invisíveis nas telas, mas lidas, indexadas e copiadas em toda consulta.
- Corrigir a data de uma base tratada criava um lote novo e deixava o lote do período errado ativo até alguém revertê-lo
  (limitação registrada na ADR 0018).
- Reverter um lote só trocava o status; os fatos ficavam no banco.

## Decisão

**O que sai do banco**

| Situação | O que acontece |
|---|---|
| Lote novo traz uma chave que um lote anterior já tinha | A linha do lote anterior é apagada. Vence o lote publicado por último, a mesma regra da leitura. |
| O mesmo arquivo (mesmo hash) é publicado de novo, com data corrigida ou leitor novo | O lote anterior inteiro vira `superseded` e os dados dele são apagados. |
| Lote revertido | Fatos, quarentena e linhas de Ads do lote são apagados; o status vira `rolled_back`. |

**O que fica**

- **O registro do lote**, como manifesto: quem, quando, arquivo, hash, período, avisos, e quantas linhas saíram e por
  quê (`facts_replaced`, `replaced_by`, `purged`, `superseded_by`). O período do lote continua dizendo que dias foram
  cobertos, mesmo com zero fatos.
- **Histórico de dias e períodos diferentes.** Dia 05 e dia 06 não são versões um do outro. O relatório de publicações
  de 01/10–09/12 e o de 27/11–04/12 também não: a chave inclui o período.
- **Capturas de preço de dias diferentes**, porque formam o histórico de preço. Só a recaptura do mesmo dia substitui.
- **Entradas manuais**, que são append-only por regra do AGENTS.md. Esta decisão não toca nelas.
- **Os arquivos originais do vendedor**, inclusive as cópias em `processados/` da caixa de entrada. O sistema não
  apaga arquivo do usuário.

**Como é feito**

- Tudo roda dentro da mesma transação da publicação ou da reversão. Se a publicação falha, nada é apagado.
- **Só linhas de outros lotes são apagadas.** Duas linhas de mesma chave dentro do mesmo arquivo não são versões uma da
  outra. O leitor do arquivo decide o que fazer com elas: somar, juntar ou recusar com motivo. Se ainda assim chegarem
  ao banco, nenhuma é apagada e o manifesto registra `duplicate_keys_in_batch`.
- **Dia incompleto não derruba dia completo:**
  - O dia (ou mês) da exportação, que é incompleto, continua não substituindo uma versão completa já publicada.
  - A versão do **mesmo arquivo** publicada antes não conta como "completa", porque ela sai na publicação. Isso evita
    que corrigir a data de uma base tratada faça o dia da exportação sumir.
- **Espaço em disco.** Depois de apagar, o arquivo SQLite é compactado (`VACUUM`) quando o espaço livre passa de 25% do
  arquivo e de 1 MB. Abaixo disso, o espaço é reaproveitado pelas próximas importações.

## Defeito encontrado ao aplicar a decisão

O relatório de campanhas por espaço de publicidade lista às vezes a mesma campanha × semana × espaço em duas linhas
seguidas. Uma tem gasto e a outra é zerada, e nenhuma coluna diferencia as duas. No arquivo real isso acontece em 10
combinações.

A leitura antiga ficava com a última linha do arquivo, a zerada. Com o código anterior, as telas de campanha por espaço
(controle de CPC, rotina, indicadores semanais, laboratório) mostravam **R$ 14.154,52** de investimento, contra
**R$ 14.861,43** no arquivo. Faltavam **R$ 706,91** (4,8%). A limpeza desta ADR tornaria essa perda física.

Correção (leitor `ml_campanhas_por_espaco/v3`):
- As linhas de mesma chave no mesmo arquivo são **somadas** nas medidas aditivas: impressões, cliques, vendas,
  investimento e receita.
- A linha que fica guarda `merged_rows` com as linhas de origem.
- A prévia avisa quantas combinações foram somadas e quanto investimento havia nelas.
- Total lido = total do arquivo (R$ 14.861,43).

Como a versão do leitor mudou, a identidade do lote também mudou. Basta importar o mesmo arquivo de novo: o lote v2 é
aposentado e substituído pelo v3.

Os outros leitores foram conferidos com as bases reais e não têm repetição de chave dentro do arquivo:
- **Campanhas (resumo):** recusa linha repetida com motivo.
- **Publicações:** junta as variações.
- **Preços:** recusa a repetição com o número da linha.
- **Tráfego e evolução:** um dia ou mês por linha.

## Percentual como número (complemento da ADR 0018)

O vendedor converte percentuais em número na base tratada. O efeito em indicadores é nulo: conversão, CTR, CVR, ACOS e
participação são recalculados a partir dos componentes somados. Os percentuais do arquivo só ficam guardados como
origem nas colunas `share_pct`, `conversion_sales_pct` e `conversion_buyers_pct` do desempenho das publicações.

Para essas colunas, a escala de um número sem formato `%` é decidida por evidência da própria linha:
- **conversão em vendas:** vendas ÷ visitas × 100;
- **conversão em compradores:** compradores ÷ visitas × 100;
- **participação:** vendas brutas ÷ total do arquivo × 100.

As regras de leitura:
- Se a escala de fração é comprovada, o valor é multiplicado por 100 e a prévia avisa em quantas linhas foi comprovada.
- Se nada comprova a escala, o valor é descartado (`null`) com aviso, em vez de adivinhado.
- Zero é zero em qualquer escala.

## Consequências

- **Reverter não desfaz uma substituição.** Se o lote novo estiver errado, reverter apaga o lote novo, mas a versão
  anterior já foi apagada na publicação. Os dias que só o lote novo cobria ficam sem dado até um arquivo certo ser
  publicado. O registro do lote antigo continua lá, com `replaced_by`. Na prática, o original do Mercado Livre continua
  com o vendedor e pode ser importado de novo.
- **Lotes ativos com zero fatos** passam a existir: são os que foram totalmente substituídos. Eles continuam contando
  para cobertura e auditoria.
- **Teste de regressão:** `tests/test_obsolete_data.py` cobre:
  - reexportação com dias sobrepostos;
  - mesmo arquivo com data corrigida;
  - reversão;
  - Ads mais longo substituindo o mais curto;
  - histórico de preço por dia;
  - compactação;
  - repetição dentro do lote;
  - dia da exportação na republicação.

  `tests/test_cpc_control.py` cobre as linhas repetidas do relatório por espaço.
- **Bases reais (só agregados):**
  - O banco novo, com os arquivos crus, tem 661 linhas de campanha por espaço com R$ 14.861,43 e 6.404 linhas de
    publicações com R$ 548.358,94 em vendas brutas.
  - Republicar as cinco bases tratadas três vezes deixa os mesmos números e as mesmas contagens.
  - O arquivo do banco passou de 15.520 KB para 15.884 KB, porque crescem só os registros de lote. Antes desta decisão,
    seriam cerca de 1.700 linhas mortas.

## Em aberto

- **Retenção por idade não foi implementada.** Dados antigos de dias diferentes não são obsoletos: são histórico. As
  análises de 90 dias com comparação ao período anterior precisam de pelo menos 180 dias, e sazonalidade anual precisa
  de 13 meses. Apagar por idade é decisão do vendedor, não do sistema.
- **Cópias em `processados/`** continuam no disco. São os originais do vendedor; apagar é decisão dele.
