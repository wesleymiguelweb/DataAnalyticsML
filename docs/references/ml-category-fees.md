# Taxas do Mercado Livre que influenciam a calculadora — por categoria, tipo, faixa e logística

**Pesquisa em 06/12/2026.** Fontes oficiais do Mercado Livre (Universidade de Vendedores / Ajuda) e fontes secundárias datadas para a mudança de 2026. A tabela exata por categoria **só existe na conta do vendedor** (simulador de custos); por isso o app **deriva a taxa efetiva das planilhas importadas** e não presume uma tabela oficial. Ver `backend/app/analytics/category_fees.py` e `GET /api/v1/company/pricing/category-fees`.

![Calculadora Cargoos — referência salva](./cargoos-calculator/calc-01.png)

_Tela de referência salva em `docs/references/cargoos-calculator/` (21 capturas, hashes em `SHA256SUMS.txt`). O modelo não lê imagens; os valores abaixo vêm das fontes citadas e da transcrição do usuário em `cargoos-calculator.md`._

## 1. Comissão (tarifa de venda): varia por categoria e tipo de anúncio

Fonte oficial — Universidade de Vendedores do Mercado Livre, “Como funcionam as taxas do Mercado Livre?” (acesso em 06/12/2026):

| Tipo de anúncio | Faixa pública da tarifa de venda |
|---|---|
| Clássico | **10% a 14%** do valor da venda |
| Premium | **15% a 19%** do valor da venda |

- A porcentagem exata é **por categoria** (e pode mudar com o tempo); a diferença Clássico→Premium gira em torno de 5 pontos percentuais na mesma categoria (fonte secundária Gestor Shop, 2026, abaixo).
- **Categorias com tarifa reduzida** citadas na fonte oficial: **Livros** e **Supermercado**.
- Oferecer **frete grátis** pode reduzir parte dos custos em condições específicas (fonte oficial cita compras acima de R$ 120); confira no simulador da conta.
- Nunca use uma taxa única (ex.: “12% para tudo”) como se fosse a tarifa da categoria: na calculadora, 12%/17% são **premissas editáveis** e a taxa da planilha é derivada por categoria/tipo/faixa.

## 2. Custo fixo / custo operacional abaixo de R$ 79: desde 02/03/2026 depende da logística

Fontes secundárias datadas (Gestor Shop, 07/05/2026, atualizado em 05/11/2026; Cargoos, 17/08/2026) citando a central de ajuda e o Mercado Livre Developers:

| Logística | Abaixo de R$ 79 | A partir de R$ 79 |
|---|---|---|
| Full, Coleta e Agências | **Sem custo fixo**: paga o **custo dos Envios** (peso real/volumétrico × preço × reputação) em todas as vendas | Sem custo fixo; paga o custo dos Envios |
| Flex e envio próprio | **Custo fixo por unidade** | Sem custo fixo |

Custo fixo Flex (tabela secundária 2026):

| Preço unitário | Custo fixo/unidade |
|---|---|
| Até R$ 19 | R$ 6,25 |
| R$ 19 a R$ 48,99 | R$ 6,65 |
| R$ 49 a R$ 78,99 | R$ 7,75 |

Fonte oficial mais antiga (Universidade de Vendedores) descrevia o desenho anterior: abaixo de R$ 12,50 custo fixo de 50% do valor; entre R$ 12,50 e R$ 79, três faixas; acima de R$ 79, sem custo fixo. **Não misture as duas tabelas**: para meses posteriores a 02/03/2026, use a regra por logística acima e confira no simulador.

Consequência prática para o app:

- Abaixo de R$ 79, `sale_fee` da planilha **mistura** comissão % + custo fixo/operação. Por isso a taxa efetiva derivada é apresentada **por faixa de preço unitário** — uma taxa só para a categoria inteira esconderia o degrau dos R$ 79.
- Acima de R$ 79 o custo fixo some, mas entra o **custo dos Envios** (Full/Coleta/Agências) conforme peso/dimensões/reputação. O app não inventa esse valor: ele vem como `marketplace_shipping_cost` informado ou da coluna de frete da planilha.
- **Calculadora por modalidade** (como nas capturas salvas):
  - **Full**: custo dos Envios informado deduzido integralmente + armazenagem (30d) + coleta do Full.
  - **Flex**: efeito = **bônus − custo fixo**. A opção **“Frete rápido grátis (zera o bônus)”** marca o bônus como R$ 0,00; desmarcada, o bônus é informado. Sem custo fixo digitado, usa-se a premissa 2026 por faixa (≤19: 6,25; 19–48,99: 6,65; 49–78,99: 7,75; ≥79: 0), editável.
  - **Coleta**: custo de envio informado deduzido; com **“Frete rápido grátis”** marcado, dedução integral; desmarcado, deduz-se o **subsídio/bônus do frete** informado. Sem subsídio informado, o envio fica `unavailable` — nunca zero presumido.

## 3. Custo dos Envios (Full/Coleta/Agências) e reputação

Fonte secundária (Gestor Shop, 2026) com tabela oficial para reputação verde, pacote até 0,3 kg:

| Preço | Custo dos Envios |
|---|---|
| R$ 0 a R$ 18,99 | R$ 5,65 |
| R$ 19 a R$ 48,99 | R$ 6,85 |
| R$ 49 a R$ 78,99 | R$ 8,15 |
| R$ 79 a R$ 99,99 | R$ 12,95 |
| R$ 100 a R$ 119,99 | R$ 14,95 |
| R$ 120 a R$ 149,99 | R$ 16,95 |
| R$ 150 a R$ 199,99 | R$ 19,05 |
| A partir de R$ 200 | R$ 21,65 |

- Desconto por reputação sobre o custo dos Envios: **verde/MercadoLíder até 50%**, **amarela até 40%**, laranja/vermelha sem desconto na tabela citada.
- Pacotes mais pesados/volumosos pagam mais; produtos abaixo de R$ 19 pagam no máximo metade do preço (fonte secundária).
- Frete grátis: padrão de R$ 19 a R$ 78,99 e obrigatório a partir de R$ 79 na regra citada; confira sempre a regra vigente na conta.

## 4. Outras peças que influenciam (não são comissão)

| Peça | Como entra no app |
|---|---|
| **Armazenagem Full (30d)** | Campo informado (`storage_cost`); sem valor vira `unavailable`. |
| **Coleta Full / entrega Flex / coleta** | Campo informado por modalidade (`collection_cost`). |
| **Imposto** | Alíquota efetiva declarada (MEI/4%/6%/personalizada são premissas); nunca presumir regime. |
| **Ads** | ROAS alvo + participação declarados; TACOS do cenário ≠ TACOS de perfil apurado. |
| **Promoções/cupons/cofinanciamento** | Desconto e cofinanciamento separados (`seller_funded_discount`, `meli_cofunding`); ausência = `unavailable`, nunca zero presumido. |
| **Reputação** | Afeta custo dos Envios; o app não inventa a reputação da conta. |

## 5. Como o app identifica a taxa da sua planilha

1. (Opcional, fonte oficial) No [simulador de custos](https://www.mercadolivre.com.br/simulador-de-custos) da sua conta, anote para o anúncio: comissão da categoria, custo dos Envios (peso/faixa/reputação) e, no Flex, bônus/custo fixo. São valores por anúncio — o app não os acessa automaticamente.
2. Importe o relatório de vendas com mapeamento de `sale_fee` (coluna de tarifa), e, se a planilha tiver, `category_name` (Categoria) e `listing_type` (Tipo de anúncio).
3. `GET /api/v1/company/pricing/category-fees` agrupa as linhas reconhecidas por **moeda × categoria × tipo × faixa de preço unitário** e devolve `effective_fee_percent = SUM(|sale_fee|) / SUM(valor da linha) × 100` (razão de somas), além de `average_fee_per_unit`, linhas, período e cobertura.
4. Na calculadora, **“Usar taxa da planilha”** busca a faixa do preço informado para a categoria/tipo e preenche a comissão como premissa editável, citando linhas e faixa na tela.
5. Sem categoria na planilha, o grupo é `unassigned` e a taxa **não** deve ser aplicada a um produto específico.
6. Linhas canceladas/devolvidas ficam fora; linha sem `sale_fee` entra na cobertura como lacuna, nunca como taxa zero.

## Fontes

- Mercado Livre (oficial) — **Simulador de custos** (requer login da conta do vendedor; verificado em 06/12/2026: redireciona para identificação/QR, sem tabela pública): <https://www.mercadolivre.com.br/simulador-de-custos> — é a fonte da comissão exata por categoria, do custo dos Envios por peso/faixa/reputação e do custo fixo por logística aplicável ao seu anúncio. O app **não** faz login, scraping nem coleta credenciais: copie os valores que o simulador mostrar para o seu anúncio/categoria nas premissas da calculadora, ou importe a planilha e derive a taxa efetiva (seção 5).
- Mercado Livre (oficial) — Universidade de Vendedores, “Como funcionam as taxas do Mercado Livre?”: <https://vendedores.mercadolivre.com.br/nota/como-funcionam-as-taxas-do-mercado-livre> (Clássico 10–14%, Premium 15–19%, custo fixo por faixa na regra anterior, categorias Livros/Supermercado com tarifa reduzida).
- Mercado Livre (oficial) — Ajuda “Tarifas e faturamento” (1044) e “Quanto custa vender um produto?” (870): tarifa varia por tipo de anúncio, valor e categoria; custo fixo adicional em casos detalhados na tabela oficial da conta.
- Gestor Shop (secundário, 07/05/2026, atual. 05/11/2026) — “Comissões do Mercado Livre em 2026”: custo por logística desde 02/03/2026, custo fixo Flex por faixa, custo dos Envios por preço/reputação, fontes oficiais 870/4726/40538/40545/51251 e Developers “Comissão por vender”.
- Cargoos (secundário, 17/08/2026) — “Tarifa fixa do Mercado Livre”: mudança de março/2026 para custo por peso/dimensões/cubagem no Full/Coleta; degrau dos R$ 79.
