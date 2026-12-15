"""Diagnóstico de campanhas a partir do relatório semanal do Mercado Ads.

Regras que estes testes fixam:
* só semanas completas entram; semana curta é listada à parte;
* ROAS é razão de somas, nunca média de razões; participação nunca é média;
* o veredito sai de evidência da própria campanha (retorno contra o ROAS objetivo e causa da perda de impressões);
* "mais verba" só é recomendado com perda por orçamento E retorno acima do objetivo;
* sem dado (participação, objetivo, gasto) o veredito diz que não dá para afirmar, nunca assume zero;
* o texto é associação e hipótese a testar, não causa.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from backend.app.analytics.campaign_diagnosis import diagnose

MONDAYS = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]


def _end(start: str, days: int = 7) -> str:
    return (date.fromisoformat(start) + timedelta(days=days - 1)).isoformat()


def row(campaign: str = "A", week: int = 0, *, spend: str = "100.00", revenue: str = "1000.00",
        lost_budget: int | None = 0, lost_rank: int | None = 90, target: str | None = "10", status: str = "Ativa",
        days: int = 7, start: str | None = None, impressions: int = 10_000) -> dict[str, Any]:
    start = start or MONDAYS[week]
    has_share = lost_budget is not None and lost_rank is not None
    return {
        "campaign_name": campaign, "campaign_status": status,
        "week_from": start, "week_to": _end(start, days), "period_days": days, "partial_week": days < 7,
        "spend": spend, "revenue": revenue, "impressions": str(impressions), "clicks": "100",
        "daily_budget": "50", "roas_target": target,
        "share_won": str(100 - lost_budget - lost_rank) if has_share else None,
        "share_lost_budget": str(lost_budget) if has_share else None,
        "share_lost_rank": str(lost_rank) if has_share else None,
        "shares_available": has_share, "shares_note": None if has_share else "sem_participacao",
    }


def campaign(result: dict[str, Any], name: str = "A") -> dict[str, Any]:
    return next(c for c in result["campaigns"] if c["campaign"] == name)


# --------------------------------------------------------------------------- janela e totais

def test_only_complete_weeks_count_and_short_ones_are_reported_apart() -> None:
    rows = [row(week=0), row(week=1), row(spend="999.00", revenue="0", days=1, start="2026-12-07")]
    result = diagnose(rows)
    assert result["weeks_used"] == 2
    assert result["weeks_excluded_partial"] == [{"from": "2026-12-07", "to": "2026-12-07", "days": 1}]
    assert Decimal(result["totals"]["spend"]) == Decimal("200.00")  # os 999 da semana curta ficam fora


def test_short_periods_older_than_the_window_are_not_listed() -> None:
    """Só importa avisar do período curto que ficou de fora e é do intervalo analisado ou mais novo."""
    rows = [row(week=i) for i in range(1, 5)] + [row(days=4, start="2026-10-08"), row(days=1, start="2026-12-07")]
    result = diagnose(rows, weeks=2)
    assert result["weeks_excluded_partial"] == [{"from": "2026-12-07", "to": "2026-12-07", "days": 1}]


def test_row_actions_are_short_enough_to_scan() -> None:
    """O texto longo do porquê vai na evidência; a ação na linha cabe em uma ou duas linhas da tabela."""
    rows = [*_two_weeks(campaign="A", lost_budget=30, lost_rank=10, revenue="1200.00"),
            *_two_weeks(campaign="B", lost_budget=0, lost_rank=90, revenue="500.00"),
            *_two_weeks(campaign="C", lost_budget=0, lost_rank=90, revenue="1200.00"),
            *_two_weeks(campaign="D", revenue="0")]
    result = diagnose(rows)
    assert all(len(c["action"]) <= 130 for c in result["campaigns"]), [len(c["action"]) for c in result["campaigns"]]


def test_the_platform_explanation_of_rank_stays_available_in_the_evidence() -> None:
    c = campaign(diagnose(_two_weeks(lost_budget=0, lost_rank=90, revenue="500.00", target="10")))
    assert any("segundo o mercado livre" in line.lower() and "relevância" in line.lower() for line in c["evidence"])


def test_window_is_the_latest_n_complete_weeks() -> None:
    rows = [row(week=i, spend=str(10 * (i + 1))) for i in range(4)]  # 10, 20, 30, 40
    result = diagnose(rows, weeks=2)
    assert result["period"] == {"from": MONDAYS[2], "to": _end(MONDAYS[3])}
    assert Decimal(result["totals"]["spend"]) == Decimal("70.00")


def test_roas_is_a_ratio_of_sums_not_a_mean_of_ratios() -> None:
    rows = [row(week=0, spend="100.00", revenue="1000.00"), row(week=1, spend="900.00", revenue="900.00")]
    c = campaign(diagnose(rows))
    assert c["roas"] == "1.90"            # 1900 / 1000, e não (10 + 1) / 2 = 5,5
    assert c["acos_percent"] == "52.63"   # 1000 / 1900


def test_no_rows_say_there_is_no_data() -> None:
    result = diagnose([])
    assert result["status"] == "sem_dados" and result["campaigns"] == []


def test_campaigns_come_ordered_by_spend() -> None:
    rows = [row("Barata", week=0, spend="10.00"), row("Cara", week=0, spend="500.00"), row("Media", week=0, spend="80.00")]
    assert [c["campaign"] for c in diagnose(rows)["campaigns"]] == ["Cara", "Media", "Barata"]


# --------------------------------------------------------------------------- veredito por campanha

def _two_weeks(**kwargs: Any) -> list[dict[str, Any]]:
    return [row(week=0, **kwargs), row(week=1, **kwargs)]


def test_budget_limited_and_above_the_objective_is_a_candidate_for_more_budget() -> None:
    c = campaign(diagnose(_two_weeks(lost_budget=30, lost_rank=10, revenue="1200.00", target="10")))
    assert c["verdict"] == "candidata_a_verba"
    assert c["share"]["limit"] == "orcamento" and c["roas_vs_target"] == "acima"
    assert "mais verba" in c["action"].lower()
    assert "não é lucro" in c["action"].lower() or "retorno bruto" in c["action"].lower()


def test_budget_limited_but_below_the_objective_must_not_get_more_budget() -> None:
    c = campaign(diagnose(_two_weeks(lost_budget=30, lost_rank=10, revenue="500.00", target="10")))
    assert c["verdict"] == "abaixo_do_objetivo" and c["roas_vs_target"] == "abaixo"
    assert "não aumente a verba" in c["action"].lower()


def test_rank_limited_with_good_return_says_more_budget_does_not_add_impressions() -> None:
    c = campaign(diagnose(_two_weeks(lost_budget=0, lost_rank=90, revenue="1200.00", target="10")))
    assert c["verdict"] == "limitada_por_classificacao" and c["share"]["limit"] == "classificacao"
    assert "mais verba não aumenta" in c["action"].lower()


def test_rank_limited_and_below_the_objective_points_at_ads_not_at_budget() -> None:
    c = campaign(diagnose(_two_weeks(lost_budget=0, lost_rank=90, revenue="500.00", target="10")))
    assert c["verdict"] == "abaixo_do_objetivo"
    assert "classificação" in c["action"].lower() and "não aumente a verba" in c["action"].lower()


def test_return_close_to_the_objective_is_not_flagged_as_below_it() -> None:
    """99% do objetivo não é o mesmo problema que 33%: dentro de 10% conta como perto, não como abaixo."""
    c = campaign(diagnose(_two_weeks(lost_budget=0, lost_rank=90, revenue="950.00", target="10")))  # ROAS 9,5 = 95%
    assert c["roas_vs_target"] == "perto" and c["roas_pct_of_target"] == "95.0"
    assert c["verdict"] == "limitada_por_classificacao"


def test_the_tolerance_edge_is_inclusive_and_just_under_it_is_below() -> None:
    edge = campaign(diagnose(_two_weeks(revenue="900.00", target="10")))      # ROAS 9,0 = 90%
    under = campaign(diagnose(_two_weeks(revenue="890.00", target="10")))     # ROAS 8,9 = 89%
    assert edge["roas_vs_target"] == "perto" and under["roas_vs_target"] == "abaixo"
    assert under["verdict"] == "abaixo_do_objetivo"


def test_close_to_the_objective_does_not_unlock_more_budget() -> None:
    c = campaign(diagnose(_two_weeks(lost_budget=30, lost_rank=10, revenue="950.00", target="10")))
    assert c["verdict"] == "manter"
    assert "antes de aumentar a verba" in c["action"].lower()


def test_how_much_of_the_objective_was_reached_is_reported_when_both_exist() -> None:
    assert campaign(diagnose(_two_weeks(revenue="1600.00", target="8")))["roas_pct_of_target"] == "200.0"
    assert campaign(diagnose(_two_weeks(revenue="1600.00", target=None)))["roas_pct_of_target"] is None
    assert campaign(diagnose(_two_weeks(spend="0", revenue="0", target="8")))["roas_pct_of_target"] is None


def test_spend_with_no_attributed_sale_is_flagged_first() -> None:
    c = campaign(diagnose(_two_weeks(revenue="0", lost_budget=30, lost_rank=10)))
    assert c["verdict"] == "sem_venda" and c["roas"] == "0.00"


def test_a_single_complete_week_is_too_little_to_act_on() -> None:
    c = campaign(diagnose([row(week=0, lost_budget=30, lost_rank=10, revenue="1200.00")]))
    assert c["verdict"] == "poucos_dados" and c["weeks"] == 1


def test_mixed_causes_do_not_recommend_anything_drastic() -> None:
    rows = [row(week=0, lost_budget=30, lost_rank=10, revenue="1200.00"), row(week=1, lost_budget=0, lost_rank=90, revenue="1200.00")]
    c = campaign(diagnose(rows))
    assert c["share"]["limit"] == "misto" and c["verdict"] == "manter"


def test_no_clear_bottleneck_and_good_return_keeps_the_campaign() -> None:
    c = campaign(diagnose(_two_weeks(lost_budget=2, lost_rank=20, revenue="1200.00", target="10")))
    assert c["share"]["limit"] == "sem_gargalo" and c["verdict"] == "manter"


def test_share_not_computed_never_becomes_a_cause_nor_zero() -> None:
    c = campaign(diagnose(_two_weeks(lost_budget=None, lost_rank=None, revenue="1200.00", target="10")))
    assert c["share"]["limit"] == "indisponivel" and c["share"]["weeks_with_share"] == 0
    assert c["verdict"] == "manter"
    assert "participação indisponível" in " ".join(c["evidence"]).lower()


def test_missing_objective_does_not_allow_the_budget_recommendation() -> None:
    c = campaign(diagnose(_two_weeks(lost_budget=30, lost_rank=10, revenue="1200.00", target=None)))
    assert c["roas_vs_target"] == "sem_objetivo" and c["verdict"] == "manter"


def test_campaign_that_did_not_spend_has_no_roas_and_is_not_judged() -> None:
    c = campaign(diagnose(_two_weeks(spend="0", revenue="0", lost_budget=None, lost_rank=None)))
    assert c["verdict"] == "sem_gasto" and c["roas"] is None and c["acos_percent"] is None


def test_status_and_platform_settings_are_the_latest_ones() -> None:
    rows = [row(week=0, status="Ativa", target="10"), row(week=1, status="Pausada", target="12")]
    c = campaign(diagnose(rows))
    assert c["status"] == "Pausada" and Decimal(c["roas_target"]) == Decimal(12) and Decimal(c["daily_budget"]) == Decimal(50)


# --------------------------------------------------------------------------- agregados da conta

def test_account_share_counts_rows_and_spend_without_averaging_percentages() -> None:
    rows = [row("A", 0, spend="300.00", lost_budget=0, lost_rank=90), row("A", 1, spend="300.00", lost_budget=0, lost_rank=90),
            row("B", 0, spend="100.00", lost_budget=40, lost_rank=5), row("B", 1, spend="100.00", lost_budget=40, lost_rank=5)]
    share = diagnose(rows)["share"]
    by = {c["code"]: c for c in share["classes"]}
    assert (by["classificacao"]["rows"], by["classificacao"]["spend_pct"]) == (2, "75.0")
    assert (by["orcamento"]["rows"], by["orcamento"]["spend_pct"]) == (2, "25.0")
    assert not {"won", "lost_budget", "lost_rank"} & share.keys()


def test_verdict_summary_splits_spend_by_verdict_and_adds_up() -> None:
    rows = [*_two_weeks(campaign="Boa", spend="300.00", revenue="6000.00", lost_budget=30, lost_rank=10),
            *_two_weeks(campaign="Ruim", spend="100.00", revenue="400.00", lost_budget=0, lost_rank=90)]
    summary = {v["code"]: v for v in diagnose(rows)["verdicts"]}
    assert summary["candidata_a_verba"]["campaigns"] == 1 and summary["candidata_a_verba"]["spend_pct"] == "75.0"
    assert summary["abaixo_do_objetivo"]["campaigns"] == 1 and summary["abaixo_do_objetivo"]["spend_pct"] == "25.0"


# --------------------------------------------------------------------------- teto mensal e leitura

def test_monthly_cap_is_shown_when_set_and_is_none_when_not() -> None:
    rows = [row("A", week=0), row("A", week=1), row("B", week=0), row("B", week=1)]
    result = diagnose(rows, caps={"A": "500.00"}, cap_month="2026-11")
    assert campaign(result, "A")["monthly_cap"] == "500.00" and campaign(result, "B")["monthly_cap"] is None
    assert result["cap_month"] == "2026-11"


def test_result_tells_how_to_read_it_and_that_it_is_not_profit_or_cause() -> None:
    result = diagnose([row(week=0), row(week=1)])
    reading = " ".join(result["how_to_read"]).lower()
    assert "não é lucro" in reading and "hipótese" in reading


def test_diagnosis_is_deterministic() -> None:
    rows = [row("A", 0), row("A", 1), row("B", 0), row("B", 1, lost_budget=30, lost_rank=10)]
    assert diagnose(rows) == diagnose(list(reversed(rows)))


# --------------------------------------------------------------------------- evidência em dias (exportação de período único)

def _single_period(days: int, **kwargs: Any) -> dict[str, Any]:
    """Uma linha por campanha cobrindo o período inteiro, como o relatório de campanha do Mercado Ads exportado de uma vez."""
    start = date(2026, 12, 10) - timedelta(days=days - 1)
    return row(start=start.isoformat(), days=days, **kwargs)


def test_one_long_period_is_enough_evidence_and_is_described_in_days() -> None:
    """91 dias numa linha só valem 13 semanas de dado, não "1 semana": o veredito sai da evidência, não de 'poucos dados'."""
    result = diagnose([_single_period(91, campaign="A", revenue="1200.00", lost_budget=30, lost_rank=10, target="10")])
    c = campaign(result)
    assert (result["weeks_used"], result["days_used"], c["weeks"], c["days"]) == (1, 91, 1, 91)
    assert c["verdict"] == "candidata_a_verba"
    assert c["evidence"][0] == "91 dias de dados analisados (13.0 semanas), em 1 período(s)."
    assert result["method"]["min_days_per_campaign"] == 14


def test_a_period_shorter_than_two_weeks_is_still_too_little_data() -> None:
    result = diagnose([_single_period(10, campaign="A", revenue="1200.00")])
    c = campaign(result)
    assert c["verdict"] == "poucos_dados" and c["days"] == 10
    assert "14 dias" in c["action"]


def test_two_complete_weeks_keep_the_week_wording() -> None:
    result = diagnose(_two_weeks(campaign="A"))
    c = campaign(result)
    assert (result["days_used"], c["days"]) == (14, 14)
    assert c["evidence"][0] == "2 semana(s) completa(s) analisada(s)."


# --------------------------------------------------------------------------- dinheiro da mesma fonte das outras telas

def _ads_money_row(campaign: str = "A", *, start: str = "2026-11-02", end: str = "2026-11-15",
                   spend: str = "150.00", revenue: str = "1600.00") -> dict[str, Any]:
    return {"campaign_name": campaign, "period_start": start, "period_end": end,
            "spend": spend, "attributed_revenue": revenue}


def test_money_comes_from_the_ads_report_when_it_covers_the_same_window() -> None:
    """O relatório por anúncio é a fonte das outras telas de Ads: o diagnóstico não pode divergir dele."""
    rows = _two_weeks(campaign="A", spend="100.00", revenue="1000.00")
    result = diagnose(rows, money_rows=[_ads_money_row(spend="150.00", revenue="1600.00")])
    c = campaign(result)
    assert result["money_source"] == "ads_report"
    assert (c["money_source"], c["spend"], c["attributed_revenue"]) == ("ads_report", "150.00", "1600.00")
    assert (result["totals"]["spend"], result["totals"]["attributed_revenue"]) == ("150.00", "1600.00")
    # O relatório de campanha continua na conferência, com a diferença explícita.
    recon = result["reconciliation"]
    assert recon["campaign_report"] == {"spend": "200.00", "attributed_revenue": "2000.00"}
    assert recon["ads_report"] == {"spend": "150.00", "attributed_revenue": "1600.00"}
    assert recon["difference"] == {"spend": "-50.00", "attributed_revenue": "-400.00"}


def test_without_the_ads_report_the_campaign_report_answers_and_says_so() -> None:
    result = diagnose(_two_weeks(campaign="A", spend="100.00", revenue="1000.00"))
    c = campaign(result)
    assert (result["money_source"], c["money_source"]) == ("campaign_report", "campaign_report")
    assert result["reconciliation"]["ads_report"] is None
    assert "as telas de Ads usam o relatório por anúncio" in result["reconciliation"]["note"]


def test_ads_report_missing_a_campaign_is_not_mixed_with_the_campaign_report() -> None:
    """Misturar as duas fontes numa mesma soma produziria um total que não existe em nenhuma delas."""
    rows = _two_weeks(campaign="A") + _two_weeks(campaign="B")
    result = diagnose(rows, money_rows=[_ads_money_row("A")])
    assert result["money_source"] == "campaign_report"
    assert "não tem todas as campanhas do relatório de campanha" in result["reconciliation"]["note"]
    assert result["reconciliation"]["ads_report"] is None


def test_ads_report_from_another_window_is_not_used() -> None:
    result = diagnose(
        _two_weeks(campaign="A"),
        money_rows=[_ads_money_row(start="2026-09-01", end="2026-09-30")],
    )
    assert result["money_source"] == "campaign_report"
    assert "não cobre o mesmo intervalo" in result["reconciliation"]["note"]
