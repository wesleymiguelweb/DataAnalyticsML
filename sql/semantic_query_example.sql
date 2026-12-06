-- Exemplo ilustrativo: ACOS/ROAS no grão de campanha, como razão entre somas.
-- TACOS não está nesta consulta porque o resultado é de campanha; a receita
-- total usada em TACOS é do perfil e não deve ser atribuída automaticamente
-- à campanha filtrada. Consulte o segundo exemplo ao final para TACOS de perfil.
-- `gold.mart_ads_daily_non_overlapping` representa uma view/mart canônica
-- que seleciona um único nível de publicidade por escopo/tempo, sem somar
-- simultaneamente o pai (campanha) e seus filhos (grupos/anúncios).
-- Os valores devem ser bind parameters enviados pelo SQLAlchemy, nunca interpolados.

SELECT
    campaign_id,
    currency_code,
    SUM(actual_spend_amount) AS ads_spend_amount,
    SUM(attributed_revenue_amount) AS attributed_revenue_amount,
    SUM(actual_spend_amount)
        / NULLIF(SUM(attributed_revenue_amount), 0) * 100 AS acos_percent,
    SUM(attributed_revenue_amount)
        / NULLIF(SUM(actual_spend_amount), 0) AS roas_multiple,
    MAX(data_as_of) AS data_as_of
FROM gold.mart_ads_daily_non_overlapping
WHERE workspace_id = :workspace_id
  AND profile_id = :profile_id
  AND reporting_date >= :date_from
  AND reporting_date < :date_to_exclusive
  AND currency_code = :currency_code
  AND campaign_id = ANY(:campaign_ids)
GROUP BY campaign_id, currency_code
ORDER BY ads_spend_amount DESC;

-- NÃO fazer:
-- AVG(daily_acos_percent) AS acos_percent
-- A média simples de percentuais diários não representa o ACOS do período.
-- Também não fazer JOIN direto de vários fatos transacionais sem pré-agregar
-- cada fato ao mesmo grão, pois isso multiplica receitas e custos.


-- TACOS: consulta separada e exclusivamente no grão do perfil.
-- Os dois fatos são pré-agregados separadamente antes do JOIN para evitar fan-out.
WITH ads_profile AS (
    SELECT
        profile_id,
        currency_code,
        SUM(actual_spend_amount) AS ads_spend_amount
    FROM gold.mart_ads_daily_non_overlapping
    WHERE workspace_id = :workspace_id
      AND profile_id = :profile_id
      AND reporting_date >= :date_from
      AND reporting_date < :date_to_exclusive
      AND currency_code = :currency_code
    GROUP BY profile_id, currency_code
),
sales_profile AS (
    SELECT
        profile_id,
        currency_code,
        SUM(net_sales_amount) AS net_sales_amount
    FROM gold.mart_sales_daily
    WHERE workspace_id = :workspace_id
      AND profile_id = :profile_id
      AND reporting_date >= :date_from
      AND reporting_date < :date_to_exclusive
      AND currency_code = :currency_code
    GROUP BY profile_id, currency_code
)
SELECT
    ads_profile.profile_id,
    ads_profile.currency_code,
    ads_profile.ads_spend_amount,
    sales_profile.net_sales_amount,
    ads_profile.ads_spend_amount
        / NULLIF(sales_profile.net_sales_amount, 0) * 100 AS tacos_percent
FROM ads_profile
JOIN sales_profile
  ON sales_profile.profile_id = ads_profile.profile_id
 AND sales_profile.currency_code = ads_profile.currency_code;

-- Se vendas não existirem/completude não for comprovada, o serviço semântico
-- deve retornar unavailable/partial, não substituir net_sales por zero.
