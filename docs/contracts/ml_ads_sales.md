# Contrato do dataset `ml_ads_sales` (Vendas por publicidade / Mercado Ads)

> No app local, período, sobreposição entre arquivos e total da conta seguem [`ads_periods.md`](ads_periods.md).

Relatório **Vendas por publicidade** (Mercado Ads › Relatórios › Vendas por publicidade, `report-sales_report-*.xlsx`).
Leitor: `backend/app/imports/ml_ads_sales_report.py` (`ml_vendas_publicidade/v1`). Publicação e conferência:
`backend/app/imports/ml_reports_service.py`.

Responde para onde vai a receita atribuída: quando o anúncio vendido é o mesmo do patrocinado (`same_listing`), é venda do
próprio anúncio; quando é outro, o anúncio patrocinado trouxe o comprador para outro produto da loja. Nenhum outro
relatório separa as duas coisas por anúncio.

**Grão:** campanha × anúncio patrocinado × anúncio vendido, **para o período inteiro do arquivo** (`ads_sale_pair`). É um
fato de período, não diário: não se divide por dia nem se soma com períodos que se sobrepõem.

**Chave natural:** `<campanha>|<anúncio patrocinado>|<anúncio vendido>|<início>|<fim>`.

## Campos

| Coluna no arquivo | Campo | Tipo | Observação |
|---|---|---|---|
| Desde / Até | `period_start` / `period_end` | data | Valem para o arquivo todo; ver quarentena |
| Campanha | `campaign_name` | texto | Obrigatória; aliases de campanha (renomeações) valem na leitura |
| Título do anúncio patrocinado | `sponsored_title` | texto | Só apresentação; nunca chave de junção |
| Número do anúncio patrocinado | `sponsored_id` | texto | Obrigatório (`MLB…`); a chave entre relatórios é só o número |
| Status do anúncio patrocinado | `sponsored_status` | texto | Do momento da exportação |
| Título / Número do anúncio vendido | `sold_title` / `sold_id` | texto | `sold_id` obrigatório |
| Vendas por publicidade… | `orders` | inteiro ≥ 0 | Pedidos atribuídos; ausente ou fracionário é recusado, nunca zero |
| Receita | `revenue` | decimal | R$ atribuído pelo Mercado Ads (bruto). A moeda não vem no arquivo: lida como R$ |
| (calculado) | `same_listing` | booleano | `true` quando o número do anúncio patrocinado é igual ao do vendido |

Os nomes das colunas casam normalizados (sem acento, minúsculas, quebra de linha como espaço). A linha de total (digitada
ou da Tabela do Excel) é conferência, nunca dado.

## Regras de leitura

1. **Um período por arquivo.** A primeira linha válida fixa o período; linha com outro período vai para a quarentena
   `periodo_diferente`.
2. **Quarentena** (fora dos totais, com o motivo na prévia): `periodo_ilegivel` (datas ilegíveis ou fim antes do início),
   `periodo_diferente`, `anuncio_ausente` (sem número de um dos anúncios) e `valor_invalido` (vendas ou receita ausentes,
   negativas ou que não são número).
3. **Combinação repetida é somada**, não descartada: `orders` e `revenue` se somam, `duplicate_rows` guarda quantas linhas
   a mais houve e a prévia avisa. Nada da receita se perde.
4. Dinheiro em `Decimal`; o arquivo nunca é alterado.

## Publicação e períodos

O relatório vale para um período fechado e a receita de dois períodos que se sobrepõem seria contada duas vezes.

| Situação do novo período contra os publicados | O que acontece |
|---|---|
| Mesmo início e mesmo fim | **Substitui** a versão anterior por inteiro (o Mercado Livre revisa a atribuição, e uma campanha renomeada vira outra chave: manter as duas contaria a receita em dobro) |
| Mesmo início, fim anterior e dentro do mesmo mês (01–07/12 → 01–14/12) | O mais curto é **substituído** (acompanhamento do mês em andamento) |
| Qualquer outra sobreposição | **Recusada** com a explicação, nunca somada |
| Sem sobreposição | Publica ao lado dos demais |

A versão substituída é revertida depois que a nova publica, e os dados dela saem do banco (ADR 0019). Os fatos guardam
`workspace_id` e `profile_id` para que os aliases de campanha valham na leitura.

## Conferência na prévia

Receita por campanha do arquivo contra a receita do relatório de campanha (`ml_campaign_summary`) **do mesmo período
exato**:

- `confere`: todas as campanhas comparadas iguais (tolerância: o maior entre R$ 0,05 e 0,01% da campanha) e nenhuma
  campanha só de um lado.
- `diverge`: com o número de campanhas iguais, as que só aparecem de um lado e a maior diferença. Não é erro de leitura:
  mostra onde o Mercado Livre não separou a venda por anúncio, ou onde o arquivo foi filtrado.
- `sem_base`: ainda não há relatório de campanha daquele período para conferir.

No arquivo real testado, a receita das 11 campanhas conferiu com o relatório de campanha.

## Onde aparece

- Laboratório SQL: tabela `ads_vendas_publicidade` e as consultas prontas `ads_receita_propria_vs_outros` e
  `ads_anuncios_que_vendem_outros` (`docs/contracts/lab.md`).
- Glossário: fonte **Vendas por publicidade** (`metrics/glossary.yml`).
- A tela **Anúncios de Ads** (`docs/contracts/ads_intelligence.md`) usa o relatório de anúncios patrocinados (`ml_ads`);
  este dataset ainda não alimenta o painel. Quando uma venda do anúncio vem de outro produto, o ROAS do anúncio
  patrocinado inclui essa receita: por isso retorno alto com poucos pedidos pede conferência aqui.

## O que o dataset não afirma

Receita e pedidos são os atribuídos pelo Mercado Ads: não são lucro, não provam que a venda só aconteceu por causa do
anúncio e a janela de atribuição não vem no arquivo.
