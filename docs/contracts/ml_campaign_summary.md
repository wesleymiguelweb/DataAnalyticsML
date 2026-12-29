# Contrato do dataset `ml_campaign_week` (Relatório de campanha / Mercado Ads)

> No app local, período, sobreposição entre arquivos e total da conta seguem [`ads_periods.md`](ads_periods.md).

Relatório **Relatório de campanha** (Mercado Ads › Campanhas). Conferido contra a exportação real de 08/10 a 07/12/2026
(110 linhas de dados = 11 campanhas × 10 períodos; abas `Glossário`, `Relatório de campanha` e uma `Planilha1` que
repete a tabela). Leitor: `backend/app/imports/ml_campaign_summary_report.py`.

**Por que existe:** é o único relatório que traz a **participação de impressões** e separa as duas causas de uma
campanha não aparecer. Elas pedem ações opostas:

| Coluna | O que significa (definição do glossário do próprio relatório) | Ação |
|---|---|---|
| % de impressões perdidas por **orçamento** | A campanha esgotou o orçamento diário e os anúncios deixaram de ser mostrados | Mais verba ajuda |
| % de impressões perdidas por **classificação** | O anúncio ficou abaixo de outros vendedores. A classificação é calculada pela relevância do anúncio e pelo objetivo da campanha | Mais verba **não** ajuda |

**Não é** o relatório "Campanhas por espaço" (`ml_campaign_placement`): aquele abre a campanha por espaço de
publicidade e não traz participação. Aqui não há espaço. O reconhecimento exige as colunas de participação e a
**ausência** de "Espaço de publicidade", para os dois nunca se confundirem (o gasto seria contado uma vez por espaço).

**Grão:** campanha × período (`campaign_week`). Os períodos são semanas de segunda a domingo; o primeiro e o último
podem ser parciais (no arquivo real: 08/10 a 11/10 com 4 dias e 07/12 com 1 dia). Parcial fica marcado
(`partial_week`) e não entra em comparação semana a semana.

**Chave natural:** `<campanha>|<início>|<fim>`. A versão do lote publicado por último vale por chave, e a anterior é
apagada na publicação (ADR 0019): reverter o lote novo **não** traz a anterior de volta. Reexportar ou salvar de novo o mesmo relatório (outro hash) **não duplica**. Linha repetida
dentro do mesmo arquivo conta uma vez só (as demais vão para quarentena `linha_duplicada`).

## Campos

| Coluna no arquivo | Campo | Tipo | Observação |
|---|---|---|---|
| Nome | `campaign_name` | texto | Obrigatório |
| Status | `campaign_status` | texto | **Do dia da exportação**, vale para a campanha inteira |
| Orçamento | `daily_budget` | decimal | Diário, do dia da exportação |
| ROAS Objetivo | `roas_target` | decimal | Do dia da exportação |
| Desde / Até | `week_from`, `week_to` | data | Data do Excel **ou texto** (`2026-11-02`, `02/11/2026`, `02-nov-2026`) |
| Impressões, Cliques | `impressions`, `clicks` | inteiro ≥ 0 | Obrigatórios |
| Investimento, Receita | `spend`, `revenue` | decimal ≥ 0 | Obrigatórios; `Decimal`, nunca float |
| % ganhas / perdidas por orçamento / por classificação / nos primeiros resultados | `share_won`, `share_lost_budget`, `share_lost_rank`, `share_top_search` | pontos % ou `null` | **Ver "Participação"** |
| CPC, CTR, CVR, ACOS, ROAS | `cpc`, `ctr_percent`, `cvr_percent`, `acos_percent`, `roas` | decimal ou `null` | `-` no arquivo = sem base = `null` (nunca zero) |
| Vendas atribuídas / diretas / indiretas | `orders`, `direct_orders`, `indirect_orders` | inteiro ≥ 0 | Diretas + indiretas = total |
| Receita direta / indireta | `direct_revenue`, `indirect_revenue` | decimal ≥ 0 | Direta + indireta = Receita (±R$ 0,05) |
| Unidades vendidas atribuídas | `units` | inteiro ≥ 0 | — |

Percentuais ficam em pontos percentuais (`7,2%` → `7.2`).

## Participação de impressões

Os percentuais vêm **inteiros e arredondados**, então três valores que somam 99 ou 101 são um relatório correto
(tolerância de 3 pontos). A participação só é guardada quando existe; caso contrário as quatro colunas ficam `null`,
`shares_available = false` e `shares_note` diz o motivo:

| `shares_note` | Quando | Por quê não é zero |
|---|---|---|
| `sem_impressoes` | Impressões = 0 | Não houve audiência para ganhar ou perder |
| `sem_participacao` | Impressões > 0 e ganhas = perdidas = 0 | O Mercado Livre ainda não calculou. No arquivo real são as 11 linhas do último período (1 dia) |
| `participacao_nao_fecha` | Soma fora de 100 ± 3, ou valor fora de 0–100 | Dado inconsistente: não é confiável |

Ler 0/0/0 como "0% perdido" mostraria saúde onde há ausência de dado. Gasto, receita e vendas continuam valendo nessas
linhas.

**Sem média entre campanhas.** A participação é nativa de cada campanha e período e não é aditiva
(`metric_catalog`: `native_period_only`); uma média de percentuais de linhas diferentes não é uma participação de
ninguém. Por isso o resumo (`impression_share`) classifica cada linha pelos próprios valores e soma só o que é aditivo:
contagem de linhas e gasto. Limites inclusivos, em pontos percentuais da linha:

| Classe | Regra | Leitura |
|---|---|---|
| `orcamento` | perdidas por orçamento ≥ 15 | O orçamento diário acabou; mais verba aumenta as impressões. Vence quando os dois limites são atingidos |
| `classificacao` | senão, perdidas por classificação ≥ 50 | O anúncio fica abaixo de outros vendedores; mais verba não aumenta as impressões |
| `sem_gargalo` | nenhum dos dois | Sem causa dominante |

O resumo traz, por classe, `rows` e `spend_pct` (fatia do gasto das linhas com participação; `null` se o gasto faltar),
além de `rows_with_share`, `rows_without_share`, `lost_budget_max` e `lost_rank_min`. Os limites são regra de leitura do
app, não parâmetro do Mercado Livre. Implementação em `backend/app/analytics/campaign_share.py`.

## Reconciliação e quarentena

Linha que não fecha as próprias contas vai para quarentena com motivo, sem derrubar o arquivo:
`periodo_ilegivel`, `metricas_ausentes` (impressões, cliques, investimento ou receita), `valor_negativo`,
`vendas_nao_fecham`, `receita_nao_fecha`, `linha_duplicada`. No arquivo real, as 110 linhas fecham: vendas diretas +
indiretas, receita, ACOS (`investimento / receita`), ROAS e CTR (`cliques / impressões`) batem com 0 divergências.

Se outra aba repete o mesmo cabeçalho (como `Planilha1`), só a primeira é lida, para não contar em dobro, e o aviso
diz qual foi ignorada.

## O que este dataset não diz

Receita atribuída é métrica de **atribuição**, não incremento causal nem lucro. "Perdida por classificação" descreve
o que aconteceu no leilão; **não prova** que baixar o ROAS objetivo recupera impressões com retorno. Isso se testa em
uma campanha de cada vez e se mede em duas ou mais semanas completas.
