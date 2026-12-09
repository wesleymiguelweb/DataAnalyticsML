"""Custo do produto, tarifa e taxas por anúncio: a planilha manda; sem dado, o campo aceita digitação.

Cobre a precedência (planilha trava o campo), o cálculo exato da sobra estimada, vazio nunca vira zero,
versionamento append-only, custo por SKU compartilhado entre anúncios e a rota HTTP."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics import listing_costs, sku_costs
from backend.app.core.local_db import LocalStore
from backend.app.core.masking import MASKED
from backend.app.imports import ml_reports_service as service
from backend.app.main import app
from backend.app.planning.service import approve_manual_entry, create_manual_entry
from tests.test_listing_performance import SAMPLE, commit, row, store, view, xlsx  # noqa: F401  (store é fixture)

WS, PROFILE = "ws_principal", "loja_oficial"
START, END = "2026-10-31", "2026-11-30"
PERIOD = f"{START}_{END}"


def save(store: LocalStore, listing: str, field: str, value: str, *, variation: str | None = None) -> dict:
    return listing_costs.save_input(store, WS, PROFILE, operator_id="teste", period_start=START, period_end=END,
                                    listing_id=listing, variation=variation, field=field, value_text=value)


def item(store: LocalStore, listing: str, **kwargs) -> dict:
    found = [i for i in view(store, **kwargs)["items"] if i["listing_id"] == listing]
    assert len(found) == 1
    return found[0]


def seed_sales(store: LocalStore, lines: list[dict]) -> None:
    """Linhas de venda (itens de pedido) como o importador de Vendas as publica."""
    facts = []
    for number, line in enumerate(lines, start=1):
        payload = {"order_id": f"V{number}", "order_item_id": "1", "order_date": "2026-11-10", "status_group": "entregue",
                   "quantity": "1", **line}
        facts.append({"fact_id": str(uuid.uuid4()), "grain": "order_item", "entity_id": f"V{number}",
                      "fact_date": "2026-11-10", "source_row": number, "payload": payload})
    store.publish_import_batch(
        batch_id="lote-vendas", workspace_id=WS, profile_id=PROFILE, data_source_id="src-vendas-teste",
        dataset_type="order_items", file_hash="hash-vendas", rows_total=len(facts), rows_valid=len(facts),
        rows_quarantined=0, committed_at="2026-12-01T00:00:00+00:00", manifest={"kind": "order_items"},
        facts=facts, quarantine=[], audit=service._audit("teste", "lote-vendas", "order_items", len(facts)),
    )


def manual_entries(store: LocalStore) -> list[dict]:
    return store.list_records("manual_entries", "workspace_id = ?", (WS,))


# ---------------------------------------------------------------------------------------------------------------
# Estado inicial: nada vira zero
# ---------------------------------------------------------------------------------------------------------------

def test_fields_start_empty_and_editable_and_nothing_is_estimated(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    tapete = item(store, "1001")  # tem SKU e vendas
    for name in ("unit_cost", "fee_rate", "fixed_fee"):
        field = tapete["inputs"][name]
        assert field["value"] is None and field["source"] is None and field["editable"] is True
    assert tapete["inputs"]["unit_cost"]["shared_with"] == 1
    assert tapete["estimated_result"] is None  # sem os três valores não há estimativa, nem zero
    assert tapete["result_missing"] == ["unit_cost", "fee_rate", "fixed_fee"]


def test_listing_without_sku_cannot_take_a_cost_but_still_takes_fees(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    vaso = item(store, "1003")  # sem SKU e sem vendas
    cost = vaso["inputs"]["unit_cost"]
    assert cost["editable"] is False and "sem SKU" in cost["locked_reason"]
    assert vaso["inputs"]["fee_rate"]["editable"] is True  # tarifa é por anúncio, não depende de SKU
    assert vaso["estimated_result"] is None and vaso["result_missing"] == []  # sem venda: nada a estimar
    with pytest.raises(listing_costs.InputLocked, match="sem SKU"):
        save(store, "1003", "unit_cost", "10")
    assert manual_entries(store) == []  # nada foi gravado


# ---------------------------------------------------------------------------------------------------------------
# Cálculo exato e ordenação
# ---------------------------------------------------------------------------------------------------------------

def test_estimate_is_exact_and_sorts_by_result(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    save(store, "1001", "unit_cost", "10")
    save(store, "1001", "fee_rate", "14.5")
    answer = save(store, "1001", "fixed_fee", "6.25")
    # 2.000 − 10×20 − 14,5% × 2.000 − 6,25×20 = 2.000 − 200 − 290 − 125
    assert answer["estimated_result"] == "1385.00" and answer["result_missing"] == []
    assert answer["inputs"]["unit_cost"] == {**answer["inputs"]["unit_cost"], "value": "10", "source": "manual",
                                             "valid_from": START, "editable": True}
    ordered = view(store, sort="result", direction="desc")["items"]
    assert ordered[0]["listing_id"] == "1001" and ordered[0]["estimated_result"] == "1385.00"
    assert all(i["estimated_result"] is None for i in ordered[1:])  # ausente fica por último
    asc = view(store, sort="result", direction="asc")["items"]
    assert asc[0]["listing_id"] == "1001"  # ausente fica por último também em ordem crescente


def test_missing_stays_unavailable_but_an_explicit_zero_counts(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    only_cost = save(store, "1001", "unit_cost", "10")
    assert only_cost["estimated_result"] is None and only_cost["result_missing"] == ["fee_rate", "fixed_fee"]
    save(store, "1001", "fee_rate", "0")  # zero digitado de propósito é um valor
    done = save(store, "1001", "fixed_fee", "0")
    assert done["estimated_result"] == "1800.00"  # 2.000 − 10×20


# ---------------------------------------------------------------------------------------------------------------
# Versionamento
# ---------------------------------------------------------------------------------------------------------------

def test_correction_supersedes_and_nothing_is_deleted(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    save(store, "1001", "unit_cost", "10")
    assert len(manual_entries(store)) == 1
    save(store, "1001", "unit_cost", "10")  # mesmo valor: nada a gravar
    assert len(manual_entries(store)) == 1
    fixed = save(store, "1001", "unit_cost", "12")
    assert fixed["inputs"]["unit_cost"]["value"] == "12"
    entries = manual_entries(store)
    assert len(entries) == 2  # o valor antigo continua no histórico
    payloads = sorted((listing_costs._payload(e) for e in entries), key=lambda p: p["created_at"])
    assert payloads[0]["entry_kind"] == "supplement" and payloads[1]["entry_kind"] == "correction"
    assert payloads[1]["supersedes"] == payloads[0]["entry_id"]
    assert all(p["status"] == "approved" and p["origin"] == "digitado" and p["created_by"] == "teste" for p in payloads)


def test_typed_cost_reaches_the_same_registry_the_dre_reads(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    save(store, "1001", "unit_cost", "10")
    approved = sku_costs.approved_costs(manual_entries(store), WS, PROFILE)
    assert approved[("TAP-1", START)]["value"] == "10"  # é o custo por SKU que DRE e "SKUs sem custo" já consomem


def test_cost_is_by_sku_and_shared_between_listings(store: LocalStore) -> None:
    content = xlsx([row("5001", "Copo A", "100", "5", "R$ 100", sku="COPO"),
                    row("5002", "Copo B", "80", "2", "R$ 40", sku="COPO")])
    commit(store, content)
    save(store, "5001", "unit_cost", "3.5")
    other = item(store, "5002")
    assert other["inputs"]["unit_cost"]["value"] == "3.5" and other["inputs"]["unit_cost"]["shared_with"] == 2
    assert other["inputs"]["fee_rate"]["value"] is None  # tarifa é do anúncio, não se espalha pelo SKU


# ---------------------------------------------------------------------------------------------------------------
# A planilha manda
# ---------------------------------------------------------------------------------------------------------------

def test_sales_sheet_fee_takes_precedence_and_locks_fee_and_fixed_fee(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    save(store, "1001", "fee_rate", "30")  # digitado antes de a planilha chegar
    seed_sales(store, [
        {"listing_id": "MLB1001", "line_amount": "100", "sale_fee": "20"},   # 20% numa linha pequena
        {"listing_id": "MLB1001", "line_amount": "300", "sale_fee": "30"},   # 10% numa linha grande
        {"listing_id": "MLB1001", "line_amount": "100", "sale_fee": "50", "status_group": "cancelada"},  # fora da conta
        {"listing_id": "MLB1001", "line_amount": "100", "sale_fee": None},                              # tarifa ausente: fora
        {"listing_id": "MLB1002", "line_amount": "100", "sale_fee": "20"},
    ])
    tapete = item(store, "1001")
    fee, fixed = tapete["inputs"]["fee_rate"], tapete["inputs"]["fixed_fee"]
    assert fee["value"] == "12.50" and fee["source"] == "planilha" and fee["editable"] is False  # 50 ÷ 400: razão de somas, não média (15%)
    assert fixed["included"] is True and fixed["editable"] is False and "tarifa + taxas" in fixed["locked_reason"]
    before = len(manual_entries(store))
    for field, value in (("fee_rate", "10"), ("fixed_fee", "5")):
        with pytest.raises(listing_costs.InputLocked):
            save(store, "1001", field, value)
    assert len(manual_entries(store)) == before  # recusado: nada gravado
    save(store, "1001", "unit_cost", "10")
    assert item(store, "1001")["estimated_result"] == "1550.00"  # 2.000 − 200 − 12,5% × 2.000, taxa já incluída


def test_cost_from_the_cost_sheet_locks_the_field(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    entry = create_manual_entry(
        store, workspace_id=WS, profile_id=PROFILE, entity_type="sku", entity_id="TAP-1", field_code="sku_unit_cost",
        value="8", currency_code="BRL", valid_from=date(2026, 1, 1), justification="Planilha de custos 'c.xlsx' importada",
        entry_kind="supplement", created_by="teste", supersedes=None, origin="planilha")
    approve_manual_entry(store, entry["entry_id"], "teste")
    cost = item(store, "1001")["inputs"]["unit_cost"]
    assert cost["value"] == "8" and cost["source"] == "planilha" and cost["editable"] is False
    with pytest.raises(listing_costs.InputLocked, match="planilha"):
        save(store, "1001", "unit_cost", "9")


def test_cost_not_yet_in_force_is_not_used(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    entry = create_manual_entry(
        store, workspace_id=WS, profile_id=PROFILE, entity_type="sku", entity_id="TAP-1", field_code="sku_unit_cost",
        value="8", currency_code="BRL", valid_from=date(2026, 12, 1), justification="Digitado depois do período",
        entry_kind="supplement", created_by="teste", supersedes=None, origin="digitado")
    approve_manual_entry(store, entry["entry_id"], "teste")
    assert item(store, "1001")["inputs"]["unit_cost"]["value"] is None  # vigência começa depois do fim do período


def test_pending_entries_are_ignored(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    create_manual_entry(
        store, workspace_id=WS, profile_id=PROFILE, entity_type="sku", entity_id="TAP-1", field_code="sku_unit_cost",
        value="8", currency_code="BRL", valid_from=date(2026, 1, 1), justification="Aguardando aprovação",
        entry_kind="supplement", created_by="teste", supersedes=None, origin="digitado")  # fica pending_review
    assert item(store, "1001")["inputs"]["unit_cost"]["value"] is None


def test_origin_of_legacy_entries_without_the_mark() -> None:
    assert listing_costs.origin_of({"justification": "Planilha de custos 'x.xlsx' importada por admin"}) == "planilha"
    assert listing_costs.origin_of({"justification": "Ajuste do gerente"}) == "digitado"
    assert listing_costs.origin_of({"origin": "digitado", "justification": "Planilha de custos"}) == "digitado"


# ---------------------------------------------------------------------------------------------------------------
# Validação
# ---------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("field,value", [
    ("unit_cost", ""), ("unit_cost", "abc"), ("unit_cost", "-1"), ("unit_cost", "1,5"), ("unit_cost", "1e3"),
    ("unit_cost", "1000001"), ("fee_rate", "100.01"), ("fixed_fee", "100001"), ("fee_rate", "10.12345"),
])
def test_invalid_values_are_refused_and_nothing_is_written(store: LocalStore, field: str, value: str) -> None:
    commit(store, xlsx(SAMPLE))
    with pytest.raises(listing_costs.InputError):
        save(store, "1001", field, value)
    assert manual_entries(store) == []


def test_limits_are_inclusive(store: LocalStore) -> None:
    assert listing_costs.parse_value("fee_rate", "100") == Decimal(100)
    assert listing_costs.parse_value("fee_rate", "0") == Decimal(0)
    assert listing_costs.parse_value("unit_cost", "12.5") == Decimal("12.5")


def test_unknown_listing_and_variation_mismatch_are_not_found(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    with pytest.raises(listing_costs.InputNotFound):
        save(store, "999999", "unit_cost", "1")
    with pytest.raises(listing_costs.InputNotFound):
        save(store, "1007", "fee_rate", "10", variation="Branco")  # 1007 só existe na variação Preto
    assert save(store, "1007", "fee_rate", "10", variation="Preto")["inputs"]["fee_rate"]["value"] == "10"


# ---------------------------------------------------------------------------------------------------------------
# Rota HTTP
# ---------------------------------------------------------------------------------------------------------------

def put(client: TestClient, **body) -> object:
    payload = {"listing_id": "1001", "period": PERIOD, "field": "unit_cost", "value": "10", **body}
    return client.put("/api/v1/listings/inputs", json=payload)


def test_put_route_roundtrip_and_error_codes(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    client = TestClient(app)
    ok = put(client)
    assert ok.status_code == 200 and ok.json()["inputs"]["unit_cost"]["source"] == "manual"
    listed = client.get("/api/v1/listings/performance?sort=result&segment=vendem").json()
    assert listed["available"] and listed["sort"] == "result:desc"
    tapete = next(i for i in listed["items"] if i["listing_id"] == "1001")
    assert tapete["inputs"]["unit_cost"]["value"] == "10" and tapete["result_missing"] == ["fee_rate", "fixed_fee"]
    assert put(client, value="1,5").status_code == 422              # vírgula: a tela converte antes de enviar
    assert put(client, field="margem").status_code == 422           # campo fora da lista
    assert put(client, listing_id="999999").status_code == 404
    assert put(client, listing_id="1003").status_code == 409        # sem SKU: custo não tem chave
    assert put(client, period="2026-11").status_code == 422
    assert client.put("/api/v1/listings/inputs", json={"listing_id": "1001", "period": PERIOD, "field": "unit_cost",
                                                       "value": "1", "extra": "x"}).status_code == 422
    seed_sales(store, [{"listing_id": "MLB1001", "line_amount": "100", "sale_fee": "10"}])
    assert put(client, field="fee_rate", value="9").status_code == 409  # a planilha de vendas já traz a tarifa


def test_put_route_needs_a_writer_role(store: LocalStore, monkeypatch: pytest.MonkeyPatch) -> None:
    commit(store, xlsx(SAMPLE))
    client = TestClient(app)
    monkeypatch.setenv("LOCAL_AUTH_ENABLED", "true")
    denied = put(client)
    assert denied.status_code in (401, 403)  # sem sessão não grava
    assert manual_entries(store) == []


def fill_1001(store: LocalStore) -> None:
    for field, value in (("unit_cost", "10"), ("fee_rate", "14.5"), ("fixed_fee", "6.25")):
        save(store, "1001", field, value)


def test_private_mode_hides_cost_and_result_but_keeps_fees(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    fill_1001(store)
    client = TestClient(app)
    plain = client.get("/api/v1/listings/performance?segment=vendem").json()
    hidden = client.get("/api/v1/listings/performance?segment=vendem", headers={"X-Mask-Sensitive": "true"}).json()
    real = next(i for i in plain["items"] if i["listing_id"] == "1001")
    masked = next(i for i in hidden["items"] if i["listing_id"] == "1001")
    assert plain["costs_masked"] is False and hidden["costs_masked"] is True
    assert real["inputs"]["unit_cost"]["value"] == "10" and real["estimated_result"] == "1385.00"
    cost = masked["inputs"]["unit_cost"]
    assert cost["value"] == MASKED and cost["editable"] is False and cost["masked"] is True and cost["locked_reason"]
    assert masked["estimated_result"] == MASKED
    assert masked["inputs"]["fee_rate"]["value"] == "14.5" and masked["inputs"]["fixed_fee"]["value"] == "6.25"
    assert "1385" not in str(hidden) and '"10"' not in str(masked["inputs"]["unit_cost"])  # nada do valor real escapa


def test_private_mode_never_orders_by_the_hidden_result(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    fill_1001(store)
    client = TestClient(app)
    hidden = client.get("/api/v1/listings/performance?sort=result&direction=asc", headers={"X-Mask-Sensitive": "true"}).json()
    assert hidden["sort"] == "gross:asc"
    assert client.get("/api/v1/listings/performance?sort=result").json()["sort"] == "result:desc"  # sem o modo, ordena


def test_private_mode_masks_the_put_response_but_still_saves(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    client = TestClient(app)
    response = client.put("/api/v1/listings/inputs", headers={"X-Mask-Sensitive": "true"},
                          json={"listing_id": "1001", "period": PERIOD, "field": "unit_cost", "value": "10"})
    assert response.status_code == 200 and response.json()["inputs"]["unit_cost"]["value"] == MASKED
    assert len(manual_entries(store)) == 1
    listed = client.get("/api/v1/listings/performance").json()["items"]
    assert next(i for i in listed if i["listing_id"] == "1001")["inputs"]["unit_cost"]["value"] == "10"  # gravou o real
