from __future__ import annotations

from decimal import Decimal

import httpx
import pytest

from backend.app.integrations.mercadolivre import (
    AccountRole,
    MercadoLivreClient,
    MercadoLivreConfig,
    NotConfiguredError,
)
from backend.app.integrations.mercadolivre.accounts import ensure_not_mixed
from backend.app.integrations.mercadolivre.errors import UnverifiedEndpointError
from backend.app.integrations.mercadolivre.oauth import (
    build_authorization_url,
    exchange_code_for_token,
)


def test_disabled_by_default_no_call() -> None:
    client = MercadoLivreClient(MercadoLivreConfig())  # `modo sem vínculo`
    with pytest.raises(NotConfiguredError):
        client.get_me()


def test_enabled_without_secret_raises_no_invent() -> None:
    client = MercadoLivreClient(MercadoLivreConfig(enabled=True))
    with pytest.raises(NotConfiguredError):
        client.get_me()


def test_only_get_readonly_and_verified_paths() -> None:
    cfg = MercadoLivreConfig(enabled=True, access_token="x") 
    client = MercadoLivreClient(cfg, sleep=lambda _: None)
    with pytest.raises(UnverifiedEndpointError):
        client._request("GET", "/orders/not-a-real-endpoint")
    with pytest.raises(UnverifiedEndpointError):
        client._request("POST", "/users/me")


def test_get_me_readonly_with_mock_transport_no_real_call() -> None:
    cfg = MercadoLivreConfig(enabled=True, access_token="x", base_url="https://api.mercadolibre.com") 
    seen: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["method"] = request.method
        seen["path"] = request.url.path
        seen["authorization"] = request.headers.get("Authorization", "")
        seen["query"] = request.url.query.decode()
        return httpx.Response(200, json={"id": 1, "site_id": "MLB", "country_id": "BR"})

    client = MercadoLivreClient(cfg, transport=httpx.MockTransport(handler), sleep=lambda _: None)
    assert client.get_me()["site_id"] == "MLB"
    assert seen == {"method": "GET", "path": "/users/me", "authorization": "Bearer x", "query": ""}


def test_get_me_retries_429_with_mock_transport() -> None:
    cfg = MercadoLivreConfig(enabled=True, access_token="x") 
    calls = {"n": 0}
    slept: list[float] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(429, headers={"Retry-After": "0"}, json={"message": "rate"})
        return httpx.Response(200, json={"id": 1})

    client = MercadoLivreClient(
        cfg,
        transport=httpx.MockTransport(handler),
        max_attempts=2,
        sleep=slept.append,
    )
    assert client.get_me()["id"] == 1
    assert calls["n"] == 2
    assert slept == [0.0]


def test_client_secret_alone_is_not_access_token() -> None:
    cfg = MercadoLivreConfig(enabled=True, client_id="cid", client_secret="secret") 
    client = MercadoLivreClient(cfg, sleep=lambda _: None)
    with pytest.raises(NotConfiguredError):
        client.get_me()


def test_config_repr_hides_secrets() -> None:
    cfg = MercadoLivreConfig(
        enabled=True,
        client_id="cid",
        client_secret="secret", 
        access_token="token", 
        refresh_token="refresh", 
    )
    assert "secret" not in repr(cfg)
    assert "token" not in repr(cfg)
    assert "refresh" not in repr(cfg)


def test_accounts_not_mixed() -> None:
    ensure_not_mixed(AccountRole.DEVELOPER_REFERENCE, AccountRole.DEVELOPER_REFERENCE)
    with pytest.raises(ValueError):
        ensure_not_mixed(AccountRole.DEVELOPER_REFERENCE, AccountRole.ANALYZED)


def test_oauth_build_url_requires_state_no_call() -> None:
    url = build_authorization_url(
        client_id="cid", redirect_uri="http://localhost", state="s", authorize_base="https://example.invalid/authz"
    )
    assert "state=s" in url and "response_type=code" in url
    with pytest.raises(ValueError):
        build_authorization_url(
            client_id="cid", redirect_uri="http://localhost", state="", authorize_base="https://example.invalid/authz"
        )


def test_oauth_exchange_code_for_token_posts_body_with_mock_transport() -> None:
    seen: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["method"] = request.method
        seen["path"] = request.url.path
        seen["content_type"] = request.headers.get("Content-Type", "")
        body = request.content.decode()
        seen["body"] = body
        return httpx.Response(200, json={"access_token": "at", "refresh_token": "rt", "expires_in": 21600})

    payload = exchange_code_for_token(
        code="code",
        client_id="cid",
        client_secret="secret", 
        redirect_uri="http://localhost",
        token_url="https://api.mercadolibre.com/oauth/token",
        transport=httpx.MockTransport(handler),
    )
    assert payload["access_token"] == "at"
    assert seen["method"] == "POST"
    assert seen["path"] == "/oauth/token"
    assert seen["content_type"].startswith("application/x-www-form-urlencoded")
    assert "grant_type=authorization_code" in seen["body"]
    assert "client_secret=secret" in seen["body"]
    assert "redirect_uri=http%3A%2F%2Flocalhost" in seen["body"]


def _cfg() -> MercadoLivreConfig:
    return MercadoLivreConfig(enabled=True, access_token="x", base_url="https://api.mercadolibre.com")


def test_sales_readonly_decimal_no_null_to_zero() -> None:
    order_body = b'{"id":2000003508897196,"total_amount":129.95,"paid_amount":129.95,"order_items":[{"item":{"id":"MLB2608564035","title":"Camiseta","seller_sku":null},"quantity":1,"unit_price":129.95,"sale_fee":14.29,"gross_price":129.95,"currency_id":"BRL"}],"payments":[{"id":21463688923,"transaction_amount":129.95,"currency_id":"BRL","status":"approved"}],"status":"paid","currency_id":"BRL"}'

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/orders/2000003508897196":
            return httpx.Response(200, content=order_body, headers={"Content-Type": "application/json"})
        if request.url.path == "/orders/search":
            assert request.url.params["seller"] == "478055419"
            assert request.url.params["order.status"] == "paid"
            return httpx.Response(200, content=order_body, headers={"Content-Type": "application/json"})
        return httpx.Response(404)

    client = MercadoLivreClient(_cfg(), transport=httpx.MockTransport(handler), sleep=lambda _: None)
    order = client.get_order(2000003508897196)
    assert order["total_amount"] == Decimal("129.95")
    assert order["order_items"][0]["unit_price"] == Decimal("129.95")
    assert order["order_items"][0]["item"]["seller_sku"] is None
    assert order["payments"][0]["transaction_amount"] == Decimal("129.95")
    assert isinstance(order["total_amount"], Decimal)
    assert client.search_orders(seller=478055419, order_status="paid")["total_amount"] == Decimal("129.95")


def test_order_id_rejects_path_injection() -> None:
    client = MercadoLivreClient(_cfg(), sleep=lambda _: None)
    with pytest.raises(ValueError):
        client.get_order("1/discounts")
    with pytest.raises(ValueError):
        client.get_order("abc")


def test_shipments_payments_feedback_readonly_endpoints_mock() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/orders/1/shipments":
            assert request.headers["X-New-Domain"] == "true"
            return httpx.Response(200, json=[{"id": 41297142475, "type": "forward"}])
        if path == "/shipments/41297142475":
            assert request.headers["x-format-new"] == "true"
            return httpx.Response(200, json={"id": 41297142475, "status": "delivered", "order_id": "1"})
        if path == "/shipments/41297142475/costs":
            return httpx.Response(200, content=b'{"gross_amount":24.55,"senders":[],"receiver":{"cost":0}}', headers={"Content-Type": "application/json"})
        if path == "/orders/1/feedback":
            return httpx.Response(200, json={"sale": {"id": 5040068160032, "rating": "positive"}, "purchase": None})
        if path == "/feedback/5040068160032":
            return httpx.Response(200, json={"id": 5040068160032, "rating": "positive"})
        if path == "/collections/21463688923":
            return httpx.Response(200, json={"id": 21463688923, "status": "approved"})
        return httpx.Response(404)

    client = MercadoLivreClient(_cfg(), transport=httpx.MockTransport(handler), sleep=lambda _: None)
    assert client.get_order_shipments(1)[0]["type"] == "forward"
    assert client.get_shipment(41297142475)["status"] == "delivered"
    assert client.get_shipment_costs(41297142475)["gross_amount"] == Decimal("24.55")
    assert client.get_order_feedback(1)["sale"]["id"] == 5040068160032
    assert client.get_feedback("5040068160032")["rating"] == "positive"
    assert client.get_collection(21463688923)["status"] == "approved"


def test_product_ads_current_readonly_endpoints_mock() -> None:
    calls: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        path = request.url.path
        if path == "/advertising/advertisers":
            assert request.url.params["product_id"] == "PADS"
            assert request.headers["Api-Version"] == "1"
            return httpx.Response(200, json={"advertisers": [{"advertiser_id": 882927, "site_id": "MLB"}]})
        if path.endswith("/product_ads/ad_groups/search"):
            assert request.headers["api-version"] == "2" or request.headers["Api-Version"] == "2"
            assert request.url.params["filters[item_ids]"] == "MLB2608564035"
            return httpx.Response(200, json={"paging": {"offset": 0, "total": 1, "limit": 50}, "results": []})
        if path.endswith("/product_ads/ad_groups/1194808653"):
            return httpx.Response(200, json={"id": 1194808653, "ad_group_type": "ITEM"})
        if path.endswith("/product_ads/campaigns/search"):
            return httpx.Response(200, json={"paging": {}, "results": []})
        if path.endswith("/product_ads/campaigns/353605357/ad_groups/metrics"):
            return httpx.Response(200, json={"date": "2026-04-01", "results": []})
        if path.endswith("/product_ads/ad_groups/1194808653/ads"):
            return httpx.Response(200, json={"paging": {}, "results": []})
        return httpx.Response(404)

    client = MercadoLivreClient(_cfg(), transport=httpx.MockTransport(handler), sleep=lambda _: None)
    assert client.list_product_ads_advertisers(product_id="PADS")["advertisers"][0]["site_id"] == "MLB"
    assert client.search_ad_groups(
        advertiser_site_id="MLB",
        advertiser_id=882927,
        item_ids=["MLB2608564035"],
    )["results"] == []
    assert client.get_ad_group(advertiser_site_id="MLB", ad_group_id=1194808653)["ad_group_type"] == "ITEM"
    assert client.search_product_ads_campaigns(advertiser_site_id="MLB", advertiser_id=882927)["results"] == []
    assert client.get_campaign_ad_group_metrics(
        advertiser_site_id="MLB",
        campaign_id=353605357,
        params={"date_from": "2026-04-01", "date_to": "2026-04-01"},
    )["results"] == []
    assert client.get_ad_group_ads(advertiser_site_id="MLB", ad_group_id=1194808653)["results"] == []
    assert all(method == "GET" for method, _ in calls)


def test_product_ads_bonifications_readonly_decimal_mock() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert request.url.path == "/advertising/advertisers/bonifications"
        assert request.headers["Authorization"] == "Bearer x"
        return httpx.Response(
            200,
            content=b'{"bonification":[{"status":"ACTIVE","currency_id":"BRL","level":"Campaign","amount":10000,"balance":10000,"days_remaining":1,"campaign_id":354548091,"campaign_status":"deleted","benefit_name":"smart_benefit"}]}',
            headers={"Content-Type": "application/json"},
        )

    client = MercadoLivreClient(_cfg(), transport=httpx.MockTransport(handler), sleep=lambda _: None)
    bonification = client.list_product_ads_bonifications()["bonification"][0]
    assert bonification["amount"] == Decimal(10000)
    assert bonification["balance"] == Decimal(10000)
    assert bonification["campaign_status"] == "deleted"


def test_product_ads_legacy_and_writes_blocked() -> None:
    client = MercadoLivreClient(_cfg(), sleep=lambda _: None)
    with pytest.raises(UnverifiedEndpointError):
        client._request("GET", "/advertising/product_ads/ads/search")
    with pytest.raises(UnverifiedEndpointError):
        client._request("GET", "/advertising/product_ads/campaigns/1/metrics")
    with pytest.raises(UnverifiedEndpointError):
        client._request("POST", "/orders/search")
