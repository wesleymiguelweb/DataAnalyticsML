# ADR 0009 — Mercado Livre read-only opcional; `modo sem vínculo` continua obrigatório

## Estado
Aceito. Transporte read-only `GET` implementado; **não conecta Conta A/B real; não persiste sync; não escreve no ML**.

## Contexto
`modo sem vínculo` deve funcionar sem conta, OAuth, senha, credenciais ML, seller ID ou chamadas externas. Integração ML é aditiva read-only. Conta A `developer_reference` != Conta B `analyzed`. Não inventar endpoint/scope/permissão. Segredos só env/vault, nunca frontend/log/git. Refresh token rotativo uso único exige serialização + persistência atômica. Mercado Pago != OAuth ML. Nada escreve no ML.

## Decisão
- Manter `MercadoLivreConfig.enabled=false`; `modo sem vínculo` independente.
- `MercadoLivreClient` faz somente `GET` em `VERIFIED_PATHS`/regex verificados; JSON `Decimal`; `null`!=zero; sem fake/unavailable->zero.
- **Vendas read-only:** `GET /users/me`; `GET /orders/$ORDER_ID`; `GET /orders/search`; `GET /orders/$ORDER_ID/discounts`,`product`,`feedback`,`shipments`; `GET /feedback/$FEEDBACK_ID`; `order_items`,`payments`,`shipping` raw; `GET /shipments/$SHIPMENT_ID`,`items`,`orders`,`costs`,`payments`,`history`,`lead_time`,`sla`; `x-format-new`/`X-New-Domain`; `GET /shipment_statuses`; `GET /collections/$PAYMENT_ID`. Sem escrita/feedback/cancel/shipping; sem revenue inventada.
- **Product Ads read-only não legado:** `GET /advertising/advertisers` `PADS`; `GET /advertising/advertisers/bonifications`; `product_ads/ad_groups/search`,`ad_groups/$AD_GROUP_ID`,`ad_groups/$AD_GROUP_ID/ads`,`product_ads/campaigns/search`,`product_ads/campaigns/$CAMPAIGN_ID`,`campaigns/$CAMPAIGN_ID/ad_groups/metrics`; `api-version`; `family_id`/`catalog_product_id`/`item_id`/`ad_group_id`; raw `Decimal`; sem `product_ads*` legado/404; sem escrita/orçamento; `ACOS`/`ROAS`/`TACOS` fora.
- Chamada real só com `MERCADOLIVRE_ENABLED=true`, `access_token`, endpoint verificado; base `https://api.mercadolibre.com`; `Authorization: Bearer` em header; `Accept`; `verify=True`; `follow_redirects=false`; timeout; retry limitado para `429`/`5xx`; backoff exponencial + jitter; `Retry-After`; sem token em URL/log; `repr=False`.
- `client_id`+`client_secret` sozinhos não bastam para `GET`; access token obrigatório.
- OAuth read-only: `build_authorization_url`, `state`, `redirect_uri`, PKCE; sem `write`; `exchange_code_for_token` `grant_type=authorization_code` em body; `client_secret` não logado; `refresh_access_token` não implementado até atomicidade/serialização/rotação.
- Não adicionar endpoints não verificados, webhooks, Mercado Pago, writes sem doc oficial atual + scope + contrato + testes + revisão; não usar endpoints legados de Product Ads; não consolidar Conta A/B; não somar moedas sem política.
- `docs/MCP.md` produto read-only separado; ML MCP oficial dev-only só documentação.

## Consequências
`modo sem vínculo` não muda; testes usam `httpx.MockTransport`; sem produção exposta; sem escrita externa; novas capacidades em entregas pequenas com ADR se reverter boundary.
