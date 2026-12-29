# Qualidade dos dados (`/api/v1/data/quality`)

Tela: **Dados › Qualidade dos dados**. Código: `server/dataQuality.ts`. Só mede: nada é corrigido nem preenchido.
Vale para tudo o que está importado, sem depender do período escolhido no topo.

- **Caminho do arquivo:** arquivos, colunas mapeadas, linhas aproveitadas, regras aplicadas e cruzamentos.
- **Por base:** período, dias sem linha, atraso contra a base mais recente, quarentena e quanto cada coluna vem preenchida.
  De coluna pessoal guarda-se só a quantidade, nunca nome ou valor. Arquivo importado antes desta versão não tem a lista de colunas.
- **Cobertura:** % dos dias de cada mês em cada base. Mês aberto é medido até o último dia que alguma base alcança.

| Cruzamento | Com ressalva | Não fecha |
|---|---|---|
| Vendas sem valor; itens repetidos | 1 ou mais | — |
| Receita sem SKU | 1% | 10% |
| Desconto que a planilha não detalha | 0,5% da receita | 3% |
| Vendas sem a marca de origem | alguma | todas |
| Receita dos Ads × vendas marcadas | 3% | 10% |
| Receita dos Ads em anúncio achado nas vendas | abaixo de 95% | abaixo de 80% |
| Gasto de Ads entre relatórios, nos dias em comum | 2% | 10% |
| Vendas brutas × desempenho da conta | 3% | 10% |

Os limites são convenção do app. Cruzamento de base não importada não aparece: ausência não é erro.
"Fecha" quer dizer que as bases concordam, não que o dado de origem está certo.
