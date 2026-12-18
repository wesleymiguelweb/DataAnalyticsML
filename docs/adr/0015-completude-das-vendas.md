# ADR 0015 — Completude da base de vendas antes de cruzar com Ads e comparar períodos

- Status: aceito (conferência refinada pela ADR 0030: só compara no mesmo intervalo que a planilha cobre inteiro; o
  relatório maior que a planilha vale apenas sem nenhuma conferência exata)
- Data: 2026-12-09

## Contexto

Com planilhas reais, a planilha de vendas importada era um recorte: R$ 6.941,69 em 38 itens, de 30/11 a 09/12. O relatório
"Desempenho das publicações" do mesmo vendedor registrava R$ 522.692,00 de 01/10 a 09/12, ou seja, a planilha somava 1,3%
disso. O sistema considerava Ads e vendas "alinhados" comparando o período do relatório de Ads com o período *pedido*, e
não com o que as vendas cobrem. Resultado: a História de novembro tinha como manchete "R$ 103,99 em vendas… TACOS 6.933,77%".
A DRE mensal mostrava o faturamento de um dia menos o Ads do mês inteiro como prejuízo.

## Decisão

1. `backend/app/analytics/sales_completeness.py` reúne duas evidências, sem presumir nada:
   - **intervalo dos lotes**: a união do primeiro ao último dia de cada lote ativo de vendas;
   - **conferência com o ML**: o faturamento da planilha comparado ao do relatório de desempenho mais recente, no mesmo
     intervalo. Abaixo de 90%, a planilha é um recorte. Qualquer período que cruze esse intervalo fica sem total confiável.
2. Métricas que misturam Ads e vendas (TACOS, receita de Ads % do faturamento e resultado após Ads) só existem quando as
   vendas cobrem todos os dias dos Ads (`Evidence.covers`). Isso vale para o motor de consultas, o resumo de gestão, a
   sugestão de ACOS/TACOS, a verba por marca e os indicadores semanais. ACOS, CPC e CTR, que usam só o relatório de Ads,
   continuam.
3. Período sem vendas completas não tem lucro (DRE), comparação, decomposição volume × ticket, "quem mais caiu" nem
   projeção de fechamento. A História troca a manchete por um aviso com o porquê.
4. `GET /api/v1/management/sales-completeness` expõe os intervalos e a conferência para as telas.

## Consequências

- Números que antes apareciam errados agora aparecem como indisponíveis, com motivo e a ação para resolver: importar as
  vendas pela data da venda, cobrindo o período inteiro.
- A tolerância de 90% é premissa: os dois relatórios são exportados em momentos diferentes e o status de uma venda muda.
  Ela está em `MIN_REFERENCE_PCT`.
- Sem relatório de desempenho importado, vale só o intervalo dos lotes. Um recorte que tenha venda em todos os dias
  passaria. O aviso de cobertura das telas continua sendo a defesa nesse caso.
