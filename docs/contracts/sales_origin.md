# Origem das vendas (`/api/v1/sales/origin`)

Tela: **Produtos › Origem das vendas**. Código: `server/salesOrigin.ts`.

| Termo | Definição | De onde sai |
|---|---|---|
| Por publicidade | venda marcada "Sim" em "Venda por publicidade" | planilha de vendas, venda a venda |
| Orgânica | venda sem a marca, quando a coluna existe | planilha de vendas |
| Direta | comprou o produto do anúncio clicado, no mesmo anúncio ou em outro anúncio do mesmo produto | relatório Vendas por publicidade |
| Indireta | clicou em um produto e comprou outro da loja | relatório Vendas por publicidade |

Direta e indireta são partes da venda por publicidade; não existem para a orgânica.

## Regras

1. Receita por origem usa só vendas válidas. Cancelada e devolvida aparecem como perda da origem delas.
2. Orgânica **não** é "total − receita dos Ads": o que os Ads declaram inclui vendas canceladas depois.
3. Sem a coluna em alguma venda do período, a origem fica `unavailable`. Coluna ausente não é "tudo orgânico".
4. **Par direto:** o mesmo anúncio, ou o conjunto de pares que fecha com a receita direta declarada em Anúncios
   patrocinados. Sem esse relatório, vale o título idêntico entre os dois anúncios. É a única regra do app que olha
   título, e ela só classifica o par: nunca junta vendas nem custos.
5. A planilha marca Ads, mas não diz se foi direta. A venda recebe a proporção declarada para o anúncio vendido no
   período do arquivo; `exact_pct` é a parte do valor que não precisou de proporção. Anúncio fora do relatório fica em `unknown`.
6. Mês só mostra direta e indireta se o relatório cobre todas as vendas por Ads dele.
7. ACOS e ROAS "que ficou" = gasto ÷ vendas marcadas ainda válidas, nos dias com relatório de Ads.

## Leitura por anúncio (`/sales/origin/products`)

`perde`: gasto maior que a margem da venda por Ads (exige custo) · `depende`: Ads ≥ 70% · `sozinho`: orgânica ≥ 70% com
gasto · `testar`: orgânica ≥ 70% sem gasto · `pouco`: menos de 5 vendas · `equilibrado`: o resto. Os cortes de 70% e 5
vendas são convenção do app, não regra do Mercado Livre.

**Limite:** marcada como publicidade não quer dizer causada por ela. Só um teste com pausa mede o efeito.
