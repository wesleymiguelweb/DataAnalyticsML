# Prontos para Ads (`GET /api/v1/management/ads-readiness`)

Aplica o checklist "antes de anunciar" da pasta de ferramentas a cada anúncio ativo. Cálculo: `buildAdsReadiness` em
`server/strategy.ts`. Tela: Publicidade › Prontos para Ads. Análise **diagnóstica**: não prova causa.

**Fontes:** Desempenho das publicações (visitas, vendas, qualidade, opiniões, experiência) e relatório por anúncio de
Product Ads (gasto e receita atribuída). A ligação é pelo número do anúncio.

## Itens

| Item | Origem | Regra |
|---|---|---|
| Conversão | vendas ÷ visitas do anúncio | exige 100 visitas; precisa alcançar a referência |
| Histórico | vendas no período | 5 ou mais |
| Qualidade | coluna do relatório | "Básica" reprova |
| Avaliações | opiniões abaixo de 4 estrelas | exige 5 opiniões; até 20% passa |
| Experiência de compra | coluna do relatório | como veio do Mercado Livre |
| Preço, entrega, título, fotos, estoque | resposta da pessoa (`PUT /ads-readiness/:listingId`) | sem resposta fica "conferir" |

**Referência de conversão:** a média da conta ou, se for menor, a da faixa de preço do anúncio (até R$ 50, 100, 250, 500 e
acima). Produto caro converte menos e seria reprovado pela média geral. A faixa precisa de 5 anúncios. Como o preço sai das
vendas, a faixa só mede quem já vendeu e fica alta; por isso ela só pode **baixar** a exigência.

Item sem dado fica "conferir": não conta como aprovado nem como reprovado.

## Grupos

- **Vendem e convertem:** conversão na referência, com histórico e nenhum ponto crítico reprovado.
- **Arrumar antes:** conversão abaixo da referência com visitas suficientes, avaliação ou experiência ruim, ou item reprovado
  pela pessoa. **Não significa pausar.**
- **Pouco histórico:** menos de 5 vendas; tratar como teste.
- **Sem base:** falta dado para decidir.

Item reprovado por quase todos os anúncios (caso real: qualidade "Básica" em 100%) não separa ninguém. Ele não define grupo
e aparece como melhoria da conta inteira.

## Limites

- A conversão inclui as vendas que vieram dos próprios Ads. Que o grupo bom tenha ACOS menor é, em parte, efeito disso.
- Gasto em anúncio inativo ou ausente do Desempenho fica fora dos grupos e é informado à parte.
- Os limites (100 visitas, 5 vendas, 5 opiniões, 20%, faixas) são regra do app, não do Mercado Livre.
- As respostas ficam em `data/ads-checklist.json`, só na máquina.

Testes: `server/strategy.test.ts`, `src/features/readiness/AdsReadinessView.test.tsx`.
