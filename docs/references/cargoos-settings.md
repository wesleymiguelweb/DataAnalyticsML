# Configurações importantes (Cargoos) — transcrição e implementação

Origem: três capturas enviadas pelo usuário em 06/12/2026. As imagens foram recebidas embutidas na conversa e **não vieram como arquivos** na pasta de uploads, por isso não são copiadas como binários; abaixo está a transcrição fiel dos rótulos/valores visíveis. Implementação: campos persistidos em `CompanyProfile` (`backend/app/company/profile.py`), via `PUT /api/v1/company/profile`, tela em Dados da Empresa (`CompanyProfileView`).

## Custos gerais — “Impostos e embalagem que valem para todo o negócio”

| Campo (rótulo da tela) | Valor na captura | Implementação |
|---|---|---|
| Regime tributário — “Base de imposto usada nos cálculos de lucro. Mudar a alíquota recalcula os meses anteriores.” | MEI (Isento) | `tax_regime=mei` (novo) + `effective_tax_rate_percent` existente |
| Competência da DRE — “O mês em que cada venda entra no relatório.” | Emissão da nota fiscal (opções: Aprovação do pedido / Emissão da nota fiscal) | `dre_competence=invoice_issuance\|order_approval` persistido |
| Embalagem efetiva — “Valor aplicado hoje nos relatórios.” | (campo de valor) | `packaging_cost`; vira padrão da Calculadora |
| Distribuir custo de Ads nos pedidos — “Ligado: cada pedido mostra uma estimativa do Ads do dia. Desligado: o Ads fica na DRE e em Publicidade.” | Ligado | `distribute_ads_cost_to_orders` persistido |
| Separar publicidade do lucro — “Ligado: publicidade em linha à parte. Desligado: já entra no lucro líquido.” | Ligado | `separate_advertising_from_profit` persistido |
| Descontar Ads do lucro no Dashboard — “Ligado: o card Lucro das vendas já sai descontado do Ads do período.” | Ligado | `deduct_ads_from_dashboard_profit` persistido |

> Escopo honesto: competência da DRE e os toggles de Ads são **persistidos e exibidos**; a DRE continua pela data do pedido da planilha até existir origem com data de emissão/conclusão do pedido. Nenhum toggle inventa data ou rateio novo.

## Custos do Full — “Quanto você paga para operar no Full”

| Campo | Valor na captura | Implementação |
|---|---|---|
| Usar distribuição terceirizada / Prep Center — “Aplica a taxa terceirizada no lugar da coleta própria.” | Desligado | `full_outsourced_distribution` |
| Custo da coleta por m³ — “Usado na calculadora e no lucro até a fatura fechar.” | R$ 70,00 | `full_collection_cost_per_m3` |
| Itens por m³ — “Usado na calculadora e nos produtos sem medidas.” | 50 | `full_items_per_m3` |
| Pagar coleta para galpão — “Inclui o custo de levar os itens até o galpão do Full.” | Ligado | `full_pay_collection_to_warehouse` |

Derivação exposta pela API: `full_collection_cost_per_unit = custo por m³ / itens por m³` (70,00 / 50 = **R$ 1,40/un**), oferecida na Calculadora como premissa aplicável à coleta do Full.

## Custos do Flex — “Quanto você paga por entrega no Flex”

| Campo | Valor na captura | Implementação |
|---|---|---|
| Usar distribuição terceirizada / Prep Center — “Substitui a transportadora pelo custo terceirizado.” | Desligado | `flex_outsourced_distribution` |
| Transportadora | R$ 12,99 | `flex_carrier_cost`; oferecida na Calculadora como custo fixo aplicável do Flex |

## Menu lateral das capturas (referência)

Configurações gerais: Conta · Contas de Marketplace · Custos gerais · Planos e créditos · Integrações externas · Privacidade e segurança. Mercado Livre: Padrões de anúncio · Envio Full · Envio Flex. No Dash, essas seções viram painéis dentro de **Dados da Empresa** (mesma tela de perfil), sem criar rotas de conta/integração inexistentes.
