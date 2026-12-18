# ADR 0030 — Relatórios de período longo: leitura completa, conferência exata e comparação com o ano anterior

- **Status:** aceita
- **Data:** 2026-12-17
- **Contexto:** `backend/app/imports/xlsx_tables.py`, `backend/app/imports/ml_traffic_report.py`,
  `backend/app/imports/ml_listing_performance_report.py`, `backend/app/analytics/sales_completeness.py`,
  `backend/app/analytics/business_intelligence.py`, `backend/app/analytics/source_reconciliation.py`,
  `src/features/intelligence/BusinessIntelligenceView.tsx`. Complementa a ADR 0015 (completude das vendas) e a
  ADR 0024 (inteligência comercial e conferência de fontes).

## Problema

O vendedor exportou três relatórios do ano até a data (01/01 a 17/12/2026): *Desempenho dos produtos* por mês,
*Desempenho das publicações* e *Evolução do negócio*, esperando "comparar o período atual com o ano anterior". A
publicação foi simulada numa cópia da base antes de tocar a base real, e mostrou seis problemas:

1. **Colunas cortadas na leitura.** A aba do *Desempenho dos produtos* declara a área `A1:J203`, mas os dados vão até
   a coluna N. O modo de leitura em fluxo do openpyxl confia na área declarada: Compradores únicos, Unidades vendidas
   e Vendas brutas sumiam sem erro. Como a versão mais nova de cada mês substitui a anterior (ADR 0019), publicar o
   arquivo **apagaria** as vendas brutas de meses que já as tinham, e a Inteligência comercial ficaria sem nenhum mês
   fechado.
2. **Total por fórmula.** A linha "Valores totais do período" vem como `SUM(B7:B18)` com um valor guardado ("56") que
   não é a soma. A conferência acusava diferença e sugeria que o arquivo tinha sido editado.
3. **Completude de vendas derrubada por um relatório maior.** O *Desempenho das publicações* do ano virava a
   referência (o mais recente), e uma planilha de Vendas de três meses somava uma fração pequena dele. Toda leitura
   que depende de vendas completas (TACOS, resultado após Ads, rotina) ficava indisponível, inclusive nos meses que
   conferiam exatamente com o relatório mensal da conta.
4. **Faixas de preço somadas entre exportações.** Faixas de preço e tipos de comprador têm chave por período; com
   duas exportações de períodos diferentes, a Inteligência comercial e a conferência interna somavam as duas.
5. **Título dado como ausente.** O título do anúncio tem dois nomes possíveis ("Anúncio" e "Publicação"); com um deles
   no arquivo, a prévia dizia que o título faltava.
6. **"Ano anterior" prometido sem o ano anterior.** A regra dizia que a sazonalidade exigia 12 meses fechados para
   comparar cada mês com o mesmo mês de outro ano, e mandava exportar "desde janeiro". Doze meses de um ano só não têm
   nenhum mês do ano anterior: os três arquivos cobrem só 2026.

## Decisão

1. **Leitura sem confiar na área declarada.** Os leitores dos relatórios do Mercado Livre abrem a planilha por
   `xlsx_tables.open_workbook`, que chama `reset_dimensions()` em cada aba (recomendação da documentação do openpyxl
   para áreas declaradas erradas). A linha passa a ter a largura do que traz; os leitores já tratavam coluna além do
   fim da linha como vazia.
2. **Total por fórmula não é conferência.** `xlsx_tables.formula_columns` relê só a linha de totais sem
   `data_only`. Coluna cujo total é fórmula fica fora da comparação (`reconciliation.formula`), com aviso neutro:
   calculada, a soma das próprias linhas confere por construção; sem cálculo, o valor guardado não é o resultado. O
   app continua sem recalcular fórmula (AGENTS §5.12).
3. **Conferência exata primeiro.** A completude compara só no mesmo intervalo: o mês fechado do relatório da conta
   que a planilha de Vendas cobre inteiro, e o período de *Desempenho das publicações* que ela cobre inteiro. Mês que
   a planilha cobre só em parte deixa de ser conferido (somaria menos pela falta dos dias, que o intervalo dos lotes
   já aponta). Sem nenhuma conferência exata, vale o relatório de desempenho mais recente mesmo maior que a planilha
   (`exact = false`): é o que pega o recorte curto do caso original da ADR 0015, e a mensagem diz que a comparação
   não é no mesmo intervalo.
4. **Um período por bloco.** `business_intelligence.latest_period_blocks` escolhe o período mais recente das faixas
   de preço e dos tipos de comprador (no empate, o mais longo). A Inteligência comercial e a conferência interna usam
   só ele; a conferência interna soma só os meses desse período. A nota cita os outros períodos publicados.
5. **Campo ausente por campo, não por nome.** Um campo com dois nomes aceitos só falta se nenhum estiver no arquivo.
6. **Comparação com o ano anterior de verdade.** O bloco `seasonality` da tendência passa a pôr cada mês fechado ao
   lado do mesmo mês do ano anterior (`pairs`), e só existe com os dois meses fechados na base. Sem par, a resposta é
   `insufficient_history`, diz o intervalo que a base tem e manda exportar o ano anterior inteiro. A variação média
   por mês da tendência passa a dividir pelos meses de calendário, não pelo número de pontos: com um buraco na série
   (meses de dois anos), dividir pelos pontos daria a variação de 14 meses como se fossem 5.

## Consequências

- Os três relatórios do ano podem ser publicados sem perder meses: a série mensal ganha os meses de janeiro em diante,
  com vendas brutas, e as leituras que dependiam de vendas completas continuam onde a planilha de Vendas confere.
- A comparação com o ano anterior aparece sozinha quando os meses do ano anterior forem importados (o mesmo relatório,
  com o período do ano anterior); a Evolução da conta já deixa escolher o mesmo mês dos dois anos.
- Uma planilha de Vendas que cobre um mês só em parte não é mais reprovada pela conferência mensal; continua
  incompleta para o mês inteiro pelo intervalo dos lotes.
- Ficou fora desta decisão: os cancelados e devolvidos da *Evolução do negócio* vêm zerados em todos os meses das
  exportações conhecidas, enquanto a planilha de Vendas tem cancelamentos. Tratar esse zero como ausência exige
  decisão própria.

  *Adendo (18/12/2026):* o zero não virou ausência: continua gravado como o arquivo traz, mas só é afirmado quando
  nada o contradiz. A Conferência de fontes compara, mês a mês, a evolução do negócio com a planilha de Vendas
  (`source_reconciliation._cancellations_block`, veredito `zero_no_relatorio`), e a Inteligência comercial troca a
  frase "zero declarado é valor" por um aviso e deixa de destacar o zero. Regra no contrato
  `docs/contracts/ml_business_evolution.md`.

## Alternativas descartadas

- **Ler sem o modo de fluxo** (`read_only=False`): resolve a área, mas carrega a planilha inteira na memória; o
  *Desempenho das publicações* do ano tem milhares de linhas e as exportações de Ads, dezenas de milhares.
- **Ratear o relatório anual pelos dias da planilha** para usá-lo como conferência: é estimativa, e a venda não se
  distribui igual pelos meses.
- **Ignorar sempre o relatório maior que a planilha:** desfaria a proteção da ADR 0015 contra o recorte curto.
- **Somar as faixas de preço de todos os períodos com aviso:** soma as mesmas vendas duas vezes.

## Testes que travam

- `tests/test_ml_traffic_report.py`: `test_columns_beyond_the_area_the_sheet_declares_are_read`,
  `test_formula_totals_whose_stored_value_is_not_the_sum_are_left_out_of_the_check`.
- `tests/test_listing_performance.py`: `test_title_column_named_anuncio_is_not_reported_missing`.
- `tests/test_sales_completeness.py`: `test_a_report_longer_than_the_sales_file_does_not_fail_months_that_check_exactly`,
  `test_without_an_exact_check_a_longer_report_still_catches_a_short_slice`,
  `test_a_month_the_sales_file_covers_only_in_part_is_not_checked_against_the_whole_month`.
- `tests/test_business_intelligence.py`: `test_twelve_months_of_one_year_do_not_make_a_year_over_year_comparison`,
  `test_year_over_year_puts_each_closed_month_beside_the_same_month_of_the_previous_year`,
  `test_price_bands_of_two_exports_with_different_periods_are_never_summed`.
- `tests/test_source_reconciliation.py`: `test_the_internal_check_uses_one_period_and_its_own_months`.
- `src/features/intelligence/BusinessIntelligenceView.test.tsx`: os dois casos da comparação com o ano anterior.
