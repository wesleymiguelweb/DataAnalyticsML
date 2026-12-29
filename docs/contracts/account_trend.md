# Evolução da conta

`GET /api/v1/analytics/account-trend?base=AAAA-MM&target=AAAA-MM` (`server/accountTrend.ts`; decisão em ADR 0016).
Grão: conta no mês. Fonte: Desempenho dos produtos; sem ele, a planilha de Vendas (sem visitas nem conversão).

- **Decomposição (LMDI-I):** vendas brutas = visitas × conversão × unidades por venda × preço médio. Os efeitos somam a variação;
  o resto de centavos vai em `rounding`. Separa contas, não prova causa.
- **Sem escolha,** compara os dois últimos meses completos. `target` sem `base` usa o mês anterior.
- **Mês em aberto:** `basis: "dia"`. Totais viram média por dia; razões não mudam. `bound` diz para que lado o total ainda anda.
- Linha do mês vale mais que a soma dos dias: as duas juntas contariam a venda duas vezes.

## Ads no mês

| Campo | Regra |
|---|---|
| `status` | `complete` se há Ads em todos os dias com venda no mês; `incomplete`; `crosses_month` se o relatório cruza a virada |
| `tacos_gross`, `ads_share_pct` | sobre vendas brutas, só em `complete` |
| `cost_per_order` | gasto ÷ pedidos atribuídos, nos mesmos dias |
| `cost_per_new_buyer` | gasto ÷ **todos** os compradores novos da loja (Evolução do negócio), só em `complete` |

`cost_per_new_buyer` é piso, não o CAC dos anúncios: conta também quem compraria sem Ads. Não existe por campanha, porque o Mercado
Livre não informa de qual campanha veio o comprador novo.
