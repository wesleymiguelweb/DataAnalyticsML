# Contrato do dataset `ml_listing_prices` (Planilha de preços dos anúncios / Mercado Livre)

Planilha **Anúncios › Modificar em massa › Preços**, a que o Mercado Livre gera para editar preços em massa. Conferida
contra a exportação real de 03/12/2026: 315 linhas de 234 anúncios. Leitor:
`backend/app/imports/ml_listing_prices_report.py`. O app só lê esta planilha. Nunca devolve nem altera preço
(AGENTS.md §5.3 e §10.8).

**Grão:** anúncio × variação × data de captura (`listing_variation_snapshot`). É um **retrato**: vale para o dia da
captura, não para um período.

**Chave natural:** `precos|<dia da captura>|<ID do anúncio>|<ID da variação>`. Nova captura no mesmo dia substitui a
anterior por chave, e a anterior é apagada (ADR 0019). Dias diferentes ficam lado a lado e formam o histórico de preço.

**Data da captura** (ADR 0018). A precedência é:
1. Informada pelo vendedor na importação (`captured_on`, formato `AAAA-MM-DD`, sem data futura). O informado vence o nome
   do arquivo, para que um arquivo renomeado possa ser corrigido. Quando os dois existem, o aviso mostra o que o nome
   indicava. `captured_source = informed`.
2. Nome que o ML dá ao arquivo: `Anuncios-AAAA_MM_DD-HH_MM`. `captured_source = file_name`.
3. Sem nenhum dos dois, a prévia responde `needs: ["captured_on"]` e a tela pede o dia; o arquivo não é recusado.

A data da última gravação do xlsx (`docProps.modified`) **não** é usada como captura, porque abrir e salvar o arquivo a
muda. No arquivo real, ela era 04/12 20:25 para uma captura de 03/12 16:29. Ela aparece só como pista na mensagem.
O dia informado entra na identidade do lote.

**Planilha tratada:** os rótulos em português (linha 4) servem de cabeçalho quando o vendedor apaga as linhas de
códigos e de ajuda. "Preço competitivo…" é reconhecido pelo começo do texto, e os cabeçalhos de atacado aceitam o
sufixo numérico que o Excel põe em nome repetido. A quantidade mínima do atacado é gravada sem notação científica
(`10`, não `1E+1`).

**Reconhecimento:** pela aba `Anúncios` e pelos códigos da primeira linha (`ITEM_ID`, `PRICE`, `CURRENCY_ID`,
`COMPETITIVE_PRICE`), que não mudam com o idioma. Linhas de dado são as que têm `ITEM_ID` = 3 letras + dígitos; as
linhas de cabeçalho, obrigatoriedade e ajuda ficam de fora.

## Campos

| Código | Campo | Tipo | Observação |
|---|---|---|---|
| `FAMILY_ID`, `PRODUCT_NUMBER` | `family_id`, `product_number` | texto | Guardados como vieram |
| `ITEM_ID` | `listing_id` | texto | Obrigatório. `listing_key` = só os dígitos |
| `VARIATION_ID`, `VARIATIONS` | `variation_id`, `variation` | texto | Vazio é válido (sem variação) |
| `TITLE` | `title` | texto | Só para exibir; nunca chave de junção |
| `PRICE` | `price` | decimal | Obrigatório. Sem preço vai para a quarentena |
| `SALE_PRICE` | `sale_price` | decimal | Igual ao preço não é promoção |
| `COMPETITIVE_PRICE` | `competitive_price` | decimal | Preço nos **outros canais** do vendedor (ver abaixo) |
| `CURRENCY_ID` | `currency` | texto | Símbolo; só `R$` (BRL) é aceito |
| `TIERED_PRICING_*` | `tiers[]` | lista | Atacado: quantidade > 0 e preço > 0 |
| `TIERED_PRICING_TAX_INCLUSION_TYPE` | `tax_inclusion` | texto | Guardado como veio |

Campos calculados:
- `on_sale`: `sale_price < price`.
- `paid_price`: o preço de promoção quando há promoção; senão, o preço.
- `channel_gap_pct`: `(paid_price − competitive_price) ÷ competitive_price × 100`, em pontos percentuais com 2 casas,
  ou `null` sem preço competitivo.
- `above_channel`: `channel_gap_pct > 0`.

## Regras de leitura (testes em `tests/test_listing_prices.py`)

1. Traço ou célula vazia é ausente (`null`), nunca zero.
2. A quarentena recebe: moeda diferente de R$ (`moeda_nao_suportada`), número ilegível (`valor_ilegivel`), linha sem
   preço (`sem_preco`) e anúncio × variação repetido no arquivo (`linha_repetida`).
3. **Preço competitivo não é concorrência.** Segundo a própria planilha, é o preço que o ML encontrou nos outros
   canais onde o vendedor também vende. Acima dele, o anúncio pode perder benefícios de exposição. Nunca é rotulado
   como preço de concorrente.
4. **Padrão dominante:** quando 30% ou mais das linhas têm a mesma razão preço competitivo ÷ preço pago, o valor parece
   regra (um canal com desconto fixo), não preço observado. O resultado é um aviso. No arquivo real, 0,80 aparece em
   187 de 315 linhas (59,4%).
5. **Recorte:** o download pode ser filtrado no ML. As contagens valem para os anúncios do arquivo, não para a loja.
   No arquivo real, foram 234 de cerca de 6.200 anúncios.

## Uso

- Rotina de análise (`routine.md`): resumo do retrato mais recente até o fim da janela, com anúncios, com preço em
  outros canais, acima dele e diferença mediana.
- O retrato é `stale` se tiver mais de 7 dias na data final da janela.
- Não entra em receita, margem nem preço realizado. Preço da planilha é preço de vitrine na captura.
