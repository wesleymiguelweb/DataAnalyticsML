# ADR 0028 — Fonte única de dinheiro, rateio que fecha e cache de análises

- **Status:** aceita
- **Data:** 2026-12-15
- **Contexto:** `backend/app/analytics/campaign_diagnosis.py`,
  `backend/app/analytics/conversion_funnel.py`, `backend/app/analytics/cockpit.py`,
  `backend/app/analytics/management.py`, `backend/app/core/local_db.py`, `backend/app/main.py`,
  `src/features/overview/OverviewView.tsx`,
  `src/features/management/CampaignDiagnosisView.tsx`

## Problema

Percorrendo a jornada do usuário sobre a base real processada, as telas de Ads divergiam entre si:

1. O diagnóstico de campanhas somava o **relatório de campanha**, enquanto funil, cockpit e árvore
   somavam o **relatório por anúncio**. Os dois relatórios do Mercado Livre não fecham no mesmo
   período, então cada tela publicava um gasto e uma receita diferentes para o mesmo intervalo.
2. O rateio direta/indireta (`direct + indirect`) não fechava com o total de receita atribuída. A
   parcela que a origem não separou — incluindo a diferença de arredondamento que ela deixa em
   algumas linhas — **sumia da conta**: o total estava certo, mas direta e indireta pareciam
   completas.
3. O `data_as_of` do cockpit declarava o **fim do balde** (fim do mês/trimestre), não o último dia
   coberto pelos fatos.
4. O resumo de gestão respondia `empty` ("nenhuma venda publicada") mesmo com Ads publicados: a
   tela escondia o que já estava pronto.
5. Cada tela recalculava as mesmas agregações caras a cada navegação. Não havia cache ligado às
   rotas analíticas, e a impressão digital dos dados (`data_fingerprint`) não cobria tabelas de
   verba, planos e complementos manuais — um cache ingênuo serviria número velho depois de uma
   mudança de orçamento.

## Decisão

1. **Fonte única de dinheiro.** `campaign_diagnosis.diagnose(..., money_rows=...)` aceita os fatos
   do relatório por anúncio e, quando **todos** cabem inteiros na janela analisada, publica gasto e
   receita deles — a mesma fonte das outras telas de Ads. Se algum fato fica de fora, volta ao
   relatório de campanha e declara isso. As duas fontes **nunca são somadas**. O payload expõe
   `money_source` e `reconciliation` (campanha × anúncio × diferença), e a tela mostra a diferença
   em vez de escondê-la.
2. **Rateio que fecha por construção.** `unallocated_attributed_revenue` é o **residual**
   `total − direta − indireta`, calculado em `_split_residual`, de modo que
   `direta + indireta + sem rateio = total` sempre que há total publicável e ao menos uma linha
   rateada. Sem isso, o campo é `null`. `revenue_split_status` é `complete`/`partial`/`unavailable`;
   `direct`/`indirect` continuam `null` quando a divisão não é completa em todas as linhas — a
   parcela sem rateio ganha nome próprio em vez de virar divisão falsa. A interface mostra o tile
   "Receita Ads sem rateio" só quando `partial` e valor positivo.
3. **`data_as_of` é cobertura, não balde.** O cockpit declara o último dia efetivamente coberto
   pelos fatos.
4. **Resumo honesto com Ads publicados.** Com Ads e sem vendas, o `empty` explica o que já está
   pronto (Ads até determinada data) e o que falta (planilha de vendas), com `available.ads`.
5. **Cache desligado do carimbo.** Dois conjuntos distintos em `main.py`:
   - `ANALYSIS_STAMP_PREFIXES`: todo GET de management/analytics recebe
     `calculated_at`/`data_as_of`/`currency_code`;
   - `ANALYSIS_CACHE_ROUTES`: whitelist de 21 leituras analíticas caras que entram no cache
     (TTL de 1h). Cadastro/CRUD e `/analytics/runs` ficam fora.

   A chave é rota + query + principal + role + máscara + `data_version:data_fingerprint`. O
   `data_fingerprint` passou a cobrir as tabelas que mudam o número sem novo lote: verba
   (`ads_budget_plan`), planos de marca, regras e ações, estado de decisões, custos gerais, notas
   semanais, complementos manuais, execuções de análise e os fatos analíticos. Entradas vencidas
   são limpas em `set_cache` (retenção de 3 dias). O cache guarda o **corpo já carimbado**: um hit
   devolve o JSON do cálculo original, com o mesmo `calculated_at` — não um horário novo para o
   mesmo número.

   *Adendo (18/12/2026):* a chave não carrega a versão do código, e o cache fica no SQLite — sobrevive
   ao reinício. Depois de atualizar o app, uma leitura calculada pela regra antiga voltaria por até
   1 hora. A inicialização (`main.py`) passa a limpar o cache inteiro (`invalidate_cache()`): atualizar
   exige reiniciar, então nenhuma resposta da versão anterior é servida.

## Consequências

- As cinco leituras de Ads da jornada (funil, cockpit, diagnóstico, resumo, narrativa) passam a
  reconciliar na mesma janela; a diferença entre os dois relatórios do Mercado Livre fica visível
  na tela de diagnóstico, não escondida numa troca de fonte silenciosa.
- Mudar verba, plano, ação ou complemento manual invalida o cache mesmo sem nova importação,
  porque a impressão digital cobre essas tabelas.
- `direct_attributed_revenue`/`indirect_attributed_revenue` seguem indisponíveis quando a origem
  não rateia tudo — publicar a soma parcial como se fosse o total seria o erro que esta onda
  removeu. O contrato (`frontend/contracts/analytics.ts` + schema Zod) ganhou
  `unallocated_attributed_revenue` e `revenue_split_status` nos dois lugares onde o rateio aparece
  (totais pagos e série temporal).

## Alternativas descartadas

- **Publicar direta/indireta parciais com aviso.** Uma soma de metade das linhas, mesmo rotulada,
  seria lida como o total em tabela e exportação. O residual nomeado fecha a conta sem fingir a
  divisão.
- **Cache por rota sem impressão digital.** Serviria resultado velho após mudança de orçamento ou
  complemento manual — exatamente a divergência entre telas que motivou a onda.
- **Ratear a diferença entre os dois relatórios.** Não há critério publicado para distribuí-la; a
  diferença fica declarada.

## Testes que travam

- `tests/test_analysis_cache.py` — hit não recalcula e preserva `calculated_at`; lote novo e
  mudança de verba invalidam; whitelist contém/exclui as rotas certas.
- `tests/test_campaign_diagnosis.py` — dinheiro do relatório por anúncio, fallback declarado,
  campanha faltante e janela diferente não misturam fontes.
- `tests/test_conversion_funnel.py` — parcela sem rateio visível, identidade
  `direta + indireta + sem rateio = total` (inclusive com arredondamento da origem), `unavailable`
  sem Ads, `data_as_of` = último dia coberto.
- `tests/test_period_story.py` — o capítulo de atribuição declara a parcela não separada;
  `tests/test_management.py` — resumo com só Ads explica pronto × faltante.
- `src/features/overview/OverviewSplit.test.ts` e
  `src/features/management/CampaignDiagnosisView.test.tsx` — tile do sem-rateio e bloco de
  conferência entre relatórios só aparecem quando sustentados.
