# O que a pessoa informa sobre Ads (`data/ads-settings.json`)

Limites por campanha, marca de anúncio/SKU/campanha, agrupamento de marcas, nome, tipo e nomes anteriores de campanha.
Código: `server/adsSettings.ts` (gravação), `server/adsSettingsApi.ts` (rotas), `server/brands.ts` (marca). Telas: Publicidade ›
Limite por campanha, Campanhas e Verba por marca. **Nada é enviado ao Mercado Livre.**

## Gravação

- Só acrescenta: corrigir cria uma versão nova, apagar grava valor vazio, e a versão anterior fica no arquivo.
- Vazio é "sem valor", nunca zero. Valor em reais com até 2 casas. Erro de validação: 422 com o motivo, e nada é gravado pela metade.
- Limite vale só no mês em que foi digitado. O limite da conta inteira (`__conta__`) prevalece sobre a soma das campanhas no total.
- `platform_budget` (orçamento diário do Mercado Ads × dias do mês) é referência: teto da plataforma, não plano.

| Rota | O que faz |
|---|---|
| `PUT /management/ads-budget` | limites do mês: `{month, items:[{campaign, amount}]}` |
| `GET /management/campaigns/names`, `PUT /management/campaigns/settings` | nome no app, marca, tipo, ACOS máximo, nomes anteriores |
| `GET/PUT /management/brands`, `POST /management/brands/upload` | marca por anúncio, SKU ou campanha; planilha com Marca + anúncio, SKU ou EAN |
| `GET/PUT /management/brand-aliases` | agrupar a marca de origem numa marca de verba |
| `PUT /listings/inputs` | custo do produto na lista de anúncios (por SKU; sem SKU, por anúncio) |
| `PUT/DELETE /planning/targets/:id`, `/planning/guardrails/:id` | corrigir (guarda o anterior em `history`) e arquivar |
| `PUT/DELETE /advertising/budgets/pools/:id`, `DELETE …/allocations/:id` | corrigir, arquivar envelope e remover alocação sem gasto; tudo fica no razão |

## Marca de um anúncio (primeira regra que casa)

1. Informada no anúncio. 2. Informada no SKU. 3. Informada na campanha. 4. Começo do nome da campanha.
5. Duas marcas no mesmo nível: `conflito`, sem escolher. 6. `sem_marca`. O agrupamento troca a marca encontrada pela de verba, um
nível só. Nunca por título. Na planilha, código com duas marcas fica de fora e é contado em `conflicts`.

## Campanha renomeada

O histórico com o nome antigo passa a contar no nome atual; o nome original fica guardado e volta ao desmarcar. Dois nomes no
mesmo relatório são campanhas que rodaram juntas: o app recusa juntá-las.

## Tipo e objetivo

O tipo informado define o objetivo do Plano de ajustes: rentabilidade protege margem; crescimento e visibilidade buscam receita.
Trocar o objetivo lá acerta o tipo. O tipo **sugerido** (pelo ROAS objetivo) não altera o objetivo.

## Atualização das telas

Toda gravação marca a resposta com `X-State-Changed: 1` e emite `state.changed` no stream de eventos com o id da aba
(`X-Client-Id`). A aba que gravou recalcula todas as consultas antes de mostrar "salvo"; as outras, ao receber o evento. Nenhuma
tela mantém lista de quem depende dela. Código: `server/stateEvents.ts`, `src/lib/stateSync.ts`.

## Reenvio

Envelope, plano, alocação, gasto, transferência e liberação com a mesma `idempotency_key` devolvem o que já existe, sem repetir.
