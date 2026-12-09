"""Custo do produto, tarifa e taxas por anúncio: a planilha manda; sem dado, o campo aceita digitação.

Regra (AGENTS.md §6.2, ``supplement_missing_only``): o valor digitado só completa uma lacuna. Se a planilha já traz o
dado, ele prevalece e o campo fica travado. O digitado é versionado e append-only: corrigir cria uma entrada nova que
substitui a anterior, apagar não existe. Vazio é "indisponível", nunca zero (zero só se for digitado de propósito).

De onde vem cada valor:
- Custo do produto (R$ por unidade): por SKU, no campo ``sku_unit_cost``, o mesmo que a DRE lê. "Planilha" é o
  upload de custos (Custos e despesas); "manual" é o digitado aqui.
- Tarifa (% do valor vendido): por anúncio. "Planilha" é a tarifa do relatório de Vendas (``sale_fee``, que já soma
  tarifa de venda, taxa de parcelamento e impostos), em % do valor vendido do anúncio no período.
- Taxa fixa (R$ por unidade): por anúncio. Quando a planilha de vendas traz a tarifa, ela já inclui as taxas e o
  campo fica travado ("incluída").

A sobra estimada é uma estimativa: vendas brutas (arredondadas pelo Mercado Livre) menos custo, tarifa e taxas, antes
de frete, imposto e Ads. Só existe quando os três valores existem.
"""

from __future__ import annotations

import re
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

from backend.app.analytics import listing_economics
from backend.app.analytics.listing_economics import listing_key  # noqa: F401  (reexportado: testes e rotas usam)
from backend.app.analytics.order_dre import _payload
from backend.app.core.local_db import LocalStore
from backend.app.core.masking import MASKED
from backend.app.planning.service import approve_manual_entry, create_manual_entry

ZERO = Decimal(0)
CENTS = Decimal("0.01")
NOT_RECOGNIZED = ("cancelada", "devolvida")
VALUE_PATTERN = re.compile(r"^\d{1,9}(\.\d{1,4})?$")

FIELDS: dict[str, dict[str, Any]] = {
    "unit_cost": {"field_code": "sku_unit_cost", "entity_type": "sku", "label": "Custo do produto",
                  "min": ZERO, "max": Decimal("1000000")},
    "fee_rate": {"field_code": "listing_sale_fee_rate", "entity_type": "listing", "label": "Tarifa de venda",
                 "min": ZERO, "max": Decimal(100)},
    "fixed_fee": {"field_code": "listing_fixed_fee", "entity_type": "listing", "label": "Taxa fixa por unidade",
                  "min": ZERO, "max": Decimal("100000")},
}


class InputError(ValueError):
    """Valor ou pedido inválido (vira 422)."""


class InputNotFound(InputError):
    """Anúncio não encontrado no período (vira 404)."""


class InputLocked(InputError):
    """A planilha já traz o dado, ou falta a chave para guardá-lo (vira 409)."""


def _dec(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    return parsed if parsed.is_finite() else None


def parse_value(field: str, text: str | None) -> Decimal:
    """Número com ponto decimal (a tela converte a vírgula). Vazio ou fora da faixa é recusado."""
    spec = FIELDS[field]
    cleaned = (text or "").strip()
    if not VALUE_PATTERN.match(cleaned):
        raise InputError(f"{spec['label']}: informe um número positivo, com ponto decimal (ex.: 12.50).")
    value = Decimal(cleaned)
    if value < spec["min"] or value > spec["max"]:
        raise InputError(f"{spec['label']}: use um valor entre {spec['min']} e {spec['max']}.")
    return value


def origin_of(payload: dict[str, Any]) -> str:
    """"planilha" ou "digitado". Entradas antigas sem a marca: o upload de custos tem justificativa própria."""
    declared = payload.get("origin")
    if declared in ("planilha", "digitado"):
        return str(declared)
    return "planilha" if str(payload.get("justification") or "").startswith("Planilha de custos") else "digitado"


def _live_entries(manual: list[dict[str, Any]], workspace_id: str, profile_id: str) -> dict[tuple[str, str], list[dict[str, Any]]]:
    """Entradas aprovadas e não substituídas, por (campo, entidade), da vigência mais antiga para a mais nova."""
    wanted = {spec["field_code"] for spec in FIELDS.values()}
    payloads = []
    for entry in manual:
        payload = _payload(entry)
        if (
            str(entry.get("status") or "") == "approved"
            and payload.get("field_code") in wanted
            and str(entry.get("workspace_id") or "") == workspace_id
            and str(entry.get("profile_id") or "") == profile_id
        ):
            payloads.append(payload)
    superseded = {str(p["supersedes"]) for p in payloads if p.get("supersedes")}
    live: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for payload in sorted(payloads, key=lambda p: (str(p.get("valid_from") or ""), str(p.get("created_at") or ""))):
        if str(payload.get("entry_id")) in superseded:
            continue
        live[(str(payload["field_code"]), str(payload.get("entity_id") or ""))].append(payload)
    return live


def _effective(live: dict[tuple[str, str], list[dict[str, Any]]], field_code: str, entity_id: str, on: str) -> dict[str, Any] | None:
    """Valor vigente na data: a entrada de vigência mais recente que não passa da data."""
    chosen = None
    for payload in live.get((field_code, entity_id), []):
        if str(payload.get("valid_from") or "")[:10] <= on:
            chosen = payload
    return chosen


def sheet_fee_rates(lines: list[dict[str, Any]]) -> dict[str, dict[str, Decimal]]:
    """Tarifa efetiva por anúncio nas vendas reconhecidas: Σ tarifa ÷ Σ valor vendido (razão de somas)."""
    revenue: dict[str, Decimal] = defaultdict(lambda: ZERO)
    fee: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for line in lines:
        if str(line.get("status_group") or "") in NOT_RECOGNIZED:
            continue
        key, amount, cost = listing_key(line.get("listing_id")), _dec(line.get("line_amount")), _dec(line.get("sale_fee"))
        if not key or amount is None or cost is None:
            continue  # tarifa ausente na linha: não vira zero, a linha fica fora da conta
        revenue[key] += amount
        fee[key] += cost
    return {key: {"rate": (fee[key] / revenue[key] * 100).quantize(CENTS), "revenue": revenue[key]}
            for key in revenue if revenue[key] > 0}


def _ads_context(store: LocalStore, workspace_id: str, profile_id: str, period_start: str, period_end: str) -> dict[str, Any] | None:
    """Gasto de Ads por anúncio dentro do período, ou None se nenhum relatório de Ads foi publicado."""
    periods = store.list_ads_report_periods(workspace_id, profile_id)
    if not periods:
        return None
    facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                   start_date=period_start, end_date=period_end)
    excluded = [{"from": p["period_start"], "to": p["period_end"]} for p in periods
                if not (p["period_end"] < period_start or p["period_start"] > period_end)
                and not (p["period_start"] >= period_start and p["period_end"] <= period_end)]
    return listing_economics.ads_context(facts, period_start, period_end, excluded)


def build_context(store: LocalStore, workspace_id: str, profile_id: str, period_start: str, period_end: str,
                  rows: list[dict[str, Any]], *, tax_rate: Decimal | None = None,
                  packaging: Decimal | None = None) -> dict[str, Any]:
    manual = store.list_records("manual_entries", "workspace_id = ?", (workspace_id,))
    lines = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=period_start, date_to=period_end)
    listings_by_sku: dict[str, set[str]] = defaultdict(set)
    for row in rows:
        if row.get("sku"):
            listings_by_sku[str(row["sku"])].add(listing_key(row.get("listing_id")))
    return {
        "live": _live_entries(manual, workspace_id, profile_id),
        "fees": sheet_fee_rates(lines),
        "sku_listings": {sku: len(keys) for sku, keys in listings_by_sku.items()},
        "on": period_end,
        "sales": listing_economics.aggregate_sales(lines),
        "ads": _ads_context(store, workspace_id, profile_id, period_start, period_end),
        "tax_rate": tax_rate, "packaging": packaging,
    }


def _manual_input(payload: dict[str, Any] | None) -> dict[str, Any]:
    if payload is None:
        return {"value": None, "source": None, "valid_from": None, "editable": True, "locked_reason": None, "included": False}
    digitado = origin_of(payload) == "digitado"
    return {
        "value": str(_dec(payload.get("value"))), "source": "manual" if digitado else "planilha",
        "valid_from": str(payload.get("valid_from") or "")[:10],
        "editable": digitado,
        "locked_reason": None if digitado else "A planilha de custos já traz este dado.", "included": False,
    }


def inputs_for(item: dict[str, Any], ctx: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Os três campos do anúncio: valor, origem (planilha ou manual), se aceita digitação e por que não."""
    sku = str(item.get("sku") or "")
    key = str(item.get("listing_key") or listing_key(item.get("listing_id")))
    on, live = ctx["on"], ctx["live"]

    if sku:
        cost = _manual_input(_effective(live, FIELDS["unit_cost"]["field_code"], sku, on))
        cost["shared_with"] = ctx["sku_listings"].get(sku, 1)
    else:
        cost = {"value": None, "source": None, "valid_from": None, "editable": False, "included": False,
                "shared_with": 0,
                "locked_reason": "Anúncio sem SKU: o custo é por SKU. Informe o SKU no Mercado Livre e exporte de novo."}

    sheet = ctx["fees"].get(key)
    if sheet is not None:
        fee = {"value": str(sheet["rate"]), "source": "planilha", "valid_from": None, "editable": False, "included": False,
               "locked_reason": "A planilha de vendas já traz a tarifa deste anúncio."}
        fixed = {"value": None, "source": "planilha", "valid_from": None, "editable": False, "included": True,
                 "locked_reason": "Já incluída na tarifa da planilha de vendas (tarifa + taxas)."}
    else:
        fee = _manual_input(_effective(live, FIELDS["fee_rate"]["field_code"], key, on))
        fixed = _manual_input(_effective(live, FIELDS["fixed_fee"]["field_code"], key, on))
    return {"unit_cost": cost, "fee_rate": fee, "fixed_fee": fixed}


def estimate(item: dict[str, Any], inputs: dict[str, dict[str, Any]]) -> tuple[str | None, list[str]]:
    """Sobra estimada e o que falta. Sem venda no período não há o que estimar (resultado vazio, nada faltando)."""
    gross, units = _dec(item.get("gross")), _dec(item.get("units"))
    if gross is None or units is None or gross <= 0 or units <= 0:
        return None, []
    cost, fee = _dec(inputs["unit_cost"]["value"]), _dec(inputs["fee_rate"]["value"])
    fixed = ZERO if inputs["fixed_fee"].get("included") else _dec(inputs["fixed_fee"]["value"])
    if cost is None or fee is None or fixed is None:
        return None, [name for name, value in (("unit_cost", cost), ("fee_rate", fee), ("fixed_fee", fixed)) if value is None]
    result = gross - cost * units - fee / 100 * gross - fixed * units
    return str(result.quantize(CENTS)), []


HIDDEN_REASON = "Custos ocultos: o modo privado está ligado ou o seu papel não vê custos."


def mask_item(item: dict[str, Any]) -> None:
    """Modo privado (ou papel sem acesso a custos): esconde o custo do produto e a sobra estimada.

    Tarifa e taxa fixa ficam: são do marketplace e não revelam margem sozinhas. O campo de custo vira só leitura,
    para ninguém digitar às cegas por cima de um valor que não está vendo.
    """
    cost = item["inputs"]["unit_cost"]
    if cost.get("value") is not None:
        cost["value"] = MASKED
    cost["editable"], cost["locked_reason"], cost["masked"] = False, HIDDEN_REASON, True
    if item.get("estimated_result") is not None:
        item["estimated_result"] = MASKED
    economics = item.get("economics")
    if economics is not None:
        mask_economics(economics)


#: O que revela o custo do produto: ele próprio e tudo que o inclui. Antes do custo do produto nada se esconde.
COST_KEYS = ("unit_cost", "product_cost", "contribution_before_ads", "contribution_after_ads")


def mask_economics(economics: dict[str, Any]) -> None:
    for name in COST_KEYS:
        if economics.get(name) is not None:
            economics[name] = MASKED
        if economics.get("pct_of_gross", {}).get(name) is not None:
            economics["pct_of_gross"][name] = MASKED
    economics["masked"] = True


def mask_summary(summary: dict[str, Any]) -> None:
    with_cost = summary.get("with_cost") or {}
    for name in ("product_cost", "contribution_before_ads", "contribution_after_ads"):
        if with_cost.get(name) is not None:
            with_cost[name] = MASKED
        if with_cost.get("pct_of_gross", {}).get(name) is not None:
            with_cost["pct_of_gross"][name] = MASKED  # a razão sobre a venda também revela o custo
    summary["masked"] = True


def enrich(items: list[dict[str, Any]], ctx: dict[str, Any]) -> None:
    """Campos digitáveis, cascata exata (com o relatório de Vendas) e a estimativa pelo relatório de desempenho."""
    for item in items:
        inputs = inputs_for(item, ctx)
        result, missing = estimate(item, inputs)
        item["inputs"], item["estimated_result"], item["result_missing"] = inputs, result, missing
        item["economics"] = listing_economics.for_item(item, inputs, ctx)


def save_input(store: LocalStore, workspace_id: str, profile_id: str, *, operator_id: str, period_start: str,
               period_end: str, listing_id: str, variation: str | None, field: str, value_text: str | None) -> dict[str, Any]:
    """Grava o valor digitado, versionado e já aprovado (a digitação é o próprio ato do operador)."""
    if field not in FIELDS:
        raise InputError("Campo inválido: use unit_cost, fee_rate ou fixed_fee.")
    value = parse_value(field, value_text)
    rows = store.list_listing_performance(workspace_id, profile_id, period_start, period_end)
    key = listing_key(listing_id)
    row = next((r for r in rows if r.get("listing_key") == key and (r.get("variation") or "") == (variation or "")), None)
    if row is None:
        raise InputNotFound("Anúncio não encontrado neste período.")
    ctx = build_context(store, workspace_id, profile_id, period_start, period_end, rows)
    current = inputs_for(row, ctx)[field]
    if not current["editable"]:
        raise InputLocked(current["locked_reason"] or "Este campo não aceita digitação.")

    spec = FIELDS[field]
    entity_id = str(row["sku"]) if field == "unit_cost" else key
    existing = next((p for p in reversed(ctx["live"].get((spec["field_code"], entity_id), []))
                     if str(p.get("valid_from") or "")[:10] == period_start), None)
    if existing is not None and _dec(existing.get("value")) == value:
        return _row_result(row, ctx)  # mesmo valor: nada a gravar
    entry = create_manual_entry(
        store, workspace_id=workspace_id, profile_id=profile_id, entity_type=spec["entity_type"], entity_id=entity_id,
        field_code=spec["field_code"], value=str(value), currency_code=None if field == "fee_rate" else "BRL",
        valid_from=date.fromisoformat(period_start),
        justification=f"Digitado em Vendas › Funil por anúncio (período {period_start} a {period_end}) por {operator_id}",
        entry_kind="correction" if existing is not None else "supplement", created_by=operator_id,
        supersedes=str(existing["entry_id"]) if existing is not None else None, origin="digitado",
    )
    approve_manual_entry(store, entry["entry_id"], operator_id)
    return _row_result(row, build_context(store, workspace_id, profile_id, period_start, period_end, rows))


def _row_result(row: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    item = {"listing_id": row["listing_id"], "listing_key": row.get("listing_key"), "variation": row.get("variation"),
            "sku": row.get("sku"), "gross": row.get("gross"), "units": row.get("units")}
    enrich([item], ctx)
    return {key: item[key] for key in ("listing_id", "variation", "inputs", "estimated_result", "result_missing")}
