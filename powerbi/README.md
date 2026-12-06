# Power BI / DAX

Esta pasta contém o contrato inicial de exportação DAX. O Power BI é opcional e não é requisito para o funcionamento das telas internas.

## Modelo tabular esperado

Dimensões conformadas: `DimDate`, `DimWorkspace`, `DimProfile`, `DimSource`, `DimProduct`, `DimSKU`, `DimListing`, `DimCampaign`, `DimAdGroup`, `DimCurrency`.

Fatos separados por processo: `FactSalesDaily`, `FactSkuProfitabilityDaily`, `FactAdsDaily`, `FactSkuAdsAllocationDaily`, `FactInventorySnapshot` e, quando exigido, fatos financeiros de liquidação e lançamentos.

Cada dimensão deve ter chave única. Relacionamentos padrão são 1:* da dimensão para o fato, com direção única, salvo justificativa documentada. O adaptador deve preservar `workspace_id` e políticas de acesso/RLS.

## Regras DAX

1. Gerar medidas a partir de `metrics/metric_catalog.yml`; `measures.dax` é exemplo de referência, não segunda fonte de verdade.
2. Manter medidas como medidas, não colunas calculadas quando dependem do contexto de filtro.
3. Usar `DIVIDE` para razões e deixar BLANK quando o denominador for zero/ausente.
4. Não somar fatos de grãos diferentes nem incluir pai e filhos simultaneamente.
5. Testar ACOS/TACOS/ROAS/CPC/CTR/contribuição contra a mesma fixture e filtros do backend.
6. Não usar DAX para preencher dados que a fonte não fornece.

## MCP de autoria Power BI

Opcional para quem possui Power BI/Fabric e permissões adequadas. A Microsoft documenta um Power BI Authoring MCP para criar/refatorar tabelas, colunas, medidas, relações, funções de segurança e executar consultas DAX de validação. Usar primeiro em cópia/sandbox do modelo, com branch/controle de versão; não conectar diretamente a um workspace compartilhado de produção.

O MCP de autoria é para construir e validar modelos. Para perguntas de negócio sobre modelos publicados, seguir a opção de consumo recomendada atualmente pela Microsoft (Fabric IQ), sem reutilizar o MCP de autoria como ferramenta de consulta final.

Referências:
- Formatos personalizados do Power BI: https://learn.microsoft.com/en-us/power-bi/create-reports/desktop-custom-format-strings
- DAX overview: https://learn.microsoft.com/pt-br/dax/dax-overview
- DAX Query View: https://learn.microsoft.com/en-us/power-bi/transform-model/dax-query-view
- Power BI MCP overview: https://learn.microsoft.com/pt-br/power-bi/developer/mcp/mcp-servers-overview
- Power BI Authoring MCP: https://learn.microsoft.com/pt-br/power-bi/developer/mcp/power-bi-authoring-mcp


## Regras específicas de escopo e rateio

- `[TACOS - Profile]` retorna `BLANK()` quando há filtro por campanha, grupo, anúncio, publicação ou SKU, pois receita total do perfil não é automaticamente atribuível ao elemento filtrado.
- `[TACOS - SKU - Verified Mapping]` usa apenas valores de gasto mapeados ao SKU e não estimados.
- `[TACOS - SKU - Including Estimates]` inclui rateios estimados e deve ser exibido com identificação visual explícita de estimativa.
- As medidas de contribuição após Ads têm versões de mapeamento verificado e incluindo estimativas. Não apresentar a versão estimada como rentabilidade real.
- Não usar medida de campanha para dividir por receita total do perfil e rotular o resultado como TACOS da campanha.


O catálogo retorna percentuais em pontos percentuais; por exemplo, `7.2` significa `7,2%`. As medidas DAX multiplicam a razão por 100 e o modelo deve usar formato literal `0.00"%"`, nunca o formato percentual que multiplicaria novamente.
