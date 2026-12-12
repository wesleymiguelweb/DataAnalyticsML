# ADR 0021 — Plano de verba por marca: verba mensal dinâmica distribuída com prova, sobra visível e diário manual

- Status: aceito
- Data: 2026-12-12

## Contexto

A verba por marca já existia como teto mensal (`brand_budget_rule.cap_amount`, aba “Teto por marca”),
mas o vendedor precisava do passo seguinte: todo mês há um valor disponível por marca (ex.: R$ 1.000
num mês, R$ 500 no seguinte) e ele quer aplicá-lo ao máximo nas campanhas da marca, com clareza de
como e por quê, de quantos cliques precisa para vender, qual o orçamento ideal, qual ROAS objetivo
configurar e qual ROAS real é necessário — e controle ao longo do tempo (CRUD).

Restrições do material disponível: os relatórios exportados trazem gasto/receita atribuída por
campanha e por anúncio, participação de impressões e a configuração (orçamento diário, ROAS objetivo,
status) **da data da exportação**; não trazem CMV, tarifa ou frete por campanha, nem histórico de
mudança de meta. Campanhas compartilhadas (“1.Em Alta”, “12.12”…) misturam anúncios de várias marcas.
A área “Onde investir” já tem o máximo de 8 abas (barra de teste em `navigation.test.ts`).

## Decisão

1. **Uma verba só.** O `cap_amount` da regra da marca, vigente no mês, continua sendo a única fonte
   da verba mensal. O plano lê esse valor; simular outro valor na tela é prévia do cálculo e não é
   persistido como verba (salvar recalcula no servidor com a verba da regra). Mudar a verba continua
   sendo editar a regra — inclusive vale por vários meses até haver `valid_to`.
2. **Sem aba nova.** A tela `ads-brand` passa a se chamar “Verba por marca” e ganha, dentro da
   página, a chave **Regras | Plano do mês** (`SegmentedControl`). Endereço (`/ads/marcas`) e id de
   tela ficam iguais; favoritos e F5 não quebram.
3. **Campanha própria pelo nome; compartilhada pelo anúncio.** Campanhas próprias são as que trazem
   a marca antes do colchete. Nas compartilhadas, o gasto da marca vem dos anúncios resolvidos pelo
   resolvedor de marcas e é **reservado** no ritmo atual só para os dias que faltam (sem contar duas
   vezes). Gasto compartilhado sem marca fica fora de toda verba, visível em `unmapped_shared`.
   Nada é rateado por título e gasto de campanha nunca é copiado para os anúncios.
4. **Dois modos, um piso por campanha.** Retorno usa o ACOS alvo; escala usa o ACOS máximo (o
   vendedor aceita um pouco mais de ACOS para crescer). ACOS informado/simula­do por campanha e o da
   tabela de metas (`ads_efficiency_target`, campanha → conta) valem só onde declarados; campanha
   sem ACOS fica fora da distribuição com explicação, nunca com piso inventado.
5. **Prova pelo histórico de semanas, capacidade pelas impressões perdidas.** Só recebe verba nova
   quem tem faixa de 80% do ROAS semanal (bootstrap, semente fixa) inteira acima do piso, com
   histórico mínimo de gasto. A capacidade vem da perda por orçamento ponderada por impressões
   (fator limitado a 4× o ritmo); sem perda declarada, verba nova não é prometida. ROAS do mês segue
   na linha como realização, separado do histórico que prova.
6. **Nunca forçar gasto abaixo do piso.** Se não há destino provado, a sobra fica visível com
   alavancas (reavaliar incerta, perda por posição ≠ por verba, manter reserva). Se a verba não cobre
   o ritmo, corta do menos eficiente para o mais eficiente. Esperado (cliques, pedidos, receita) sai
   de CPC/CVR/ticket do mês com faixas (Wilson 80% para conversão e cliques por venda); sem base,
   fica `null`, nunca zero.
7. **ROAS objetivo e necessário separados.** O sugerido a configurar é `piso ÷ rendimento`, com o
   rendimento clampado a `[0,3; 1,5]` como em `cpc_control`. O necessário real sem meta é o piso;
   com meta de faturamento, é `meta ÷ verba`, acompanhado de pedidos/cliques/verba necessários e do
   estado de alcançabilidade contra a receita esperada.
8. **Registro local versionado, sem escrita externa.** Plano salvo é append-only por `plan_id`
   (cabeçalho + payload snapshot + linhas), exclusão é lápide, e o diário de ações (`ads_action`)
   registra o que o usuário aplicou no Mercado Ads. O POST recalcula no servidor: o cliente não
   envia os números. Comparação plano × realizado é associação, não prova de causa.

## Consequências

- O plano depende da cobertura exportada até a data: mês em andamento projeta a reta final pelo
  ritmo e avisa que é estimativa. Orçamento diário/ROAS objetivo/status são retrato da exportação —
  não há histórico de meta e a tela diz isso em `limits`.
- Receita é a atribuída, bruta: sem CMV/tarifa/frete nos arquivos, o plano não afirma lucro nem
  margem; ACOS alvo/máximo seguem sendo premissa do usuário (conta/campanha), não cálculo de custo.
- Marcas cujos anúncios vivem em campanhas compartilhadas dependem da resolução anúncio → marca;
  o gasto sem marca continua visível até ser informado na aba Regras (Marca dos anúncios).
- A disciplina “não gastar abaixo do piso” pode deixar sobra sem destino em meses com verba folgada:
  é comportamento deliberado e aparece como sobra + alavancas, não como erro.
- Nada é enviado ao Mercado Livre em nenhum caminho: aplicar continua manual, e o diário guarda
  quem aplicou, quando e com qual valor.

Detalhes, fórmulas e rotas: `docs/contracts/brand_plan.md`.
