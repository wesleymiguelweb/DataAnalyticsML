# ADR 0016 — Evolução da conta a partir do relatório agregado do Mercado Livre

- Status: aceito
- Data: 2026-12-10

## Contexto

A planilha de vendas importada continua sendo um recorte: o arquivo reenviado em 10/12 é idêntico ao de 09/12 (mesmo
sha256) e soma 1,3% do faturamento que o próprio Mercado Livre registra. Pela ADR 0015, sem vendas completas a História,
a DRE, as comparações e a projeção ficam indisponíveis. A tela ficava correta, mas sem resposta para o vendedor.

O relatório "Métricas do desempenho dos seus produtos", exportado por mês, traz agora unidades vendidas e vendas brutas
de 01/01 a 30/11/2026. A linha de totais fecha com a soma dos meses. Ele mostra a curva da conta sem depender da planilha
de vendas: pico em jun/26 (R$ 378.154,74) e out/26 44,1% abaixo dele.

Há três problemas no arquivo:

- O último dia do período é o dia da exportação. Isso é confirmado pelo `docProps` do xlsx (30/11, 14h13 UTC), então
  novembro está incompleto.
- A coluna de vendas brutas vem rotulada como ARS, mas os valores são em reais.
- A métrica de intenção de compra muda de definição a partir de set/26. Em out/26 e nov/26 há menos visitantes com
  intenção do que compradores únicos, o que não pode ser comportamento.

## Decisão

1. `backend/app/analytics/account_trend.py` monta a série mensal da conta:
   - Usa o mês do relatório mensal quando ele está completo.
   - Sem isso, usa a soma do relatório diário quando todos os dias do mês estão completos.
   - Sem nenhum dos dois, usa a versão incompleta, marcada e com o motivo.

   O endpoint é `GET /api/v1/analytics/account-trend?base=AAAA-MM&target=AAAA-MM`. A tela é *Como estou › Evolução da
   conta* (`/conta/evolucao`).
2. **Decomposição** da variação das vendas brutas pelo método LMDI-I:
   - Identidade usada: visitas únicas × conversão (vendas ÷ visitas) × unidades por venda × preço médio por unidade.
   - Sem unidades: visitas × conversão × ticket.
   - Os efeitos somam a variação sem resíduo de interação. Sobra só o arredondamento em centavos, mostrado à parte.
   - A decomposição separa contas, não causas. "Preço médio por unidade" mistura preço e mix de produtos.
3. **Mês incompleto vira limite, nunca valor:**
   - Mês mais novo incompleto: a variação é "pelo menos" a mostrada.
   - Mês mais antigo incompleto: a variação é "no máximo" a mostrada.
   - Os dois incompletos: não há comparação.
   - Conversão e decomposição exigem dois meses completos.
4. **Quebra da série de intenção:**
   - A série quebra no primeiro mês em que a razão intenção ÷ compradores cai abaixo de 75% da mediana dos meses
     anteriores (mínimo de 3) e não volta.
   - Desse mês em diante, a intenção é declarada não comparável.
   - Meses com intenção abaixo dos compradores são avisados já na importação.
5. **Ads por mês:**
   - Só existe quando relatórios de Ads somam todos os dias do mês sem cruzar a virada. Um relatório que cruza meses
     marca os dois como `crosses_month` e não é rateado por dia.
   - A métrica nova chama-se **TACOS sobre vendas brutas** (`tacos_gross_account`): gasto ÷ vendas brutas do ML.
   - Ela não substitui o TACOS do catálogo, que usa receita líquida da planilha de vendas. As duas aparecem com nomes
     distintos.
   - Com o mês de vendas brutas incompleto, o valor é um teto.
6. **Referência mensal na completude (ADR 0015):**
   - A soma da planilha de vendas também é conferida contra as vendas brutas mensais do ML, em todo mês completo que a
     planilha toca.
   - Abaixo de 90%, o período é recorte.
   - Percentuais abaixo de 1% saem com duas casas (0,04%, não 0,0%).
7. **A História usa o relatório da conta** quando a planilha de vendas não cobre o mês:
   - Ela troca a manchete indisponível pela leitura do relatório da conta, com a fonte escrita.
   - Lucro, produtos, DRE e TACOS sobre receita líquida continuam indisponíveis.
   - Sem vendas e com relatório da conta importado, o estado vazio leva à Evolução da conta.

## Consequências

- O vendedor tem resposta para "a conta cresce ou encolhe, e por quê" mesmo sem a planilha de vendas completa. O preço
  disso é tratar "vendas brutas" do ML, que incluem canceladas e devolvidas, sem confundi-las com receita líquida.
- O limiar de 75% para a quebra da intenção e a tolerância de 90% da completude são premissas. Elas estão em
  `INTENT_BREAK_FACTOR` e em `MIN_REFERENCE_PCT`.
- Com 11 meses de histórico não há ano contra ano nem previsão. A tela não sugere nenhum dos dois.
- Preço e mix não se separam no nível da conta: o relatório de desempenho das publicações é um total do período, não uma
  série mensal por anúncio.
- Catálogo semântico 1.5.0: `account_gross_sales_ml`, `account_conversion_ml`, `account_price_per_unit_ml`,
  `tacos_gross_account`, `account_gross_change_effect`.
- Testes: `tests/test_account_trend.py` (inclui propriedade Hypothesis: efeitos + arredondamento = variação),
  `tests/test_ml_traffic_report.py`, `tests/test_sales_completeness.py`, `tests/test_story.py`,
  `src/features/trend/AccountTrendView.test.tsx`, `src/features/story/StoryView.test.tsx`.
