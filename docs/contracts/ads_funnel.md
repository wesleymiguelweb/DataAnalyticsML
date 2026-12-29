# Funil de Ads por campanha e o que mudou junto

`GET /api/v1/management/ads-funnel?period_from=&period_to=` (`server/adsFunnel.ts`, `server/roasWhy.ts`). Tela: Funil de Ads.
Grão: campanha no período. Fonte: relatório de Campanhas por dia e, para campanhas encerradas, o relatório por espaço. Razões
sempre sobre somas.

| Campo | Regra |
|---|---|
| `cost_per_order` | gasto ÷ pedidos atribuídos (diretos e indiretos). Nulo sem pedido |
| `max_cost_per_order` | valor por pedido × ACOS de equilíbrio da campanha. Nulo sem custo ou imposto: nunca zero |
| `limit_used_pct`, `cost_status` | custo por pedido ÷ limite; `cabe`, `acima`, `sem_custo` |
| `versus.status` | campanha contra **o resto da conta** (sem ela): `abaixo`, `acima`, `igual` (dentro do acaso), `sem_dado` (menos de 10 pedidos) |
| `versus.parts` | conversão, valor por pedido e custo por clique. `bar_pct` vai de −100 a 100; positivo ajuda o ROAS; 100 = três vezes melhor |

ROAS = conversão × valor por pedido ÷ CPC. Em logaritmo as três partes somam a diferença inteira. Produto caro converte menos por
natureza, por isso `abaixo` depende do ROAS inteiro, nunca de uma parte sozinha. O acaso usa 80% de confiança sobre os pedidos.

O funil **não recomenda**: a única recomendação é a do Plano de ajustes. A lista "O que fazer com a verba" saiu por contradizê-lo.

## Por que o ROAS da conta mudou

`account_why`, no Plano de ajustes, compara os dois ciclos de 14 dias. ROAS da conta = Σ parte do gasto × ROAS da campanha; pelo ponto
médio, as parcelas somam a variação exata: conversão, valor por pedido, custo por clique (dentro de cada campanha), para onde foi o
gasto (`peso`) e campanhas com ciclo sem pedido. Os degraus da cascata (`steps`) saem prontos do servidor. `noisy` = cabe no acaso, e
o texto manda não concluir nada. Inclui campanhas encerradas, por isso difere do ROAS das campanhas com objetivo.

## O que mudou junto (`events`)

Aconteceu nos mesmos dias. **Não prova causa.** Limiares em `FUNNEL_RULES`.

| Tipo | Como se sabe | Precisão |
|---|---|---|
| Ajuste | registrado pela pessoa | dia |
| Data comercial | calendário do app | dia |
| Campanha começou ou parou | primeiro e último dia com impressão, com gasto | dia |
| Preço vendido | mediana por anúncio e variação, 3 vendas ou mais em cada ciclo, diferença de 5% ou mais | ciclo |
| Título trocado | o texto antigo some das vendas antes de o novo começar | ciclo |
| Anúncio entrou, saiu, trocou de campanha | dois últimos relatórios de Anúncios patrocinados | mês |

Fora do alcance: foto e vídeo (nenhum relatório informa) e meta ou orçamento mudados sem registro.
