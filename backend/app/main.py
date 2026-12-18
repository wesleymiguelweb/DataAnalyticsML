"""Servidor FastAPI — Mercado Livre Analytics & Cockpit Operacional de Anúncios.

Inspirado na engenharia da AdMan (ad-man.io):
- Entrada manual e complementação detalhada de anúncios (Orgânico vs Ads)
- Modalidade do anúncio: Clássico vs Premium (com tarifas e taxas fixas do ML)
- Custos completos: COGS, Embalagem, Frete Seller, Impostos e Devoluções
- Margem Real, Break-Even ACOS, TACOS, LISB e LISAR
- CRUD completo e dashboards interativos com Apache ECharts e Tailwind CSS.
"""

from __future__ import annotations

import hashlib
import json
import logging
import uuid
from datetime import date
from decimal import Decimal
from typing import Any
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from backend.app.analytics.ads_metrics_service import AdsMetricsService
from backend.app.analytics.context import stamp_context
from backend.app.analytics.diagnostic_service import AnalysisRepository
from backend.app.analytics.knowledge_service import KnowledgeQueryError, retrieve_knowledge
from backend.app.api.v1.admin import router as admin_router
from backend.app.api.v1.ads_intelligence import router as ads_intelligence_router
from backend.app.api.v1.ads_spreadsheet import router as ads_spreadsheet_router
from backend.app.api.v1.advertising import router as advertising_router
from backend.app.api.v1.analytics import router as analytics_router
from backend.app.api.v1.auth import router as auth_router
from backend.app.api.v1.company import router as company_router
from backend.app.api.v1.datasets import router as datasets_router
from backend.app.api.v1.events import router as events_router
from backend.app.api.v1.intelligence import router as intelligence_router
from backend.app.api.v1.lab import router as lab_router
from backend.app.api.v1.listings import router as listings_router
from backend.app.api.v1.management import router as management_router
from backend.app.api.v1.ml_reports import router as ml_reports_router
from backend.app.api.v1.planning import router as planning_router
from backend.app.api.v1.query import router as query_router
from backend.app.api.v1.skus import router as skus_router
from backend.app.budget.persistence import PersistentBudgetService
from backend.app.company.profile import CompanyProfile
from backend.app.core.auth import (
    Principal,
    auth_active,
    auth_requested,
    authorize_workspace,
    bootstrap_admin,
    get_principal,
    require_role,
)
from backend.app.core.backups import start_scheduled_backups
from backend.app.core.local_db import LocalStore
from backend.app.core.masking import mask_payload
from backend.app.core.request_scope import (
    PeriodError,
    begin_flags,
    end_flags,
    parse_period,
    reset_period,
    set_period,
)
from backend.app.core.runtime import (
    audit_keep_days,
    cookie_secure,
    cors_origins,
    docs_enabled,
    frontend_dist,
    inbox_dir,
    inbox_interval_minutes,
    inbox_scope,
    is_production,
    seed_demo_enabled,
)
from backend.app.core.security import masking_enabled
from backend.app.domain.analysis import (
    AnalysisStatus,
    HealthCluster,
    ListingType,
    OperationalAnalysis,
)
from backend.app.domain.promotions import (
    PromotionSimulationInput,
    PromotionSimulatorService,
)
from backend.app.imports.combine_service import combine_preview
from backend.app.imports.inbox import start_scheduled_sync
from backend.app.imports.reporting import (
    build_analysis_export_archive,
    build_decision_highlights,
)
from backend.app.imports.service import (
    MAX_FILE_BYTES,
    ImportFileError,
    parse_file,
    profile_file,
    validate_order_items,
    validate_product_ads,
)
from backend.app.imports.sku_cost_analysis import analyze_sku_cost_coverage

if is_production() and not logging.getLogger().handlers:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

logger = logging.getLogger(__name__)

_DOCS = docs_enabled()
app = FastAPI(
    title="Mercado Livre Analytics — Ad-Man Inspired Operations",
    description="Plataforma de gestão analítica, margem real, vendas orgânicas vs Ads e controle orçamentário.",
    version="0.4.0",
    docs_url="/docs" if _DOCS else None,
    redoc_url="/redoc" if _DOCS else None,
    openapi_url="/openapi.json" if _DOCS else None,
)

_CORS_ORIGINS = cors_origins()
if _CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Periodo-Aplicado", "X-Leitura-Cortada"],
    )

local_store = LocalStore()
local_store.initialize()
# O cache de leituras guarda respostas calculadas pelo código que estava rodando. Atualizar o app exige reiniciar o
# servidor: limpar aqui garante que nenhuma resposta da versão anterior volte com a regra antiga.
local_store.invalidate_cache()
bootstrap_admin(local_store)
app.state.local_store = local_store
app.state.company_profile = local_store.load_company_profile() or CompanyProfile()

repo = AnalysisRepository(local_store)
repo.published_store_provider = lambda: getattr(app.state, "local_store", local_store)
app.state.analysis_repo = repo
app.state.budget_service = PersistentBudgetService(local_store)
app.state.ads_metrics_service = AdsMetricsService(store=local_store)

app.include_router(advertising_router)
app.include_router(skus_router)
app.include_router(analytics_router)
app.include_router(company_router)
app.include_router(admin_router)
app.include_router(auth_router)
app.include_router(planning_router)
app.include_router(datasets_router)
app.include_router(events_router)
app.include_router(intelligence_router)
app.include_router(ads_spreadsheet_router)
app.include_router(ml_reports_router)
app.include_router(listings_router)
app.include_router(query_router)
app.include_router(management_router)
app.include_router(lab_router)
app.include_router(ads_intelligence_router)


#: Leituras que recebem o bloco de contexto comum (`calculated_at`/`data_as_of`/`currency_code`).
ANALYSIS_STAMP_PREFIXES = ("/api/v1/management/", "/api/v1/analytics/")
#: Leituras analíticas reaproveitadas entre telas. Lista explícita (e não o prefixo inteiro) para o
#: cache não cobrir leitura de cadastro nem rota de escrita, que mudam por caminhos fora da
#: impressão digital e não são cálculo caro.
ANALYSIS_CACHE_ROUTES = frozenset({
    "/api/v1/analytics/account-health",
    "/api/v1/analytics/account-trend",
    "/api/v1/analytics/ad-profitability",
    "/api/v1/analytics/business-intelligence",
    "/api/v1/analytics/campaign-tree",
    "/api/v1/analytics/cockpit",
    "/api/v1/analytics/conversion-funnel",
    "/api/v1/analytics/forecast",
    "/api/v1/analytics/indicator-review",
    "/api/v1/analytics/period-dre",
    "/api/v1/analytics/period-story",
    "/api/v1/analytics/source-reconciliation",
    "/api/v1/management/ads-budget",
    "/api/v1/management/campaign-diagnosis",
    "/api/v1/management/dashboard",
    "/api/v1/management/projection",
    "/api/v1/management/routine",
    "/api/v1/management/sales-completeness",
    "/api/v1/management/story",
    "/api/v1/management/summary",
    "/api/v1/management/weekly-indicators",
})
#: O cache é por versão dos dados (importação, lote revertido, verba, custo, alvo): o TTL é só a
#: rede de segurança para uma entrada cujo gatilho de invalidação não exista.
ANALYSIS_CACHE_TTL_SECONDS = 3600


def _analysis_cache_key(request: Request, store: LocalStore) -> str | None:
    """Chave da leitura: rota + parâmetros + quem lê + versão do conteúdo publicado.

    O principal entra na chave porque o mascaramento e o escopo de workspace são decididos no
    servidor: duas sessões diferentes nunca compartilham o mesmo corpo. `data_version` muda a cada
    importação/reversão; `data_fingerprint` cobre custos, verbas, alvos e a DRE da empresa.
    """
    principal = get_principal(request)
    workspace_id = request.query_params.get("workspace_id", "ws_principal")
    profile_id = request.query_params.get("profile_id", "loja_oficial")
    version = f"{store.data_version(workspace_id, profile_id)}:{store.data_fingerprint()}"
    raw = "|".join((
        request.url.path,
        request.url.query,
        principal.operator_id,
        principal.role,
        str(int(masking_enabled(request, principal))),
        version,
    ))
    return "http:" + hashlib.sha256(raw.encode("utf-8")).hexdigest()


@app.middleware("http")
async def stamp_analysis_context(request: Request, call_next):
    """Bloco de contexto comum (B4) nas leituras de gestão/analytics: `calculated_at` sempre;
    `data_as_of`/`currency_code` derivados da cobertura declarada pelo serviço (ou `null`).

    A mesma leitura é calculada uma vez por versão dos dados e reaproveitada nas próximas
    requisições: a tela seguinte não recalcula nem devolve um número diferente para o mesmo
    recorte. Erro, resposta não-JSON e método de escrita nunca entram no cache.
    """
    path = request.url.path
    if request.method != "GET" or not path.startswith(ANALYSIS_STAMP_PREFIXES):
        return await call_next(request)
    store = getattr(request.app.state, "local_store", None)
    cache_key: str | None = None
    if path in ANALYSIS_CACHE_ROUTES and isinstance(store, LocalStore):
        try:
            cache_key = _analysis_cache_key(request, store)
            cached = store.get_cache(cache_key, ttl_seconds=ANALYSIS_CACHE_TTL_SECONDS)
        except Exception:  # cache é otimização; nunca derruba a leitura
            logger.warning("Cache analítico indisponível nesta leitura.", exc_info=True)
            cache_key = None
        else:
            if cached is not None:
                return JSONResponse(content=cached)
    response = await call_next(request)
    if "application/json" not in response.headers.get("content-type", ""):
        return response
    body = b"".join([chunk async for chunk in response.body_iterator])
    headers = {key: value for key, value in response.headers.items() if key.lower() != "content-length"}
    try:
        payload = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        return Response(body, status_code=response.status_code, headers=headers, media_type="application/json")
    if not isinstance(payload, dict):
        return Response(body, status_code=response.status_code, headers=headers, media_type="application/json")
    # Guarda a leitura já carimbada: uma próxima requisição devolve o mesmo corpo, com o
    # `calculated_at` do cálculo original, e não um horário novo para o mesmo número.
    stamped_payload = stamp_context(payload)
    stamped = json.dumps(stamped_payload, ensure_ascii=False)
    if cache_key is not None and response.status_code == 200:
        try:
            store.set_cache(cache_key, stamped_payload)
        except Exception:  # cache é otimização; nunca derruba a leitura
            logger.warning("Não foi possível guardar a leitura no cache.", exc_info=True)
    return Response(stamped, status_code=response.status_code, headers=headers, media_type="application/json")


@app.middleware("http")
async def apply_analysis_period(request: Request, call_next):
    """Período global da interface (``period_from``/``period_to``) aplicado às leituras desta requisição."""
    if not request.url.path.startswith("/api/v1"):
        return await call_next(request)
    try:
        period = parse_period(request.query_params.get("period_from"), request.query_params.get("period_to"))
    except PeriodError as error:
        return JSONResponse(status_code=422, content={"detail": str(error)})
    period_token = set_period(period)
    flags_token = begin_flags()
    try:
        response = await call_next(request)
    finally:
        flags = end_flags(flags_token)
        reset_period(period_token)
    if period is not None:
        response.headers["X-Periodo-Aplicado"] = f"{period.iso_from or ''}..{period.iso_to or ''}"
    if flags.get("truncated"):
        response.headers["X-Leitura-Cortada"] = "1"
    return response


@app.middleware("http")
async def enforce_local_auth(request: Request, call_next):
    store = getattr(request.app.state, "local_store", None)
    path = request.url.path
    if (
        path.startswith("/api/v1")
        and not path.startswith("/api/v1/auth")
        and auth_requested()
        and store is None
    ):
        return JSONResponse(status_code=503, content={"detail": "Autenticação habilitada, mas a persistência local está indisponível."})
    if (
        path.startswith("/api/v1")
        and not path.startswith("/api/v1/auth")
        and auth_active(store)
        and not get_principal(request).authenticated
    ):
        return JSONResponse(status_code=401, content={"detail": "Sessão local necessária."})
    return await call_next(request)


_UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
_CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; "
    "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
)


def _same_origin(request: Request, origin: str) -> bool:
    if origin in _CORS_ORIGINS:
        return True
    host = request.headers.get("x-forwarded-host") or request.headers.get("host", "")
    return bool(host) and urlsplit(origin).netloc.lower() == host.split(",")[0].strip().lower()


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Cabeçalhos de segurança e cache; em produção, escrita só da própria origem."""
    path = request.url.path
    origin = request.headers.get("origin")
    if (
        is_production()
        and request.method in _UNSAFE_METHODS
        and origin
        and not _same_origin(request, origin)
    ):
        return JSONResponse(status_code=403, content={"detail": "Origem não autorizada."})
    response = await call_next(request)
    headers = response.headers
    headers.setdefault("X-Content-Type-Options", "nosniff")
    headers.setdefault("X-Frame-Options", "DENY")
    headers.setdefault("Referrer-Policy", "same-origin")
    headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")
    if not path.startswith(("/docs", "/redoc")):
        headers.setdefault("Content-Security-Policy", _CONTENT_SECURITY_POLICY)
    if cookie_secure():
        headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    if path.startswith("/api/") or path == "/health":
        # Dados financeiros do vendedor: nada de cache em proxy nem no disco do navegador.
        headers.setdefault("Cache-Control", "no-store")
    elif path.startswith("/assets/"):
        headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
    else:
        headers.setdefault("Cache-Control", "no-cache")
    return response


@app.get("/health")
def health() -> JSONResponse:
    """Sonda do servidor: confere se o banco responde. Sem dados de negócio, sem credenciais."""
    store = getattr(app.state, "local_store", None)
    database_ok = bool(store is not None and store.ping())
    return JSONResponse(
        status_code=200 if database_ok else 503,
        content={
            "status": "ok" if database_ok else "degraded",
            "database": "ok" if database_ok else "unavailable",
            "version": app.version,
        },
    )


def seed_initial_data() -> None:
    if repo.get_all():
        return
    samples = [
        OperationalAnalysis(
            id="an-001",
            workspace_id="ws_principal",
            profile_id="loja_oficial",
            title="Ovo de Páscoa Trufado 500g Nobre",
            analysis_type="diagnostic",
            campaign_id="CAMP_PASCOA_2026",
            campaign_name="Páscoa 2026 — Alta Performance",
            ad_id="MLB_ANUNCIO_01",
            ad_title="Ovo de Páscoa Trufado 500g Chocolate Nobre Artesanal",
            sku="SKU-OVO-TRUF-500",
            currency_code="BRL",
            data_origin="demo_seed",
            listing_type=ListingType.PREMIUM,
            sale_price=Decimal("89.90"),
            fixed_fee_per_unit=Decimal("0.00"),
            platform_fee_percent=Decimal("17.0"),
            cogs=Decimal("26.00"),
            packaging_cost=Decimal("3.50"),
            seller_shipping=Decimal("14.50"),
            tax_rate_percent=Decimal("6.0"),
            returns_units=2,
            returns_amount=Decimal("179.80"),
            organic_units=120,
            organic_revenue=Decimal("10788.00"),
            organic_impressions=42000,
            organic_clicks=1800,
            ads_units=167,
            current_spend=Decimal("1800.00"),
            current_revenue=Decimal("15013.30"),
            ads_impressions=50000,
            ads_clicks=1000,
            target_acos_percent=Decimal("14.0"),
            suggested_budget=Decimal("2500.00"),
            lost_impression_share_budget=Decimal("28.5"),
            lost_impression_share_rank=Decimal("5.2"),
            analyst_notes="Anúncio estrela com forte tração orgânica somada ao Ads. TACOS saudável em 7.2%. Perdendo 28.5% de impressões por teto de verba.",
            status=AnalysisStatus.APPROVED,
        ),
        OperationalAnalysis(
            id="an-002",
            workspace_id="ws_principal",
            profile_id="loja_oficial",
            title="Caixa Bombons Sortidos 300g Presente",
            analysis_type="diagnostic",
            campaign_id="CAMP_PASCOA_2026",
            campaign_name="Páscoa 2026 — Alta Performance",
            ad_id="MLB_ANUNCIO_02",
            ad_title="Caixa Bombons Finos Sortidos Presenteável 300g",
            sku="SKU-BOMBOM-300",
            currency_code="BRL",
            data_origin="demo_seed",
            listing_type=ListingType.CLASSICO,
            sale_price=Decimal("49.90"),
            fixed_fee_per_unit=Decimal("6.00"),  # Preço < R$ 79,00
            platform_fee_percent=Decimal("13.0"),
            cogs=Decimal("15.50"),
            packaging_cost=Decimal("2.20"),
            seller_shipping=Decimal("0.00"),   # Comprador paga o frete abaixo de R$ 79
            tax_rate_percent=Decimal("6.0"),
            returns_units=1,
            returns_amount=Decimal("49.90"),
            organic_units=85,
            organic_revenue=Decimal("4241.50"),
            organic_impressions=28000,
            organic_clicks=1100,
            ads_units=180,
            current_spend=Decimal("1200.00"),
            current_revenue=Decimal("8982.00"),
            ads_impressions=30000,
            ads_clicks=600,
            target_acos_percent=Decimal("15.0"),
            suggested_budget=Decimal("1500.00"),
            lost_impression_share_budget=Decimal("12.0"),
            lost_impression_share_rank=Decimal("8.0"),
            analyst_notes="Modalidade Clássica com taxa fixa de R$ 6,00. Desempenho dentro da meta com bom lucro residual.",
            status=AnalysisStatus.APPROVED,
        ),
        OperationalAnalysis(
            id="an-003",
            workspace_id="ws_principal",
            profile_id="loja_oficial",
            title="Kit Páscoa Infantil com Mini Ovos",
            analysis_type="diagnostic",
            campaign_id="CAMP_PASCOA_2026",
            campaign_name="Páscoa 2026 — Alta Performance",
            ad_id="MLB_ANUNCIO_03",
            ad_title="Kit Páscoa Infantil com Mini Ovos e Brinquedo",
            sku="SKU-KIT-INFANTIL",
            currency_code="BRL",
            data_origin="demo_seed",
            listing_type=ListingType.PREMIUM,
            sale_price=Decimal("59.90"),
            fixed_fee_per_unit=Decimal("6.00"),
            platform_fee_percent=Decimal("17.0"),
            cogs=Decimal("24.00"),
            packaging_cost=Decimal("2.80"),
            seller_shipping=Decimal("0.00"),
            tax_rate_percent=Decimal("6.0"),
            returns_units=0,
            returns_amount=Decimal("0.00"),
            organic_units=40,
            organic_revenue=Decimal("2396.00"),
            organic_impressions=15000,
            organic_clicks=550,
            ads_units=100,
            current_spend=Decimal("900.00"),
            current_revenue=Decimal("5990.00"),
            ads_impressions=20000,
            ads_clicks=400,
            target_acos_percent=Decimal("15.0"),
            suggested_budget=Decimal("1000.00"),
            lost_impression_share_budget=Decimal("18.0"),
            lost_impression_share_rank=Decimal("14.0"),
            analyst_notes="ACOS em 15.0% no limite da meta. Lucro positivo graças ao volume orgânico complementar.",
            status=AnalysisStatus.APPROVED,
        ),
        OperationalAnalysis(
            id="an-004",
            workspace_id="ws_principal",
            profile_id="loja_oficial",
            title="Barra Cobertura Chocolate 1kg Fracionada",
            analysis_type="diagnostic",
            campaign_id="CAMP_INSTITUCIONAL",
            campaign_name="Institucional / Cauda Longa",
            ad_id="MLB_ANUNCIO_04",
            ad_title="Barra Cobertura Chocolate Confeitaria 1kg",
            sku="SKU-BARRA-1KG",
            currency_code="BRL",
            data_origin="demo_seed",
            listing_type=ListingType.PREMIUM,
            sale_price=Decimal("38.00"),
            fixed_fee_per_unit=Decimal("6.00"),
            platform_fee_percent=Decimal("17.0"),
            cogs=Decimal("21.00"),
            packaging_cost=Decimal("1.80"),
            seller_shipping=Decimal("0.00"),
            tax_rate_percent=Decimal("6.0"),
            returns_units=3,
            returns_amount=Decimal("114.00"),
            organic_units=15,
            organic_revenue=Decimal("570.00"),
            organic_impressions=8000,
            organic_clicks=320,
            ads_units=50,
            current_spend=Decimal("850.00"),
            current_revenue=Decimal("1900.00"),
            ads_impressions=12000,
            ads_clicks=450,
            target_acos_percent=Decimal("12.0"),
            suggested_budget=Decimal("200.00"),
            lost_impression_share_budget=Decimal("4.0"),
            lost_impression_share_rank=Decimal("12.0"),
            analyst_notes="DRENO CRÍTICO: Anúncio premium com preço baixo (R$ 38) sofre com taxa fixa de R$ 6 + comissão de 17% + COGS. Margem pós-Ads altamente negativa.",
            status=AnalysisStatus.DRAFT,
        ),
    ]
    for s in samples:
        repo.create(s)


if seed_demo_enabled():
    seed_initial_data()
# Trilha de auditoria: só encolhe se o operador definir DASH_AUDIT_KEEP_DAYS (padrão guarda tudo).
_audit_removed = local_store.prune_audit_log(audit_keep_days())
if _audit_removed:
    logger.info("Auditoria: %s eventos acima de %s dias foram removidos.", _audit_removed, audit_keep_days())
start_scheduled_backups(local_store)
start_scheduled_sync(local_store, inbox_dir(), inbox_interval_minutes(),
                     workspace_id=inbox_scope()[0], profile_id=inbox_scope()[1])


# --- Schemas Pydantic da API ---

class AnalysisCreateRequest(BaseModel):
    title: str
    analysis_type: str = "diagnostic"
    campaign_id: str | None = None
    campaign_name: str | None = None
    ad_id: str | None = None
    ad_title: str | None = None
    sku: str | None = None
    currency_code: str = Field(default="BRL", min_length=3, max_length=3)
    period_start: date | None = None
    period_end: date | None = None
    workspace_id: str = Field(default="ws_principal", min_length=1, max_length=120)

    # Modalidade e Preço
    listing_type: str = "premium"  # "classico" ou "premium"
    sale_price: Decimal
    fixed_fee_per_unit: Decimal = Decimal("0.0")
    platform_fee_percent: Decimal = Decimal("16.0")

    # Custos e Encargos
    cogs: Decimal
    packaging_cost: Decimal = Decimal("0.0")
    seller_shipping: Decimal = Decimal("0.0")
    tax_rate_percent: Decimal = Decimal("6.0")
    returns_units: int = 0
    returns_amount: Decimal = Decimal("0.0")

    # Performance Orgânica
    organic_units: int = 0
    organic_revenue: Decimal = Decimal("0.0")
    organic_impressions: int = 0
    organic_clicks: int = 0

    # Performance Ads
    ads_units: int = 0
    current_spend: Decimal = Decimal("0.0")
    current_revenue: Decimal = Decimal("0.0")
    ads_impressions: int = 0
    ads_clicks: int = 0
    target_acos_percent: Decimal = Decimal("12.0")
    suggested_budget: Decimal = Decimal("0.0")
    lost_impression_share_budget: Decimal = Decimal("0.0")
    lost_impression_share_rank: Decimal = Decimal("0.0")

    analyst_notes: str = ""
    status: str = "approved"


class AnalysisUpdateRequest(BaseModel):
    title: str | None = None
    currency_code: str | None = Field(default=None, min_length=3, max_length=3)
    period_start: date | None = None
    period_end: date | None = None
    listing_type: str | None = None
    sale_price: Decimal | None = None
    fixed_fee_per_unit: Decimal | None = None
    platform_fee_percent: Decimal | None = None
    cogs: Decimal | None = None
    packaging_cost: Decimal | None = None
    seller_shipping: Decimal | None = None
    tax_rate_percent: Decimal | None = None
    returns_units: int | None = None
    returns_amount: Decimal | None = None
    organic_units: int | None = None
    organic_revenue: Decimal | None = None
    organic_impressions: int | None = None
    organic_clicks: int | None = None
    ads_units: int | None = None
    current_spend: Decimal | None = None
    current_revenue: Decimal | None = None
    ads_impressions: int | None = None
    ads_clicks: int | None = None
    target_acos_percent: Decimal | None = None
    suggested_budget: Decimal | None = None
    lost_impression_share_budget: Decimal | None = None
    lost_impression_share_rank: Decimal | None = None
    analyst_notes: str | None = None
    status: str | None = None


class PromotionSimulateRequest(BaseModel):
    sku_or_title: str = "Produto em Análise"
    original_price: Decimal = Decimal("199.90")
    cogs: Decimal = Decimal("105.00")
    platform_fee_percent: Decimal = Decimal("16.0")
    seller_shipping: Decimal = Decimal("18.00")
    packaging_cost: Decimal = Decimal("0.00")
    tax_rate_percent: Decimal = Decimal("0.00")
    min_company_margin_percent: Decimal = Decimal("12.0")
    proposed_discount_percent: Decimal = Decimal("10.0")
    marketplace_cofunded_percent: Decimal = Decimal("0.0")
    current_monthly_units: int = 100


class KnowledgeQueryRequest(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    top_k: int = Field(default=3, ge=1, le=5)



# --- Endpoints da API REST ---

@app.post("/api/v1/analytics/knowledge/query")
def query_analytics_knowledge(payload: KnowledgeQueryRequest) -> dict[str, Any]:
    try:
        return retrieve_knowledge(payload.question, payload.top_k)
    except KnowledgeQueryError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.get("/api/v1/analyses")
def list_analyses(
    request: Request, status: str | None = None, cluster: str | None = None,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> list[dict[str, Any]]:
    authorize_workspace(request, workspace_id, principal)
    items = repo.get_all(status=status, cluster=cluster, workspace_id=workspace_id)
    return [i.to_dict() for i in items]


@app.get("/api/v1/analyses/{analysis_id}")
def get_analysis(
    request: Request, analysis_id: str,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    item = repo.get_by_id(analysis_id)
    if not item:
        raise HTTPException(status_code=404, detail="Análise não encontrada.")
    try:
        authorize_workspace(request, item.workspace_id, principal)
    except HTTPException as error:
        if error.status_code == 403:
            raise HTTPException(status_code=404, detail="Análise não encontrada.") from error
        raise
    return item.to_dict()


@app.post("/api/v1/analyses", status_code=201)
def create_analysis(
    request: Request,
    payload: AnalysisCreateRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    authorize_workspace(request, payload.workspace_id, principal)
    new_item = OperationalAnalysis(
        id=str(uuid.uuid4()),
        workspace_id=payload.workspace_id,
        profile_id="loja_oficial",
        title=payload.title,
        analysis_type=payload.analysis_type,
        campaign_id=payload.campaign_id,
        campaign_name=payload.campaign_name,
        ad_id=payload.ad_id,
        ad_title=payload.ad_title,
        sku=payload.sku,
        currency_code=payload.currency_code,
        period_start=payload.period_start,
        period_end=payload.period_end,
        data_origin="manual_entry",
        listing_type=ListingType(payload.listing_type),
        sale_price=Decimal(str(payload.sale_price)),
        fixed_fee_per_unit=Decimal(str(payload.fixed_fee_per_unit)),
        platform_fee_percent=Decimal(str(payload.platform_fee_percent)),
        cogs=Decimal(str(payload.cogs)),
        packaging_cost=Decimal(str(payload.packaging_cost)),
        seller_shipping=Decimal(str(payload.seller_shipping)),
        tax_rate_percent=Decimal(str(payload.tax_rate_percent)),
        returns_units=payload.returns_units,
        returns_amount=Decimal(str(payload.returns_amount)),
        organic_units=payload.organic_units,
        organic_revenue=Decimal(str(payload.organic_revenue)),
        organic_impressions=payload.organic_impressions,
        organic_clicks=payload.organic_clicks,
        ads_units=payload.ads_units,
        current_spend=Decimal(str(payload.current_spend)),
        current_revenue=Decimal(str(payload.current_revenue)),
        ads_impressions=payload.ads_impressions,
        ads_clicks=payload.ads_clicks,
        target_acos_percent=Decimal(str(payload.target_acos_percent)),
        suggested_budget=Decimal(str(payload.suggested_budget)),
        lost_impression_share_budget=Decimal(str(payload.lost_impression_share_budget)),
        lost_impression_share_rank=Decimal(str(payload.lost_impression_share_rank)),
        analyst_notes=payload.analyst_notes,
        status=AnalysisStatus(payload.status),
    )
    created = repo.create(new_item)
    return created.to_dict()


@app.put("/api/v1/analyses/{analysis_id}")
def update_analysis(
    request: Request,
    analysis_id: str,
    payload: AnalysisUpdateRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    item = repo.get_by_id(analysis_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Análise não encontrada.")
    authorize_workspace(request, item.workspace_id, principal)
    update_data = {k: v for k, v in payload.model_dump().items() if v is not None}
    updated = repo.update(analysis_id, update_data)
    if not updated:
        raise HTTPException(status_code=404, detail="Análise não encontrada.")
    return updated.to_dict()


@app.delete("/api/v1/analyses/{analysis_id}")
def delete_analysis(
    request: Request,
    analysis_id: str,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, bool]:
    item = repo.get_by_id(analysis_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Análise não encontrada.")
    authorize_workspace(request, item.workspace_id, principal)
    success = repo.delete(analysis_id)
    if not success:
        raise HTTPException(status_code=404, detail="Análise não encontrada.")
    return {"deleted": True}


@app.post("/api/v1/promotions/simulate")
def simulate_promotion(payload: PromotionSimulateRequest) -> dict[str, Any]:
    sim_input = PromotionSimulationInput(
        sku_or_title=payload.sku_or_title,
        original_price=Decimal(str(payload.original_price)),
        cogs=Decimal(str(payload.cogs)),
        platform_fee_percent=Decimal(str(payload.platform_fee_percent)),
        seller_shipping=Decimal(str(payload.seller_shipping)),
        packaging_cost=Decimal(str(payload.packaging_cost)),
        tax_rate_percent=Decimal(str(payload.tax_rate_percent)),
        min_company_margin_percent=Decimal(str(payload.min_company_margin_percent)),
        proposed_discount_percent=Decimal(str(payload.proposed_discount_percent)),
        marketplace_cofunded_percent=Decimal(str(payload.marketplace_cofunded_percent)),
        current_monthly_units=payload.current_monthly_units,
    )
    result = PromotionSimulatorService.simulate(sim_input)
    return result.to_dict()



@app.get("/api/v1/diagnostics/summary")
def get_diagnostics_summary(
    request: Request,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    all_items = repo.get_all(workspace_id=workspace_id)
    champions = [i for i in all_items if i.health_cluster == HealthCluster.CHAMPION]
    drains = [i for i in all_items if i.health_cluster == HealthCluster.DRAIN]
    budget_opps = [i for i in all_items if i.health_cluster == HealthCluster.OPPORTUNITY_BUDGET]
    rank_opps = [i for i in all_items if i.health_cluster == HealthCluster.OPPORTUNITY_RANK]

    total_net_rev = sum((i.total_net_revenue for i in all_items), Decimal("0"))
    total_organic_rev = sum((i.organic_revenue for i in all_items), Decimal("0"))
    total_ads_rev = sum((i.current_revenue for i in all_items), Decimal("0"))
    total_spend = sum((i.current_spend for i in all_items), Decimal("0"))
    total_contrib = sum((i.contribution_after_ads for i in all_items), Decimal("0"))
    total_returns = sum((i.returns_amount for i in all_items), Decimal("0"))
    total_packaging = sum((i.total_packaging for i in all_items), Decimal("0"))

    # Razão sobre denominador nulo é indefinida (None), nunca "0": ausente não vira zero. O que continua zero é o
    # zero verdadeiro (ROAS com gasto e nenhuma receita: gastou e não vendeu).
    acos_medio = (total_spend / total_ads_rev * Decimal("100")) if total_ads_rev > 0 else None
    tacos_medio = (total_spend / total_net_rev * Decimal("100")) if total_net_rev > 0 else None
    roas_medio = (total_ads_rev / total_spend) if total_spend > 0 else None
    margem_media = (total_contrib / total_net_rev * Decimal("100")) if total_net_rev > 0 else None
    contrib_before_ads = sum((i.contribution_before_ads for i in all_items), Decimal("0"))
    break_even_acos = (
        (contrib_before_ads / total_ads_rev * Decimal("100")) if total_ads_rev > 0 else None
    )

    def _text(value: Decimal | None, places: str | None = None) -> str | None:
        if value is None:
            return None
        return str(value.quantize(Decimal(places)) if places else value)

    payload = {
        "total_analyses": len(all_items),
        "total_net_revenue": str(total_net_rev),
        "total_organic_revenue": str(total_organic_rev),
        "total_ads_revenue": str(total_ads_rev),
        "total_spend": str(total_spend),
        "total_contribution_after_ads": str(total_contrib),
        "total_returns": str(total_returns),
        "total_packaging": str(total_packaging),
        "average_acos": _text(acos_medio),
        "average_tacos": _text(tacos_medio),
        "average_roas": _text(roas_medio),
        "average_margin": _text(margem_media),
        "global_acos_percent": _text(acos_medio, "0.01"),
        "global_tacos_percent": _text(tacos_medio, "0.01"),
        "break_even_acos_percent": (
            str(break_even_acos.quantize(Decimal("0.01"))) if break_even_acos is not None else None
        ),
        "counts_by_cluster": {
            "champions": len(champions),
            "drains": len(drains),
            "opportunity_budget": len(budget_opps),
            "opportunity_rank": len(rank_opps),
        },
    }
    return mask_payload(payload) if masking_enabled(request) else payload


@app.post("/api/v1/imports/preview")
async def preview_import_file(
    file: UploadFile = File(...),
    sheet_name: str | None = Form(default=None),
    table_name: str | None = Form(default=None),
) -> dict[str, Any]:
    content = await file.read(MAX_FILE_BYTES + 1)
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="O arquivo excede o limite de 10 MB.")
    try:
        parsed = parse_file(
            file.filename or "upload",
            content,
            sheet_name=sheet_name or None,
            table_name=table_name or None,
        )
    except ImportFileError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return profile_file(parsed)


@app.post("/api/v1/imports/validate-product-ads")
async def validate_product_ads_import(
    file: UploadFile = File(...),
    mapping_json: str = Form(...),
    sheet_name: str | None = Form(default=None),
    table_name: str | None = Form(default=None),
    number_format: str = Form(default="pt-BR"),
    currency_code: str = Form(default="BRL"),
) -> dict[str, Any]:
    import json

    content = await file.read(MAX_FILE_BYTES + 1)
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="O arquivo excede o limite de 10 MB.")
    try:
        mapping = json.loads(mapping_json)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=422, detail="O mapeamento enviado não é JSON válido.") from error
    if not isinstance(mapping, dict) or not all(
        isinstance(key, str) and isinstance(value, str) for key, value in mapping.items()
    ):
        raise HTTPException(status_code=422, detail="O mapeamento deve ser um objeto de campos para colunas.")

    try:
        parsed = parse_file(
            file.filename or "upload",
            content,
            sheet_name=sheet_name or None,
            table_name=table_name or None,
        )
        result = validate_product_ads(parsed, mapping, number_format, currency_code)
        if result.get("status") == "validated":
            result["decision_highlights"] = build_decision_highlights(
                "product_ads", result, mapping
            )
        return result
    except ImportFileError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/api/v1/imports/validate-order-items")
async def validate_order_items_import(
    file: UploadFile = File(...),
    mapping_json: str = Form(...),
    sheet_name: str | None = Form(default=None),
    table_name: str | None = Form(default=None),
    number_format: str = Form(default="pt-BR"),
    currency_code: str = Form(default="BRL"),
) -> dict[str, Any]:
    import json

    content = await file.read(MAX_FILE_BYTES + 1)
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="O arquivo excede o limite de 10 MB.")
    try:
        mapping = json.loads(mapping_json)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=422, detail="O mapeamento enviado não é JSON válido.") from error
    if not isinstance(mapping, dict) or not all(
        isinstance(key, str) and isinstance(value, str) for key, value in mapping.items()
    ):
        raise HTTPException(status_code=422, detail="O mapeamento deve ser um objeto de campos para colunas.")

    try:
        parsed = parse_file(
            file.filename or "upload",
            content,
            sheet_name=sheet_name or None,
            table_name=table_name or None,
        )
        result = validate_order_items(parsed, mapping, number_format, currency_code)
        if result.get("status") == "validated":
            result["decision_highlights"] = build_decision_highlights(
                "order_items", result, mapping
            )
        return result
    except ImportFileError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/api/v1/imports/export-report")
async def export_import_analysis_report(
    file: UploadFile = File(...),
    dataset_type: str = Form(...),
    mapping_json: str = Form(...),
    number_format: str = Form(default="pt-BR"),
    currency_code: str = Form(default="BRL"),
    sheet_name: str | None = Form(default=None),
    table_name: str | None = Form(default=None),
) -> Response:
    import json

    if dataset_type not in {"product_ads", "order_items"}:
        raise HTTPException(status_code=422, detail="Tipo de análise sem exportação suportada.")
    content = await file.read(MAX_FILE_BYTES + 1)
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="O arquivo excede o limite de 10 MB.")
    try:
        mapping = json.loads(mapping_json)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=422, detail="O mapeamento enviado não é JSON válido.") from error
    if not isinstance(mapping, dict) or not all(
        isinstance(key, str) and isinstance(value, str) for key, value in mapping.items()
    ):
        raise HTTPException(status_code=422, detail="O mapeamento deve ser um objeto de campos para colunas.")

    try:
        parsed = parse_file(
            file.filename or "upload",
            content,
            sheet_name=sheet_name or None,
            table_name=table_name or None,
        )
        if dataset_type == "product_ads":
            result = validate_product_ads(
                parsed, mapping, number_format, currency_code, include_records=True
            )
        else:
            result = validate_order_items(
                parsed,
                mapping,
                number_format,
                currency_code,
                include_records=True,
            )
        if result.get("status") != "validated":
            raise HTTPException(
                status_code=422,
                detail="A análise contém erros; corrija e valide os dados antes de exportar.",
            )
        result["decision_highlights"] = build_decision_highlights(
            dataset_type, result, mapping
        )
        archive = build_analysis_export_archive(
            dataset_type,
            result,
            {
                "file_name": parsed.file_name,
                "file_hash": parsed.file_hash,
                "sheet_or_table": parsed.selected_table or parsed.selected_sheet,
                "number_format": number_format,
                "currency_code": currency_code,
            },
        )
    except ImportFileError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    return Response(
        content=archive,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="dash-analytics-{dataset_type}-analysis.zip"',
            "Cache-Control": "no-store",
        },
    )


@app.post("/api/v1/imports/combine-preview")
async def combine_import_preview(
    left_file: UploadFile = File(...),
    right_file: UploadFile = File(...),
    left_key: str = Form(...),
    right_key: str = Form(...),
    cardinality: str = Form(...),
    same_source_confirmed: bool = Form(default=False),
    relationship_confirmed: bool = Form(default=False),
    left_number_format: str = Form(default="pt-BR"),
    right_number_format: str = Form(default="pt-BR"),
    left_sheet_name: str | None = Form(default=None),
    left_table_name: str | None = Form(default=None),
    right_sheet_name: str | None = Form(default=None),
    right_table_name: str | None = Form(default=None),
) -> dict[str, Any]:
    left_content = await left_file.read(MAX_FILE_BYTES + 1)
    right_content = await right_file.read(MAX_FILE_BYTES + 1)
    if len(left_content) > MAX_FILE_BYTES or len(right_content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="Cada arquivo deve ter no máximo 10 MB.")
    try:
        left = parse_file(
            left_file.filename or "base_a",
            left_content,
            sheet_name=left_sheet_name or None,
            table_name=left_table_name or None,
        )
        right = parse_file(
            right_file.filename or "base_b",
            right_content,
            sheet_name=right_sheet_name or None,
            table_name=right_table_name or None,
        )
        return combine_preview(
            left,
            right,
            left_key=left_key,
            right_key=right_key,
            cardinality=cardinality,
            left_number_format=left_number_format,
            right_number_format=right_number_format,
            same_source_confirmed=same_source_confirmed,
            relationship_confirmed=relationship_confirmed,
        )
    except ImportFileError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/api/v1/imports/sku-cost-preview")
async def analyze_sku_cost_preview(
    sales_file: UploadFile = File(...),
    costs_file: UploadFile = File(...),
    sales_mapping_json: str = Form(...),
    costs_mapping_json: str = Form(...),
    sales_number_format: str = Form(default="pt-BR"),
    costs_number_format: str = Form(default="pt-BR"),
    currency_code: str = Form(default="BRL"),
    sales_sheet_name: str | None = Form(default=None),
    sales_table_name: str | None = Form(default=None),
    costs_sheet_name: str | None = Form(default=None),
    costs_table_name: str | None = Form(default=None),
) -> dict[str, Any]:
    import json

    sales_content = await sales_file.read(MAX_FILE_BYTES + 1)
    costs_content = await costs_file.read(MAX_FILE_BYTES + 1)
    if len(sales_content) > MAX_FILE_BYTES or len(costs_content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="Cada arquivo deve ter no máximo 10 MB.")
    try:
        sales_mapping = json.loads(sales_mapping_json)
        costs_mapping = json.loads(costs_mapping_json)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=422, detail="Os mapeamentos enviados devem ser JSON válido.") from error
    for mapping in (sales_mapping, costs_mapping):
        if not isinstance(mapping, dict) or not all(
            isinstance(key, str) and isinstance(value, str) for key, value in mapping.items()
        ):
            raise HTTPException(status_code=422, detail="Cada mapeamento deve ser um objeto de campos para colunas.")

    try:
        parsed_sales = parse_file(
            sales_file.filename or "sales",
            sales_content,
            sheet_name=sales_sheet_name or None,
            table_name=sales_table_name or None,
        )
        parsed_costs = parse_file(
            costs_file.filename or "costs",
            costs_content,
            sheet_name=costs_sheet_name or None,
            table_name=costs_table_name or None,
        )
        return analyze_sku_cost_coverage(
            parsed_sales,
            parsed_costs,
            sales_mapping,
            costs_mapping,
            sales_number_format=sales_number_format,
            costs_number_format=costs_number_format,
            currency_code=currency_code,
        )
    except ImportFileError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

# A interface do produto é o app React (src/). Em produção o build (`npm run build`
# → dist/) é servido aqui mesmo, na mesma origem da API: sem CORS e com o cookie de
# sessão restrito ao domínio. As rotas da API têm prioridade sobre os arquivos.
_FRONTEND_DIST = frontend_dist()
if _FRONTEND_DIST is not None:
    app.frontend("/", directory=_FRONTEND_DIST, fallback="index.html")
else:
    @app.get("/", include_in_schema=False)
    def root() -> dict[str, str]:
        return {
            "message": "Interface React: npm run dev (http://localhost:5173) ou npm run build para servir daqui.",
            "status": "ok",
        }
