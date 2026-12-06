# Mercado Livre — integração opcional read-only + MCP oficial

## Reconciliação `AGENTS §9`, `docs/MCP.md`, `docs/02`, `docs/08`, `docs/TECHNICAL_RESOURCES`, `docs/adr`

- **`modo sem vínculo` OBRIGATÓRIO.** Planilhas/CSV/XLSX funcionam **sem conta, sem OAuth, sem senha, sem credenciais ML, sem seller ID, sem chamadas externas**. `marketplace_account_id` opcional. **Nada aqui é exigido.**
- **OAuth ML OPCIONAL, read-only, aditivo.** Sem escrita no ML; sem expor produção; sem segredo. **Não gera custo por conta própria; não prometer ML grátis/sem limite; verificar termos atuais.**
- **Não inventar endpoint/permissão/scope.** Verificar **documentação oficial atual** do Mercado Livre: `OAuth 2.0`, `/users/me`, `oauth/token`, `authorization`, `scope`, `rate limit/429`, `pagination` (`scroll_id` vs `offset/limit`), `webhooks`, `product_ads`, **não legado**, `Mercado Pago` ≠ ML OAuth.
- **`AGENTS §9`:** identidade `/users/me`; **`client_secret`/tokens NUNCA frontend/log/git; token vault; refresh rotativo uso único + serializado + atômico**; 429 backoff+jitter+concorrência; **sync idempotente + cursor persistido**; webhook validar+persistir+background; **frete cotação≠cobrança**; **ML≠Mercado Pago**; sem escrita.

## Dois universos (não misturar)

- **Conta A `developer_reference`:** info disponível p/ desenvolvedores + verificar docs; read-only; **NÃO origem das análises de vendas**.
- **Conta B `analyzed`:** **todas análises de vendas/relatórios vêm de OUTRA conta + bases Excel geradas nos seus períodos**; `modo sem vínculo`; **não misturar Conta A/B; não consolidar entre sellers**; `period`,`data_as_of`,`not real-time`,`original read-only`.
- `workspace`,`profile`,`data_source`,`marketplace_account`,`origin`,`not mixed`,`not invented`.

## `backend/app/integrations/mercadolivre` (read-only opcional; NÃO conecta Conta A/B; sem chamada por padrão; NÃO inventa; NÃO escreve; ver ADR 0009)

- `__init__`,`accounts`,`config`,`errors`,`client`,`oauth`.
- `MercadoLivreConfig.from_env`: `MERCADOLIVRE_ENABLED`(false),`CLIENT_ID`,`CLIENT_SECRET`,`REDIRECT_URI`,`ACCESS_TOKEN`,`REFRESH_TOKEN`,`ACCOUNT_ID`,`ACCOUNT_ROLE`,`SITE_ID`,`CURRENCY`,`TIMEZONE`,`BASE_URL`; sem segredo em código/git/frontend/log; `not expose`; `repr=False`.
- `MercadoLivreClient`: read-only `GET`, `httpx`, `Decimal` JSON, `NotConfiguredError`,`UnverifiedEndpointError`,`MercadoLivreAPIError`, `_backoff_seconds` 429+jitter, `Retry-After`, retry limitado, `modo sem vínculo` independente. **Sem chamada externa por padrão; chamada real só `MERCADOLIVRE_ENABLED=true` + `access_token` + endpoint verificado; não escreve no ML.**
- **Vendas read-only:** `GET /users/me`; `GET /orders/$ORDER_ID`; `GET /orders/search`; `GET /orders/$ORDER_ID/discounts`; `GET /orders/$ORDER_ID/product`; `GET /orders/$ORDER_ID/feedback`; `GET /feedback/$FEEDBACK_ID`; `order_items`,`payments`,`shipping` em payload; `GET /orders/$ORDER_ID/shipments` + `X-New-Domain`; `GET /shipments/$SHIPMENT_ID`,`items`,`orders`,`costs`,`payments`,`history`,`lead_time`,`sla` + `x-format-new`; `GET /shipment_statuses`; `GET /collections/$PAYMENT_ID`. Sem POST/PUT/DELETE; sem `null`->zero; sem revenue/faturamento automático; status/cancelled/refund raw; `206`/partial incompleto não vira zero; `204`->None. **Mercado Pago separado.**
- **Product Ads read-only (não legado):** `GET /advertising/advertisers` `product_id=PADS` + `Api-Version=1`; `GET /advertising/advertisers/bonifications` (`bonificacoes-para-product-ads`; `bonification[]`; `ACTIVE`/`INACTIVE`; `Certification`/`Seller-startup-program`/`Smart-benefit`/`Manual`; `amount`/`balance` `Decimal`; `campaign_id=0` account-level raw; empty list 200!=erro; sem escrita); `GET /advertising/$ADVERTISER_SITE_ID/advertisers/$ADVERTISER_ID/product_ads/ad_groups/search` `filters[item_ids]` + `api-version=2`; `GET /advertising/$ADVERTISER_SITE_ID/product_ads/ad_groups/$AD_GROUP_ID`; `GET /advertising/$ADVERTISER_SITE_ID/advertisers/$ADVERTISER_ID/product_ads/campaigns/search`; `GET /advertising/$ADVERTISER_SITE_ID/product_ads/campaigns/$CAMPAIGN_ID`; `GET /advertising/$ADVERTISER_SITE_ID/product_ads/campaigns/$CAMPAIGN_ID/ad_groups/metrics`; `GET /advertising/$ADVERTISER_SITE_ID/product_ads/ad_groups/$AD_GROUP_ID/ads`. `ad_group_id`,`advertiser_id`,`site_id`,`family_id`,`catalog_product_id`,`item_id`,`campaign_id`; `date_from`/`date_to`; `metrics`; `limit+offset<=10000`; `scroll_id` não misturado; endpoints legados `product_ads/items`,`product_ads/ads/search`,`product_ads*/metrics` removidos 404 não usados; sem escrita/orçamento; `ACOS`/`ROAS`/`TACOS` recalculados fora sem inventar
- `oauth.build_authorization_url`(`authorize_base` required,`state`, sem default inventado; PKCE `S256`/`plain`; sem `write`); `exchange_code_for_token` POST body `grant_type=authorization_code`,`client_secret`,`code`,`redirect_uri`,`code_verifier`, sem log; `refresh_access_token` `NotImplementedError` até refresh rotativo uso único serializado + atômico; sem segredo.
- `AccountRole`,`ensure_not_mixed`.
- `tests/test_mercadolivre_integration.py`. **MockTransport; não conecta Conta A/B; `not write`, `not invented`.**

## Mercado Livre MCP Server OFICIAL (verificado `https://developers.mercadolibre.com.br/pt_br/server-mcp`, 2026-09-10)

**Trilha separada de DOCUMENTAÇÃO; não é fonte de dados de venda.**

- **MCP Server do Mercado Livre**, protocolo aberto; **cliente MCP** + **conta ML**; **OAuth 2.0 direto pelo cliente**; 1ª conexão abre browser, escolher país, autorizar, redirecionar; **credenciais automáticas; NÃO precisa token manual**; nada é inventado.
- **HTTP remoto `https://mcp.mercadolibre.com/devsite/v1/mcp`.** Ex. Claude `claude mcp add --transport http mercadolibre-devsite-mcp https://mcp.mercadolibre.com/devsite/v1/mcp -s user`; JSON `mcpServers`; Codex `[mcp_servers.mercadolibre-mcp-server]`; Cursor/Windsurf/Gemini/Cline; `npx -y mcp-remote ...`. **URL exata verificar; há inconsistência `.../devsite/v1/mcp` vs `.../mcp`; preferir `/devsite/v1/mcp`.**
- **Tools só `search_documentation`(`query` req,`language` req pt_br/es_ar/en_us,`siteId` opt MLA/MLB/MLM,`limit`,`offset`) e `get_documentation_page`(`path` req,`language` req,`siteId` opt).** **NÃO expõe `orders`/`listings`/vendas; NÃO é `docs/MCP.md`.** Usar p/ verificar doc oficial atual + `AGENTS §9` + modelagem sem inventar.
- **`docs/MCP.md` (MCP do produto read-only seller data) é OUTRA coisa; NÃO implementado.** MCPs `postgres-dev`,`powerbi-authoring-local`,Context7 são **desenvolvimento**, não ML.
- **Erros:** OAuth não concluído/janela fechada, sessão expirada, cliente sem OAuth, URL errada; reconectar; concluir OAuth; URL exata; atualizar cliente.
- **Não conecta Conta A/B; sem segredo no chat; sem expor produção.**

## Não verificado (não afirmar)

Vendas + Product Ads read-only listados acima implementados/verificados por docs + `MockTransport`, **não por conta real**. Scopes da conta, webhooks, Mercado Pago, `fatura`, `settlement`, `estoque`, persistência/sync idempotente, `fact_*`/`dim_*`

## Próximo (não implementado)

Confirmar + **ADR** + verificar doc oficial atual + scopes Conta A + sem segredo; opcionalmente registrar ML MCP oficial **dev-only** no `opencode.jsonc` (não editado). Manter **Conta B + `modo sem vínculo` + Excel por período** + **P0 + `fact_*`/`dim_*`.**
