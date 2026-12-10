# ADR 0017 — Rotina de análise por janela (diário, semanal, 30, 60 e 90 dias)

- Status: aceito
- Data: 2026-12-10

## Contexto

O vendedor vai usar o sistema em análises pontuais com cinco janelas: diário, semanal, 30, 60 e 90 dias. As bases
enviadas em 10/12 mostram que cada relatório do Mercado Livre tem um grão próprio, e nenhum deles cobre todas as janelas:

| Relatório | Grão | Responde por |
|---|---|---|
| Desempenho dos produtos, por dia | dia | qualquer janela de dias (visitas, vendas, vendas brutas da conta) |
| Desempenho dos produtos, por mês | mês | só meses (Evolução da conta, ADR 0016) |
| Relatório de campanha / Campanhas por espaço (Ads) | semana de segunda a domingo | só semanas inteiras |
| Anúncios patrocinados por anúncio | período fechado | só o período exportado |
| Desempenho das publicações | período fechado | só o período exportado (retrato) |
| Planilha de preços (Modificar em massa › Preços) | retrato do dia | preço vigente na captura |
| Vendas | linha de pedido por data | a janela que a planilha cobre e que confere com o ML (ADR 0015) |

Fatos encontrados nos arquivos reais (somente agregados):

- **Planilha de vendas:** é idêntica à anterior (mesmo sha256). Continua sendo um recorte: 38 itens de 30/11 a 09/12,
  cerca de 1,3% das vendas brutas do ML.
- **Ads, reexportação:** o relatório de anúncios patrocinados reenviado tem o mesmo conteúdo do já publicado
  (novembro, R$ 7.210,43 de gasto). Muda só o tipo das células de data, de texto para data. Antes ele era recusado como
  sobreposição.
- **Ads, campanhas encerradas:** o relatório de campanha omite campanhas já encerradas. A campanha "11.11" gastou
  R$ 177,40 na semana de 02 a 08/11 e só aparece em "Campanhas por espaço". Somente o relatório de campanha dava
  R$ 953,89 nessa semana, contra R$ 1.137,38 reais.
- **Desempenho das publicações, novo formato (dez/2026):**
  - O título e o período do topo vêm como fórmulas não resolvidas (`#NAME?`).
  - A coluna do título chama-se "Publicação".
  - As vendas brutas trazem centavos.
  - A exportação de 27/11 a 04/12 só tem anúncios com venda: 193 linhas, todas com vendas.
- **Planilha de preços:**
  - "Preço competitivo para manter benefícios" é o preço que o ML encontrou nos *outros canais* do vendedor, não o
    preço de concorrentes.
  - 309 de 315 linhas estão acima dele, com diferença mediana de 25%.
  - Em 59% das linhas o valor é exatamente 0,80 × o preço. Isso parece regra (um canal com desconto fixo), não preço
    observado.

## Decisão

1. **Âncora = último dia completo**: ontem no fuso de São Paulo. O dia em curso nunca entra; uma âncora pedida em hoje
   ou depois volta para ontem.
2. **Janelas** (`backend/app/analytics/routine.py`, `windows()`):
   - `day`: o dia da âncora contra o **mesmo dia da semana nas 4 semanas anteriores**. A comparação é uma faixa
     (mínimo, máximo e média) e exige pelo menos 3 desses dias cobertos. Fora da faixa vira `outside_band`. Comparar
     com a véspera mistura o efeito do dia da semana, e um dia isolado varia demais para uma variação percentual
     fazer sentido.
   - `week`: a última semana completa de segunda a domingo contra a anterior. É a semana dos relatórios de Ads.
   - `30`/`60`/`90`: por padrão, **semanas fechadas** (4, 9 e 13 semanas = 28, 63 e 91 dias) terminando no último
     domingo, contra o mesmo número de semanas imediatamente antes. As duas janelas têm a mesma mistura de dias da
     semana e casam com os relatórios semanais de Ads.
   - `align=days`: usa N dias corridos terminando na âncora. Os relatórios semanais quase nunca cobrem essa janela
     inteira, e isso aparece como cobertura parcial, sem pedir exportação impossível.
3. **Cobertura por fonte** (`lanes`):
   - Uma leitura só existe quando a fonte cobre todos os dias da janela.
   - Uma comparação só existe quando a janela anterior também está coberta.
   - A fonte que falta entra no checklist com menu e datas exatas. A data inicial inclui a janela de comparação.
   - Fontes de outro grão aparecem como "não se aplica", com o motivo; nunca são repartidas por dia.
   - Ads por anúncio conta só relatório com período inteiro dentro da janela. Não entra no checklist, porque a regra
     dele é do mês em andamento (do dia 1º até domingo), não da janela.
   - Desempenho das publicações só conta quando o período é exatamente a janela. Exportação só com anúncios vendidos
     fica parcial.
   - Preço vale pela idade do retrato na data final da janela: até 7 dias é completo, mais que isso é `stale`. Retrato
     posterior à janela nunca é usado.
   - Rotina diária: o checklist só pede o relatório por dia. As outras fontes entram na rotina semanal.
4. **Leituras**:
   - Loja: vendas brutas, visitas, vendas, conversão e ticket.
   - Ads semanal: gasto, receita atribuída, ACOS, ROAS, CPC e CTR.
   - Cruzadas: TACOS sobre vendas brutas e receita de Ads ÷ vendas brutas.
   - Planilha de vendas: faturamento e pedidos, só com a completude da ADR 0015.
   - Razões saem das somas da janela.
   - Percentuais variam em pontos percentuais; os demais valores, em %.
   - Na média da faixa, contagens guardam centavos (26,25 vendas por dia).
5. **Ads semanal completo** (`backend/app/analytics/ads_weeks.py`):
   - Base: relatório de campanha mais as campanhas (e semanas inteiras) que só "Campanhas por espaço" traz.
   - O nome da campanha é normalizado (acento, caixa e espaços).
   - O relatório de campanha prevalece na mesma campanha × semana. Os dois nunca se somam para a mesma campanha: a
     diferença entre eles é de 1 a 3%.
   - Semana parcial do relatório por espaço fica fora.
   - Os Indicadores semanais usam a mesma junção e dizem quais campanhas vieram do relatório por espaço.
6. **Reexportação de Ads com o mesmo conteúdo** (mesmo período e mesmos totais de gasto, receita, cliques e
   impressões no manifesto) não faz nada: a publicação é idempotente e o lote original continua valendo. Um arquivo
   *diferente* para um período já publicado continua recusado.
7. **Desempenho das publicações, formato de dez/2026:**
   - Aceita "Publicação" como título.
   - Com o topo em `#NAME?`, lê o período do nome que o ML dá ao arquivo (`desempenho_publicacoes_AAAA_MM_DD-AAAA_MM_DD`)
     e avisa. Sem datas no topo nem no nome, recusa.
   - Marca `sold_only` quando todas as linhas têm venda: a conversão somada fica acima da real, e a tela e a rotina
     avisam.
   - O aviso de "reais inteiros" só aparece quando todas as vendas brutas são inteiras.
8. **Planilha de preços** (`backend/app/imports/ml_listing_prices_report.py`, dataset `ml_listing_prices`):
   - É um retrato por data de captura, somente leitura. O app nunca altera preço.
   - A diferença é calculada contra o preço pago (promoção, se houver).
   - O padrão dominante de razão (≥ 30% das linhas) vira aviso.
9. **Tela:** *Como estou › Rotina de análise* (`/rotina`), com `GET /api/v1/management/routine?cadence=&anchor=&align=`.
   O seletor de período do topo ganhou os atalhos das janelas da rotina: dia da última venda, última semana fechada e
   60 dias.

## Consequências

- Com as bases atuais, a rotina responde a Ads (semanal, 30, 60 e 90 dias) e a preços.
- Loja e cruzadas ficam indisponíveis até o vendedor exportar o *Desempenho dos produtos por dia*. O checklist diz as
  datas.
- 60 e 90 dias não têm comparação de Ads: as séries começam em 24/08 (por espaço) e 12/10 (campanha), e a janela
  anterior não está coberta.
- 4 semanas de comparação no diário, 7 dias de validade do preço e 30% para o padrão de razão são premissas. Estão
  em `BAND_WEEKS`, `PRICE_FRESH_DAYS` e `dominant_ratio`.
- A faixa do diário diz se o dia é atípico, não por quê. Feriado e data comercial (Black Friday em 27/11/2026) caem
  fora da faixa por construção.
- Testes:
  - Backend: `tests/test_routine.py`, `tests/test_listing_prices.py`, `tests/test_listing_performance.py`,
    `tests/test_weekly_indicators.py` e `tests/test_management.py` (Ads com mesmo conteúdo).
  - Frontend: `src/features/routine/RoutineView.test.tsx`, `src/features/period/PeriodPicker.test.ts` e
    `src/app/navigation.test.ts`.
