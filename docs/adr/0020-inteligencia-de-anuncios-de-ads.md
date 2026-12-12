# ADR 0020 — Inteligência de anúncios de Ads: comparar dentro da campanha, corrigir múltiplos testes e não afirmar causa

- Status: aceito
- Data: 2026-12-12

## Contexto

O relatório de anúncios patrocinados traz milhares de linhas (anúncio dentro de campanha). Na planilha real testada eram
2.592 linhas, 2.156 anúncios, 11 campanhas e 91 dias num período só. A tela anterior listava "gasto sem venda": 1.324
linhas, 28% do gasto. Dizer que todas desperdiçam dinheiro seria errado: com poucos cliques, zero venda é o resultado
normal. E ao testar milhares de anúncios, perto de 5% parecem "fora do esperado" só por acaso.

Duas pressões opostas: o vendedor quer saber **o que fazer com cada anúncio**; os dados só sustentam hipóteses
associativas (o relatório não tem experimento, custo, nem a janela de atribuição).

## Decisão

1. **Base de comparação = os outros anúncios da mesma campanha, sem o próprio.** Anúncios de campanhas diferentes têm
   públicos, preços e lances diferentes; comparar com a conta inteira confunde campanha com anúncio. Excluir o próprio
   anúncio evita que ele puxe a referência com a qual é julgado.
2. **Evidência por teste binomial, com correção de Benjamini–Hochberg a 10%.** Cada anúncio recebe a chance de ter tão
   poucos (ou tantos) pedidos por acaso. Só "forte", "abaixo" e "acima do esperado" passam pela correção. "Com evidência"
   (≤ 5%, sem correção) e "inconclusivo" são níveis separados e dizem isso no texto.
3. **Regra de parada em vez de veredito precoce.** Para linha sem pedido, a tela mostra quantos cliques faltam para a
   falta de venda deixar de ser compatível com acaso (`n* = ⌈ln 0,05 ÷ ln(1 − p)⌉`) e o gasto que isso custa no CPC da
   campanha. Quando decidir um por um custa mais do que todo o gasto do período, o texto manda decidir por grupo
   (campanha, perfil ou termo).
4. **Gasto de anúncio que já saiu do ar não é economia.** `waste` separa o que ainda roda com evidência, o que é
   inconclusivo, o que já está fora do ar e o que não tem base de comparação.
5. **Diferença estatística pequena não vira rótulo.** "Acima" ou "abaixo" da conta exige intervalo de 95% que exclui a
   conta **e** diferença de pelo menos 5% (`PRACTICAL_GAP`).
6. **A diferença de ROAS se explica por uma identidade exata** (`ROAS = conversão × ticket ÷ CPC`, em logaritmo), nunca por
   uma causa. Intervalos de Wilson (conversão) e bootstrap por anúncio (ROAS), com semente fixa.
7. **ROAS ajustado** (média ponderada com o ROAS da campanha, peso igual ao gasto mediano) para ordenar e destacar sem
   premiar uma venda isolada num gasto pequeno.
8. **Perfis por K-means com o menor K aceitável** (silhueta a até 0,02 da melhor), nome único por perfil e aviso quando a
   estrutura é fraca. Termos dos títulos entram como associação, com intervalo e suporte mínimo.
9. **O servidor calcula tudo, a tela só apresenta.** Os achados em ordem de leitura (`story`) são montados no backend com
   os números do próprio painel; a tela não recalcula nada. O contrato do frontend (zod) é testado contra a saída real da API.
10. **Tipos de análise sem dado aparecem como indisponíveis, com o motivo** (preditiva, coorte, sentimento), nunca como
    número inventado.

## Consequências

- Na planilha real, só 12 anúncios ainda no ar (cerca de 3,5% do gasto) têm evidência de que a falta de venda não é
  acaso; 925 ficam inconclusivos e decidir um por um custaria mais do que o gasto inteiro do período. O painel diz isso
  em vez de listar 1.324 "culpados".
- A conversão da campanha supõe cliques independentes com a mesma taxa. Anúncios de preço ou categoria diferentes
  convertem diferente: "abaixo do esperado" significa **diferente dos irmãos**, não "ruim", e a tela e o contrato
  dizem isso. As ações são hipóteses a testar.
- A atribuição é a do Mercado Ads: retorno alto com poucos pedidos pode ser ticket alto ou venda de **outro** produto da loja
  (relatório Vendas por publicidade, `docs/contracts/ml_ads_sales.md`). Esse relatório ainda não alimenta o painel;
  é o próximo passo natural para separar as duas coisas por anúncio.
- O painel não persiste `analysis_run`: é derivado, determinístico e recalculável a partir da versão dos dados, do
  `seed` e da `version` que a resposta traz. Se for preciso auditar execuções passadas, esse é o ponto a ampliar.
- Custo do produto, tarifa e frete não entram: o retorno é ROAS bruto de mídia, nunca lucro.
- Os limites (10% de falsas descobertas, 5% de acaso, 5% de diferença prática, 30 cliques e 2 pedidos para destaque) são
  regras de leitura do app, estão em constantes nomeadas e saem em `method` na resposta.

Detalhes e campos: `docs/contracts/ads_intelligence.md`.
