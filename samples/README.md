# samples/ — amostras reais anonimizadas das planilhas do Mercado Livre

Esta pasta alimenta o contexto do OpenCode antes de implementar qualquer parser.
Os arquivos de dados **não são versionados** (ver `.gitignore`); apenas este README.

## Regras

1. **10–20 linhas por relatório** — o suficiente para ensinar o cabeçalho e os tipos.
2. **Anonimizar**: troque nomes, e-mails, telefones, endereços, documentos e IDs de pedido por valores fictícios; mantenha o **formato** (datas, moeda, delimitador).
3. **Não traduzir nem renomear colunas** — o parser precisa aprender o cabeçalho real.
4. Um arquivo por relatório e por formato. Nome sugerido: `<relatorio>_<AAAA-MM>.<ext>`.
5. Para XLSX com várias abas/Tabelas, registrar abaixo qual aba/Tabela usar.
6. Nunca colocar dados reais de compradores, chaves de API, tokens ou dados bancários.
7. Estes arquivos são entrada não confiável: o pipeline limita tamanho/linhas e não executa fórmulas/macros.
8. `samples/real/` guarda exports reais **não anonimizados** para validação local. Também é ignorado pelo Git; nunca versionar, nunca enviar a serviço externo. O importador lê o arquivo em modo somente leitura.

## Inventário (preencher conforme os exports reais)

| Arquivo | Relatório de origem (Seller Center) | Período | Aba/Tabela (XLSX) | Delimitador | Codificação | Formato numérico | O que foi anonimizado |
|---|---|---|---|---|---|---|---|
| `vendas_AAAA-MM.csv` | Vendas / pedidos | | — | | | `1.234,56`? | ids, nomes |
| `product_ads_AAAA-MM.csv` | Product Ads / campanhas | | | | | | ids de campanha |
| `estoque_full_AAAA-MM.csv` | Estoque Full | | | | | | SKUs? |
| `tarifas_ml_AAAA.xlsx` | Tabela de tarifas (site/modalidade) | | | — | — | | — |
| `custos_sku.csv` | Planilha própria de CMV | | | | | | nomes de fornecedor |

## Para o agente (OpenCode)

- Leia este README e a amostra correspondente **antes** de propor colunas ou mapeamentos.
- Registre o contrato em `docs/contracts/<dataset>.md` com grão, chave, aliases, nulos e reconciliação.
- Se a amostra não cobrir um caso (devolução, cancelamento, frete grátis, tarifa fixa), diga que o caso é indeterminado — não invente.
- Siga o playbook: `docs/OPENCODE_PLAYBOOK.md`.
