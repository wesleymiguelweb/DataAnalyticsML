from __future__ import annotations

"""Optional read-only Mercado Livre API client.

Safe by default; only verified GET endpoints. No writes, no invented endpoints,
no PII/secret logging, no `null`->zero, no float money. `modo sem vínculo`
does not use this client. Focus: sales (`orders`, `order_items`, `discounts`,
`feedback`, `shipments`, `payments`) + Product Ads (`advertisers`, `ad_groups`,
`campaigns`, `metrics`, `ads`). JSON decimals parse as `Decimal`.
"""

import random
import re
import time
from collections.abc import Callable, Mapping
from decimal import Decimal
from typing import Any

import httpx

from backend.app.integrations.mercadolivre.config import MercadoLivreConfig
from backend.app.integrations.mercadolivre.errors import (
    MercadoLivreAPIError,
    NotConfiguredError,
    UnverifiedEndpointError,
)

DEFAULT_BASE_URL = "https://api.mercadolibre.com"
DEFAULT_TIMEOUT_SECONDS = 10.0
DEFAULT_MAX_ATTEMPTS = 3

VERIFIED_PATHS: set[str] = {
    "/users/me",
    "/orders/search",
    "/advertising/advertisers",
    "/advertising/advertisers/bonifications",
    "/shipment_statuses",
}

# Official docs verified; add only with current docs + account scope + tests. No legacy Product Ads.
VERIFIED_PATH_REGEXES: tuple[re.Pattern[str], ...] = (
    re.compile(r"/orders/[0-9]+"),
    re.compile(r"/orders/[0-9]+/discounts"),
    re.compile(r"/orders/[0-9]+/product"),
    re.compile(r"/orders/[0-9]+/feedback"),
    re.compile(r"/orders/[0-9]+/shipments"),
    re.compile(r"/feedback/[A-Za-z0-9_.-]+"),
    re.compile(r"/shipments/[A-Za-z0-9_.-]+"),
    re.compile(r"/shipments/[A-Za-z0-9_.-]+/items"),
    re.compile(r"/shipments/[A-Za-z0-9_.-]+/orders"),
    re.compile(r"/shipments/[A-Za-z0-9_.-]+/costs"),
    re.compile(r"/shipments/[A-Za-z0-9_.-]+/payments"),
    re.compile(r"/shipments/[A-Za-z0-9_.-]+/history"),
    re.compile(r"/shipments/[A-Za-z0-9_.-]+/lead_time"),
    re.compile(r"/shipments/[A-Za-z0-9_.-]+/sla"),
    re.compile(r"/collections/[A-Za-z0-9_.-]+"),
    re.compile(r"/advertising/[A-Za-z0-9_.-]+/advertisers/[A-Za-z0-9_.-]+/product_ads/ad_groups/search"),
    re.compile(r"/advertising/[A-Za-z0-9_.-]+/advertisers/[A-Za-z0-9_.-]+/product_ads/campaigns/search"),
    re.compile(r"/advertising/[A-Za-z0-9_.-]+/product_ads/ad_groups/[A-Za-z0-9_.-]+"),
    re.compile(r"/advertising/[A-Za-z0-9_.-]+/product_ads/ad_groups/[A-Za-z0-9_.-]+/ads"),
    re.compile(r"/advertising/[A-Za-z0-9_.-]+/product_ads/campaigns/[A-Za-z0-9_.-]+"),
    re.compile(r"/advertising/[A-Za-z0-9_.-]+/product_ads/campaigns/[A-Za-z0-9_.-]+/ad_groups/metrics"),
)

_SAFE_SEGMENT_RE = re.compile(r"[A-Za-z0-9_.-]+")
_ORDER_ID_RE = re.compile(r"[0-9]+")


class MercadoLivreClient:
    def __init__(
        self,
        config: MercadoLivreConfig | None = None,
        *,
        transport: httpx.BaseTransport | None = None,
        max_attempts: int = DEFAULT_MAX_ATTEMPTS,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.config = config or MercadoLivreConfig.from_env()
        self.transport = transport
        self.max_attempts = max_attempts
        self.sleep = sleep

    def _require(self) -> MercadoLivreConfig:
        self.config.require()
        return self.config

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: Mapping[str, Any] | None = None,
        extra_headers: Mapping[str, str] | None = None,
        api_version: str | None = None,
        max_attempts: int | None = None,
    ) -> Any:
        """Read-only verified GET. No write. No invented endpoint. No token in URL/logs."""
        self._require()
        cfg = self.config

        if method.upper() != "GET":
            raise UnverifiedEndpointError("Somente GET read-only; sem escrita no Mercado Livre.")
        if not _is_verified_path(path):
            raise UnverifiedEndpointError(
                f"Endpoint '{path}' não verificado na documentação oficial atual + scopes; não inventar."
            )

        access_token = cfg.access_token
        if not access_token:
            raise NotConfiguredError("GET read-only exige access_token em env/vault; sem chamada externa.")

        attempts = max_attempts if max_attempts is not None else self.max_attempts
        if attempts < 1:
            raise ValueError("max_attempts deve ser >= 1.")

        base_url = (cfg.base_url or DEFAULT_BASE_URL).rstrip("/")
        headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/json"}
        if api_version is not None:
            headers["Api-Version"] = api_version
        if extra_headers:
            headers.update(extra_headers)

        query = dict(params) if params else None

        with httpx.Client(
            base_url=base_url,
            transport=self.transport,
            timeout=DEFAULT_TIMEOUT_SECONDS,
            follow_redirects=False,
            verify=True,
        ) as client:
            for attempt in range(attempts):
                try:
                    response = client.get(
                        path,
                        params=query,
                        headers=headers,
                        timeout=DEFAULT_TIMEOUT_SECONDS,
                    )
                except httpx.HTTPError as exc:
                    if attempt + 1 >= attempts:
                        raise MercadoLivreAPIError("Falha de rede read-only no Mercado Livre.", retryable=True) from exc
                    self.sleep(self._backoff_seconds(attempt))
                    continue

                status_code = response.status_code
                retryable = status_code == 429 or status_code >= 500

                if retryable and attempt + 1 < attempts:
                    self.sleep(self._backoff_seconds(attempt, _retry_after_seconds(response)))
                    continue

                if status_code < 200 or status_code >= 300:
                    raise MercadoLivreAPIError(
                        "Mercado Livre retornou erro HTTP read-only.",
                        status_code=status_code,
                        retryable=retryable,
                    )

                if status_code == 204 or not response.content:
                    return None

                try:
                    return response.json(parse_float=Decimal)
                except ValueError as exc:
                    raise MercadoLivreAPIError("Resposta JSON inválida do Mercado Livre.", status_code=status_code) from exc

        raise MercadoLivreAPIError("Falha read-only no Mercado Livre.", retryable=True)

    # ---------------- Sales ----------------

    def get_me(self) -> Any:
        """Identity from `GET /users/me`. No PII logging. No invented account."""
        return self._request("GET", "/users/me")

    def get_order(self, order_id: int | str, *, params: Mapping[str, Any] | None = None) -> Any:
        """`GET /orders/$ORDER_ID`. Raw JSON; `Decimal` money; no `null`->zero."""
        return self._request("GET", f"/orders/{_order_id(order_id)}", params=params)

    def search_orders(
        self,
        *,
        params: Mapping[str, Any] | None = None,
        seller: int | str | None = None,
        order_status: str | None = None,
        date_created_from: str | None = None,
        date_created_to: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
        sort: str | None = None,
    ) -> Any:
        """`GET /orders/search`. No invented filter; raw `paging`; seller preferred for venda."""
        query: dict[str, Any] = dict(params) if params else {}
        if seller is not None:
            query["seller"] = _safe_segment(str(seller))
        if order_status is not None:
            query["order.status"] = order_status
        if date_created_from is not None:
            query["order.date_created.from"] = date_created_from
        if date_created_to is not None:
            query["order.date_created.to"] = date_created_to
        if limit is not None:
            query["limit"] = limit
        if offset is not None:
            query["offset"] = offset
        if sort is not None:
            query["sort"] = sort
        return self._request("GET", "/orders/search", params=query)

    def get_order_discounts(self, order_id: int | str) -> Any:
        return self._request("GET", f"/orders/{_order_id(order_id)}/discounts")

    def get_order_product(self, order_id: int | str) -> Any:
        return self._request("GET", f"/orders/{_order_id(order_id)}/product")

    def get_order_feedback(self, order_id: int | str) -> Any:
        return self._request("GET", f"/orders/{_order_id(order_id)}/feedback")

    def get_feedback(self, feedback_id: str) -> Any:
        return self._request("GET", f"/feedback/{_safe_segment(feedback_id)}")

    def get_order_shipments(self, order_id: int | str, *, params: Mapping[str, Any] | None = None) -> Any:
        """`GET /orders/$ORDER_ID/shipments` + `X-New-Domain`; hosted array; no PII views."""
        return self._request(
            "GET",
            f"/orders/{_order_id(order_id)}/shipments",
            params=params,
            extra_headers={"X-New-Domain": "true"},
        )

    def get_shipment(self, shipment_id: int | str, *, params: Mapping[str, Any] | None = None) -> Any:
        return self._request(
            "GET",
            f"/shipments/{_safe_segment(str(shipment_id))}",
            params=params,
            extra_headers={"x-format-new": "true"},
        )

    def get_shipment_items(self, shipment_id: int | str) -> Any:
        return self._request(
            "GET",
            f"/shipments/{_safe_segment(str(shipment_id))}/items",
            extra_headers={"x-format-new": "true"},
        )

    def get_shipment_orders(self, shipment_id: int | str) -> Any:
        return self._request(
            "GET",
            f"/shipments/{_safe_segment(str(shipment_id))}/orders",
            extra_headers={"X-New-Domain": "true", "x-format-new": "true"},
        )

    def get_shipment_costs(self, shipment_id: int | str) -> Any:
        return self._request(
            "GET",
            f"/shipments/{_safe_segment(str(shipment_id))}/costs",
            extra_headers={"x-format-new": "true"},
        )

    def get_shipment_payments(self, shipment_id: int | str) -> Any:
        return self._request(
            "GET",
            f"/shipments/{_safe_segment(str(shipment_id))}/payments",
            extra_headers={"x-format-new": "true"},
        )

    def get_shipment_history(self, shipment_id: int | str) -> Any:
        return self._request(
            "GET",
            f"/shipments/{_safe_segment(str(shipment_id))}/history",
            extra_headers={"x-format-new": "true"},
        )

    def get_shipment_lead_time(self, shipment_id: int | str) -> Any:
        return self._request(
            "GET",
            f"/shipments/{_safe_segment(str(shipment_id))}/lead_time",
            extra_headers={"x-format-new": "true"},
        )

    def get_shipment_sla(self, shipment_id: int | str) -> Any:
        return self._request("GET", f"/shipments/{_safe_segment(str(shipment_id))}/sla")

    def get_shipment_statuses(self) -> Any:
        return self._request("GET", "/shipment_statuses", extra_headers={"x-format-new": "true"})

    def get_collection(self, payment_id: int | str) -> Any:
        """ML payment `GET /collections/$PAYMENT_ID`. Mercado Pago separate; no write."""
        return self._request("GET", f"/collections/{_safe_segment(str(payment_id))}")

    # ---------------- Product Ads ----------------

    def list_product_ads_advertisers(
        self,
        *,
        product_id: str = "PADS",
        params: Mapping[str, Any] | None = None,
    ) -> Any:
        """`GET /advertising/advertisers`. `product_id=PADS`; no legacy; no budget writes."""
        query: dict[str, Any] = dict(params) if params else {}
        query["product_id"] = _safe_segment(product_id)
        return self._request("GET", "/advertising/advertisers", params=query, api_version="1")

    def list_product_ads_bonifications(self, *, params: Mapping[str, Any] | None = None) -> Any:
        """Current Product Ads `GET /advertising/advertisers/bonifications`; raw `bonification[]`; empty!=error; no write."""
        return self._request("GET", "/advertising/advertisers/bonifications", params=params)

    def search_ad_groups(
        self,
        *,
        advertiser_site_id: str,
        advertiser_id: int | str,
        params: Mapping[str, Any] | None = None,
        item_ids: list[str] | None = None,
    ) -> Any:
        """Current `product_ads/ad_groups/search`; `filters[item_ids]`; no `filters[item_id]`; no legacy `ads/search`."""
        query: dict[str, Any] = dict(params) if params else {}
        if item_ids:
            query["filters[item_ids]"] = ",".join(_safe_segment(item) for item in item_ids)
        path = (
            f"/advertising/{_safe_segment(advertiser_site_id)}"
            f"/advertisers/{_safe_segment(str(advertiser_id))}/product_ads/ad_groups/search"
        )
        return self._request("GET", path, params=query, api_version="2")

    def get_ad_group(
        self,
        *,
        advertiser_site_id: str,
        ad_group_id: int | str,
        params: Mapping[str, Any] | None = None,
    ) -> Any:
        path = f"/advertising/{_safe_segment(advertiser_site_id)}/product_ads/ad_groups/{_safe_segment(str(ad_group_id))}"
        return self._request("GET", path, params=params)

    def search_product_ads_campaigns(
        self,
        *,
        advertiser_site_id: str,
        advertiser_id: int | str,
        params: Mapping[str, Any] | None = None,
    ) -> Any:
        """`product_ads/campaigns/search`; raw metrics; `limit+offset<=10000` caller; no write."""
        path = (
            f"/advertising/{_safe_segment(advertiser_site_id)}"
            f"/advertisers/{_safe_segment(str(advertiser_id))}/product_ads/campaigns/search"
        )
        return self._request("GET", path, params=params, api_version="2")

    def get_product_ads_campaign(
        self,
        *,
        advertiser_site_id: str,
        campaign_id: int | str,
        params: Mapping[str, Any] | None = None,
    ) -> Any:
        path = f"/advertising/{_safe_segment(advertiser_site_id)}/product_ads/campaigns/{_safe_segment(str(campaign_id))}"
        return self._request("GET", path, params=params, api_version="2")

    def get_campaign_ad_group_metrics(
        self,
        *,
        advertiser_site_id: str,
        campaign_id: int | str,
        params: Mapping[str, Any] | None = None,
    ) -> Any:
        path = (
            f"/advertising/{_safe_segment(advertiser_site_id)}"
            f"/product_ads/campaigns/{_safe_segment(str(campaign_id))}/ad_groups/metrics"
        )
        return self._request("GET", path, params=params, api_version="2")

    def get_ad_group_ads(
        self,
        *,
        advertiser_site_id: str,
        ad_group_id: int | str,
        params: Mapping[str, Any] | None = None,
    ) -> Any:
        path = f"/advertising/{_safe_segment(advertiser_site_id)}/product_ads/ad_groups/{_safe_segment(str(ad_group_id))}/ads"
        return self._request("GET", path, params=params, api_version="2")

    def _backoff_seconds(self, attempt: int, retry_after: float | None = None) -> float:
        """HTTP 429/5xx: exponential backoff + jitter. Caller should reduce concurrency."""
        base = retry_after if retry_after is not None else min(60.0, 0.5 * (2**attempt))
        base = max(0.0, min(60.0, base))
        return base + random.uniform(0, base * 0.1)

    def _monotonic(self) -> float:
        return time.monotonic()


def _is_verified_path(path: str) -> bool:
    if not path.startswith("/") or "?" in path or "#" in path or "\\" in path or ".." in path:
        return False
    if path in VERIFIED_PATHS:
        return True
    return any(pattern.fullmatch(path) for pattern in VERIFIED_PATH_REGEXES)


def _safe_segment(value: str) -> str:
    value = str(value).strip()
    if not value or _SAFE_SEGMENT_RE.fullmatch(value) is None or value in {".", ".."}:
        raise ValueError("Segmento inválido; não inventar ID.")
    return value


def _order_id(order_id: int | str) -> str:
    value = str(order_id).strip()
    if _ORDER_ID_RE.fullmatch(value) is None:
        raise ValueError("order_id deve ser inteiro numérico não negativo.")
    return value


def _retry_after_seconds(response: httpx.Response) -> float | None:
    value = response.headers.get("Retry-After")
    if value is None:
        return None
    try:
        return max(0.0, float(value.strip()))
    except ValueError:
        return None
