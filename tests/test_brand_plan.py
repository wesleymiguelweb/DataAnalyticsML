"""Plano de verba por marca: alocação, cortes, prova de ROAS, meta e faixas de incerteza."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from backend.app.analytics import brand_plan


def campaign(name: str, *, spend: str = "100", revenue: str = "500", clicks: str = "200", orders: str = "10",
             lost_budget: str | None = None, lost_rank: str | None = None, won: str | None = None,
             daily_budget: str | None = None, blocks: list[tuple[str, str]] | None = None,
             status: str = "Ativa") -> brand_plan.CampaignInput:
    return brand_plan.CampaignInput(
        campaign=name,
        spend=Decimal(spend),
        revenue=Decimal(revenue),
        clicks=Decimal(clicks),
        impressions=Decimal(10000),
        orders=Decimal(orders),
        share_lost_budget=Decimal(lost_budget) if lost_budget is not None else None,
        share_lost_rank=Decimal(lost_rank) if lost_rank is not None else None,
        share_won=Decimal(won) if won is not None else None,
        daily_budget=Decimal(daily_budget) if daily_budget is not None else None,
        status=status,
        blocks=[(Decimal(a), Decimal(b)) for a, b in (blocks or [("50", "250"), ("50", "250"), ("50", "250")])],
    )


def plan(*, campaigns: list[brand_plan.CampaignInput], budget: str | None = "600", mode: str = "retorno",
         target_acos: str | None = "25", max_acos: str | None = None, goal: str | None = None,
         shared: list[brand_plan.SharedInput] | None = None, days_done: int = 15, days_in_month: int = 30,
         campaign_acos: dict[str, str] | None = None) -> dict:
    return brand_plan.build_plan(
        month="2026-12", brand="Toyng", mode=mode,
        budget=Decimal(budget) if budget is not None else None,
        budget_source="informado" if budget is not None else "sem verba",
        target_acos_pct=Decimal(target_acos) if target_acos is not None else None,
        max_acos_pct=Decimal(max_acos) if max_acos is not None else None,
        goal_revenue=Decimal(goal) if goal is not None else None,
        campaigns=campaigns, shared=shared or [], config={},
        days_in_month=days_in_month, days_done=days_done,
        data_to=None if days_done == 0 else date(2026, 12, days_done),
        campaign_acos={k: Decimal(v) for k, v in (campaign_acos or {}).items()},
    )


def by_name(result: dict) -> dict[str, dict]:
    return {line["campaign"]: line for line in result["campaigns"]}


def test_extra_budget_goes_only_to_proven_campaigns_in_roas_order() -> None:
    result = plan(campaigns=[
        campaign("A", lost_budget="10", lost_rank="10", won="10"),
        campaign("B", revenue="200", orders="4", blocks=[("50", "100")] * 3),
    ], budget="700")

    lines = by_name(result)
    assert result["status"] == "sobra" or result["status"] == "ok"
    assert lines["A"]["proof"] == "prova_acima" and Decimal(lines["A"]["planned"]["future"]) > Decimal(100)
    assert lines["B"]["proof"] == "prova_abaixo" and lines["B"]["planned"]["future"] == "100.00"
    assert lines["B"]["why"].startswith("ROAS 2.00×")


def test_a_campaign_proven_above_but_without_share_room_does_not_get_extra() -> None:
    result = plan(campaigns=[campaign("A")], budget="700")

    assert by_name(result)["A"]["proof"] == "prova_acima"
    assert by_name(result)["A"]["planned"]["future"] == "100.00"
    assert result["totals"]["leftover"] == "500.00"
    assert any("sem destino" in item for item in result["warnings"])


def test_below_baseline_cuts_the_least_efficient_first() -> None:
    result = plan(campaigns=[
        campaign("A"),
        campaign("B", revenue="200", orders="4", blocks=[("50", "100")] * 3),
        campaign("C", revenue="350", orders="7", blocks=[("20", "20"), ("20", "140"), ("60", "190")]),
    ], budget="400")

    lines = by_name(result)
    assert result["status"] == "corte"
    assert lines["B"]["planned"]["future"] == "0.00"          # ROAS 2, o menos eficiente
    assert lines["C"]["planned"]["future"] == "0.00"          # ROAS 3,5, incerto, cortado depois
    assert lines["A"]["planned"]["future"] == "100.00"        # ROAS 5, provado, preservado
    assert result["totals"]["planned_future"] == "100.00"


def test_budget_already_spent_becomes_overrun_and_never_a_negative_plan() -> None:
    result = plan(campaigns=[campaign("A")], budget="50")

    assert result["status"] == "corte"
    assert result["totals"]["over_budget"] == "50.00"
    assert by_name(result)["A"]["planned"]["future"] == "0.00"
    assert any("já passou da verba" in item for item in result["warnings"])


def test_escala_uses_the_higher_acos_and_more_campaigns_prove() -> None:
    below = campaign("A", revenue="300", orders="6", blocks=[("100", "300")] * 3)  # ROAS 3
    retorno = plan(campaigns=[below], mode="retorno", target_acos="25")             # piso 4
    escala = plan(campaigns=[below], mode="escala", target_acos=None, max_acos="40")  # piso 2,5

    assert by_name(retorno)["A"]["proof"] == "prova_abaixo"
    assert by_name(escala)["A"]["proof"] == "prova_acima"
    assert escala["acos"]["floor_roas"] == "2.50"


def test_goal_sets_the_required_roas_and_says_when_the_budget_is_not_enough() -> None:
    result = plan(campaigns=[campaign("A")], budget="600", goal="3000")

    assert result["goal"]["revenue"] == "3000.00"
    assert result["required_roas"] == "5.00"
    assert result["goal"]["required_budget"] is not None
    assert result["goal"]["status"] in {"nao_alcancavel", "conflita_com_piso"}
    assert result["goal"]["gap"] != "0.00"


def test_missing_click_volume_leaves_clicks_per_sale_unavailable_instead_of_zero() -> None:
    result = plan(campaigns=[campaign("A", clicks="10", orders="1")], budget="300")

    expected = by_name(result)["A"]["expected"]
    assert expected["cvr_pct"] is None
    assert expected["clicks_per_sale"] is None
    assert expected["orders"] is None
    assert expected["revenue"] is None


def test_wilson_interval_and_clicks_per_sale_are_consistent() -> None:
    interval = brand_plan.wilson_interval(Decimal(10), Decimal(100))
    assert interval is not None and interval[0] < Decimal("0.1") < interval[1]
    result = plan(campaigns=[campaign("A", clicks="100", orders="10")], budget="300")
    expected = by_name(result)["A"]["expected"]
    assert expected["clicks_per_sale"] == "10.0"
    low, high = (Decimal(x) for x in expected["clicks_per_sale_interval"])
    assert low < Decimal(10) < high


def test_no_budget_or_no_acos_keeps_the_baseline_and_explains_the_gap() -> None:
    without_budget = plan(campaigns=[campaign("A")], budget=None)
    without_acos = plan(campaigns=[campaign("A")], target_acos=None)

    assert without_budget["status"] == "sem_verba"
    assert by_name(without_budget)["A"]["planned"]["future"] == "100.00"
    assert any("verba definida" in item for item in without_budget["warnings"])
    assert without_acos["status"] == "sem_acos"
    assert any("ACOS alvo" in item for item in without_acos["warnings"])


def test_shared_campaigns_reserve_the_brand_run_rate_and_stay_out_of_the_allocation() -> None:
    result = plan(campaigns=[campaign("Toyng [A]")], budget="600",
                  shared=[brand_plan.SharedInput("12.12", Decimal(40), Decimal(200))])

    assert result["totals"]["spend_shared"] == "40.00"
    assert result["totals"]["shared_reserve"] == "40.00"
    assert result["shared"][0]["campaign"] == "12.12"
    # 600 − 140 gastos − 40 de reserva = 420 disponíveis; o ritmo de A é 100.
    assert result["totals"]["allocatable"] == "420.00"


def test_paused_campaign_is_reported_not_silently_mixed() -> None:
    result = plan(campaigns=[campaign("A", status="Pausada")], budget="300")
    assert any("pausada" in item.lower() for item in result["warnings"])


def test_campaign_acos_overrides_the_mode_target_only_for_that_campaign() -> None:
    result = plan(campaigns=[
        campaign("A", revenue="300", orders="6", blocks=[("100", "300")] * 3),  # ROAS 3
        campaign("B"),
    ], budget="600", target_acos="25", campaign_acos={"A": "40"})

    lines = by_name(result)
    assert lines["A"]["acos_pct"] == "40.00"
    assert lines["A"]["required_roas"] == "2.50"
    assert lines["A"]["proof"] == "prova_acima"       # 3× acima de 2,5×
    assert lines["B"]["required_roas"] == "4.00"      # segue o ACOS alvo do modo
    assert lines["B"]["proof"] == "prova_acima"       # 5× acima de 4×


def test_a_campaign_target_is_enough_when_the_account_has_no_acos() -> None:
    result = plan(campaigns=[campaign("A")], budget="600", target_acos=None, campaign_acos={"A": "25"})

    assert result["status"] != "sem_acos"
    assert by_name(result)["A"]["proof"] == "prova_acima"
    assert by_name(result)["A"]["required_roas"] == "4.00"


def test_a_campaign_without_floor_is_kept_with_an_explanation() -> None:
    result = plan(campaigns=[campaign("A")], budget="600", target_acos=None, campaign_acos={"B": "20"})

    assert result["status"] == "sem_acos"
    assert by_name(result)["A"]["proof"] == "sem_piso"
    assert by_name(result)["A"]["required_roas"] is None
    assert any("sem ACOS definido" in item for item in result["warnings"])
