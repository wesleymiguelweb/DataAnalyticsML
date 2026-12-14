"""Inteligência de anúncios de Ads: estatística exata com dados sintéticos de resposta conhecida.

O que estes testes fixam (docs/contracts/ads_intelligence.md):
* razão das somas, nunca média de razões; ausente (pedido desconhecido) nunca vira zero;
* "sem venda" é julgado pela conversão da campanha SEM o próprio anúncio, com correção de múltiplos testes;
* a regra de parada (cliques necessários para concluir) vem da fórmula, e anúncio já fora do ar não conta como economia;
* a diferença de ROAS contra a conta se decompõe exatamente em conversão, ticket e custo por clique;
* tudo é determinístico e serializável em JSON; nada de numpy vaza para a resposta.
"""

from __future__ import annotations

import json
import math
from decimal import Decimal

import numpy as np
import pytest

from backend.app.analytics import ads_intelligence as ai
from backend.app.analytics.ads_intelligence import AdRow
from backend.app.analytics.statistics import wilson_interval

START, END = "2026-09-11", "2026-12-10"


def ad(campaign: str = "A", n: int = 1, *, clicks: int = 100, orders: int | None = 2, spend: str = "10.00",
       revenue: str = "100.00", status: str | None = "Ativo", title: str | None = None) -> AdRow:
    return AdRow(campaign=campaign, ad_id=f"MLB{n:010d}", title=title if title is not None else f"Produto {n}", status=status,
                 impressions=clicks * 50, clicks=clicks, spend=Decimal(spend), revenue=Decimal(revenue), orders=orders)


def items(rows: list[AdRow], start: str = START, end: str = END):
    return [(row, start, end) for row in rows]


def by_key(result: dict) -> dict[str, dict]:
    return {a["key"]: a for a in result["ads"]}


# --------------------------------------------------------------------------- estatística básica

def test_the_conversion_interval_comes_from_the_shared_formula() -> None:
    # A fórmula e seus casos de borda ficam em tests/test_statistics.py; aqui só se fixa
    # que a inteligência de Ads usa aquela, e não uma cópia própria.
    assert ai.wilson_interval is wilson_interval


def test_benjamini_hochberg_controls_the_false_discovery_rate() -> None:
    assert ai.benjamini_hochberg([0.01, 0.04, 0.03, 0.005], q=0.05) == [True, True, True, True]
    assert ai.benjamini_hochberg([0.001, 0.2, 0.3, 0.04], q=0.05) == [True, False, False, False]
    assert ai.benjamini_hochberg([0.5, 0.6], q=0.05) == [False, False]
    # Muitos testes tornam cada um mais exigente: o mesmo p=0,01 passa entre 2 testes e não passa entre 200.
    assert ai.benjamini_hochberg([0.01, 0.9], q=0.10)[0] is True
    assert ai.benjamini_hochberg([0.01] + [0.9] * 199, q=0.10)[0] is False


def test_status_groups_fold_accents_and_gender() -> None:
    assert [ai.status_group(s) for s in ("Ativo", "ATIVA", "Pausado", "Desativada", "Movido", "", None, "outro")] == [
        "ativo", "ativo", "pausado", "desativado", "movido", "desconhecido", "desconhecido", "desconhecido"]


# --------------------------------------------------------------------------- descritiva

def test_totals_are_ratios_of_sums_not_means_of_ratios() -> None:
    rows = [ad("A", 1, clicks=100, orders=2, spend="10.00", revenue="100.00"),
            ad("A", 2, clicks=300, orders=6, spend="30.00", revenue="300.00"),
            ad("A", 3, clicks=100, orders=0, spend="20.00", revenue="0.00")]
    totals = ai.build(items(rows))["totals"]
    assert (totals["clicks"], totals["orders"], totals["spend"], totals["revenue"]) == (500, 8, "60.00", "400.00")
    assert (totals["roas"], totals["acos_percent"], totals["cpc"], totals["cvr_percent"], totals["ticket"]) == (
        "6.67", "15.00", "0.12", "1.60", "50.00")      # a média dos ROAS das três linhas daria 6,67 por acaso; a de CVR, não


def test_unknown_orders_are_never_counted_as_zero() -> None:
    rows = [ad("A", 1, orders=None), ad("A", 2, orders=3)]
    result = ai.build(items(rows))
    assert result["totals"]["orders"] is None and result["totals"]["cvr_percent"] is None and result["totals"]["orders_known"] is False
    assert by_key(result)["A::MLB0000000001"]["verdict"] == "sem_base"


def test_pareto_counts_how_few_ads_hold_the_revenue() -> None:
    revenues = ["500", "300", "100", "50", "30", "10", "5", "3", "1", "1"]
    rows = [ad("A", n, spend="10.00", revenue=r) for n, r in enumerate(revenues, start=1)]
    rows += [ad("A", 11, spend="10.00", revenue="0"), ad("A", 12, spend="10.00", revenue="0")]
    c = ai.build(items(rows))["concentration"]
    assert (c["ads"], c["ads_for_80_percent_revenue"], c["ads_for_80_percent_revenue_share_pct"]) == (12, 2, "16.67")
    assert c["top10_revenue_share_pct"] == "100.00" and c["top10_spend_share_pct"] == "83.33"
    assert (c["ads_without_revenue"], c["spend_without_revenue"], c["spend_without_revenue_share_pct"]) == (2, "20.00", "16.67")
    assert c["curve"][0]["ads_pct"] < c["curve"][-1]["ads_pct"] == 100.0 and c["curve"][-1]["revenue_pct"] == pytest.approx(100.0)


def test_concentration_is_by_ad_across_campaigns_and_says_when_it_cannot_be_measured() -> None:
    rows = [ad("A", 1, spend="10", revenue="100"), ad("B", 1, spend="10", revenue="100"), ad("A", 2, spend="10", revenue="0")]
    assert ai.concentration(rows)["ads"] == 2                    # o mesmo anúncio em duas campanhas conta uma vez
    assert ai.concentration([ad("A", 1, revenue="0")])["status"] == "indisponivel"


def test_spend_by_ad_status_shows_what_is_already_out_of_the_air() -> None:
    rows = [ad("A", 1, spend="60"), ad("A", 2, spend="30", status="Desativada"), ad("A", 3, spend="10", status="Movido"),
            ad("A", 4, spend="0.00", status=None)]
    table = {s["status"]: s for s in ai.build(items(rows))["by_status"]}
    assert (table["ativo"]["spend"], table["ativo"]["spend_share_pct"]) == ("60.00", "60.00")
    assert table["desativado"]["spend"] == "30.00" and table["movido"]["spend_share_pct"] == "10.00"
    assert table["desconhecido"]["rows"] == 1


# --------------------------------------------------------------------------- inferencial e prescritiva

def campaign_with_zero_sale_ads() -> tuple[list[AdRow], float]:
    """40 anúncios que convertem 4% (100 cliques, 4 vendas) e quatro sem venda com 30, 90, 300 e 300 cliques."""
    rows = [ad("A", n, clicks=100, orders=4, spend="10.00", revenue="200.00") for n in range(1, 41)]
    rows += [ad("A", 101, clicks=30, orders=0, spend="3.00", revenue="0"),
             ad("A", 102, clicks=90, orders=0, spend="9.00", revenue="0"),
             ad("A", 103, clicks=300, orders=0, spend="30.00", revenue="0"),
             ad("A", 104, clicks=300, orders=0, spend="30.00", revenue="0", status="Desativada")]
    return rows, 160 / 4000


def test_zero_sale_ads_are_judged_by_the_campaign_without_the_ad_itself() -> None:
    rows, _ = campaign_with_zero_sale_ads()
    result = ai.build(items(rows))
    ads = by_key(result)
    waiting, probable, strong, off = (ads[f"A::MLB{n:010d}"] for n in (101, 102, 103, 104))
    assert waiting["verdict"] == "sem_venda_aguardar" and waiting["p_value_low"] > 0.05
    assert probable["verdict"] == "sem_venda_provavel" and 0 < probable["p_value_low"] <= 0.05
    assert strong["verdict"] == "sem_venda_forte" and strong["p_value_low"] < 1e-4
    assert off["verdict"] == "sem_venda_forte" and off["status_group"] == "desativado"
    assert "já está desativado" in off["action"]
    # O anúncio não entra na própria base: a conversão da campanha dele exclui os cliques dele.
    others_clicks = 4000 + 90 + 300 + 300
    assert waiting["campaign_cvr_percent"] == pytest.approx(160 / others_clicks * 100, abs=0.01)
    assert waiting["expected_orders"] == pytest.approx(30 * 160 / others_clicks, abs=0.01)


def test_stop_rule_is_the_number_of_clicks_that_makes_zero_sales_improbable() -> None:
    rows, _ = campaign_with_zero_sale_ads()
    waiting = by_key(ai.build(items(rows)))["A::MLB0000000101"]
    p = 160 / (4000 + 90 + 300 + 300)
    needed = math.ceil(math.log(0.05) / math.log1p(-p))
    assert waiting["clicks_to_conclude"] == needed and waiting["clicks_missing"] == needed - 30
    cpc = Decimal(str(sum(Decimal(r.spend) for r in rows))) / sum(r.clicks for r in rows)
    assert Decimal(waiting["stop_loss_spend"]) == (cpc * needed).quantize(Decimal("0.01"))
    # Quem já passou do limite não tem "cliques faltando".
    assert by_key(ai.build(items(rows)))["A::MLB0000000103"]["clicks_missing"] == 0


def test_waste_summary_separates_evidence_from_what_is_still_inconclusive_and_what_left_the_air() -> None:
    rows, _ = campaign_with_zero_sale_ads()
    waste = ai.build(items(rows))["waste"]
    assert waste["zero_order_rows"] == 4 and waste["zero_order_spend"] == "72.00"
    codes = {item["code"]: item for item in waste["by_verdict"]}
    assert (codes["sem_venda_forte"]["rows"], codes["sem_venda_provavel"]["rows"], codes["sem_venda_aguardar"]["rows"]) == (2, 1, 1)
    # Só o anúncio forte ainda no ar e o provável contam como "com evidência"; o desativado não é economia.
    assert waste["running_with_evidence"] == {"rows": 2, "spend": "39.00", "spend_share_pct": waste["running_with_evidence"]["spend_share_pct"]}
    assert waste["already_out_of_air"] == {"rows": 1, "spend": "30.00"}
    assert waste["still_inconclusive"]["rows"] == 1 and waste["still_inconclusive"]["clicks_missing"] > 0
    assert Decimal(waste["still_inconclusive"]["cost_to_conclude"]) > 0
    assert "inconclusivo" in waste["text"] and "R$" in waste["text"]


def test_when_deciding_one_by_one_costs_more_than_the_whole_spend_the_text_says_to_decide_by_group() -> None:
    """Conversão de 0,2%: cada anúncio precisaria de ~1.500 cliques para concluir; ninguém tem isso."""
    rows = [ad("A", n, clicks=1000, orders=2, spend="100.00", revenue="200.00") for n in range(1, 4)]
    rows += [ad("A", 100 + n, clicks=20, orders=0, spend="2.00", revenue="0") for n in range(30)]
    waste = ai.build(items(rows))["waste"]
    assert Decimal(waste["still_inconclusive"]["cost_to_conclude"]) > Decimal(360)
    assert "decida por grupo" in waste["text"]
    small = ai.build(items(campaign_with_zero_sale_ads()[0]))["waste"]["text"]
    assert "decida por grupo" not in small                      # aqui concluir sai barato: o conselho não se aplica


def test_roas_gap_text_lists_every_effect_so_that_offsetting_ones_are_visible() -> None:
    rows = [ad("Barato", n, clicks=100, orders=1, spend="5.00", revenue="500.00") for n in range(1, 21)]   # converte pouco, ticket enorme
    rows += [ad("Normal", 100 + n, clicks=100, orders=10, spend="10.00", revenue="500.00") for n in range(1, 21)]
    text = {c["campaign"]: c["factors"]["text"] for c in ai.build(items(rows))["campaigns"]}["Barato"]
    assert text.startswith("ROAS ") and "conversão do clique −" in text and "ticket de Ads +" in text and "custo por clique +" in text
    assert "se multiplicam" in text and text.endswith(".")


def test_a_campaign_without_any_sale_among_the_others_has_no_baseline() -> None:
    rows = [ad("A", n, orders=0, revenue="0") for n in range(1, 5)]
    result = ai.build(items(rows))
    assert {a["verdict"] for a in result["ads"]} == {"sem_base"}
    assert result["waste"]["without_baseline"]["rows"] == 4 and result["waste"]["by_verdict"][0]["rows"] == 0


def test_an_ad_that_sells_much_more_or_less_than_its_siblings_is_flagged_after_correction() -> None:
    rows = [ad("A", n, clicks=200, orders=8, spend="20.00", revenue="400.00") for n in range(1, 41)]
    rows += [ad("A", 201, clicks=400, orders=60, spend="40.00", revenue="3000.00"),     # 15% contra 4%
             ad("A", 202, clicks=400, orders=2, spend="40.00", revenue="100.00")]      # 0,5% contra 4%
    ads = by_key(ai.build(items(rows)))
    assert ads["A::MLB0000000201"]["verdict"] == "acima_do_esperado"
    assert ads["A::MLB0000000202"]["verdict"] == "abaixo_do_esperado"
    assert ads["A::MLB0000000001"]["verdict"] == "dentro_do_esperado"


def test_a_below_expected_ad_with_a_return_above_its_campaign_says_the_ticket_makes_up_for_it() -> None:
    """A leitura é por pedidos por clique: com ticket muito maior o anúncio pode render mais que a campanha, e o texto diz."""
    base = [ad("A", n, clicks=100, orders=4, spend="10.00", revenue="100.00") for n in range(1, 41)]
    big_ticket = ad("A", 101, clicks=400, orders=1, spend="40.00", revenue="3000.00")     # converte 0,25% contra 4%, mas ROAS 75x
    poor = ad("A", 102, clicks=400, orders=1, spend="40.00", revenue="40.00")              # converte igual e rende menos que a campanha
    by = by_key(ai.build(items(base + [big_ticket, poor])))
    rich, weak = by["A::MLB0000000101"], by["A::MLB0000000102"]
    assert rich["verdict"] == weak["verdict"] == "abaixo_do_esperado"
    assert "o ticket maior compensa a conversão menor" in rich["evidence"] and "ROAS dele (75,00x)" in rich["evidence"]
    assert "ROAS) dele está acima do da campanha" in rich["action"]
    assert "ticket maior compensa" not in weak["evidence"] and "acima do da campanha" not in weak["action"]


def test_shrunk_roas_pulls_a_tiny_sample_toward_its_campaign() -> None:
    rows = [ad("A", n, spend="10.00", revenue="100.00") for n in range(1, 21)] + [ad("A", 99, spend="1.00", revenue="100.00", clicks=5, orders=1)]
    tiny = by_key(ai.build(items(rows)))["A::MLB0000000099"]
    campaign_roas = Decimal(2100) / Decimal(201)
    expected = (100 + 10 * float(campaign_roas)) / (1 + 10)         # peso do gasto mediano (R$ 10) da campanha
    assert tiny["roas"] == "100.00" and tiny["roas_shrunk"] == pytest.approx(expected, abs=0.01)
    assert tiny["roas_shrunk"] < 25


def test_highlight_needs_volume_sales_and_an_ad_still_in_the_air() -> None:
    base = [ad("A", n, clicks=100, orders=3, spend="10.00", revenue="100.00") for n in range(1, 31)]
    winner = ad("A", 101, clicks=100, orders=4, spend="10.00", revenue="400.00")
    off = ad("A", 102, clicks=100, orders=4, spend="10.00", revenue="400.00", status="Desativada")
    few_sales = ad("A", 103, clicks=100, orders=1, spend="10.00", revenue="400.00")
    few_clicks = ad("A", 104, clicks=20, orders=4, spend="10.00", revenue="400.00")
    result = ai.build(items(base + [winner, off, few_sales, few_clicks]))
    flagged = {a["key"] for a in result["ads"] if a["highlight"]}
    assert flagged == {"A::MLB0000000101"}
    assert result["highlights"]["rows"] == 1 and result["highlights"]["top"][0]["ad_id"] == "MLB0000000101"


# --------------------------------------------------------------------------- campanhas: intervalo e decomposição

def two_campaigns() -> list[AdRow]:
    rows = [ad("Alta", n, clicks=100, orders=4 + n % 3, spend="10.00", revenue=str(150 + 10 * (n % 5))) for n in range(1, 41)]
    rows += [ad("Baixa", 100 + n, clicks=100, orders=1 + n % 2, spend="10.00", revenue=str(25 + 5 * (n % 4))) for n in range(1, 41)]
    return rows


def test_campaign_intervals_tell_apart_what_is_better_from_what_is_just_noise() -> None:
    result = ai.build(items(two_campaigns()))
    table = {c["campaign"]: c for c in result["campaigns"]}
    assert table["Alta"]["roas_vs_account"] == "acima" and table["Baixa"]["roas_vs_account"] == "abaixo"
    for c in table.values():
        low, high = c["roas_ci"]
        assert low <= float(c["roas"]) <= high
        cvr_low, cvr_high = c["cvr_ci_percent"]
        assert cvr_low <= float(c["cvr_percent"]) <= cvr_high
    assert result["totals"]["roas"] is not None


def test_a_campaign_close_to_the_account_is_not_called_better_or_worse() -> None:
    rows = [ad("A", n, spend="10.00", revenue=str(100 + (n % 7))) for n in range(1, 31)]
    rows += [ad("B", 100 + n, spend="10.00", revenue=str(100 + (n % 5))) for n in range(1, 31)]
    assert {c["roas_vs_account"] for c in ai.build(items(rows))["campaigns"]} == {"indistinguivel"}


def test_a_statistically_clear_but_tiny_difference_does_not_count() -> None:
    """Amostra homogênea: o intervalo exclui a conta por 0,5%, mas diferença menor que 5% não muda decisão nenhuma."""
    point, reference = 10.2, 10.25
    assert ai._sig(point, (10.14, 10.24), reference) == "indistinguivel"        # intervalo exclui a referência, diferença de 0,5%
    assert ai._sig(8.0, (7.9, 8.1), reference) == "abaixo" and ai._sig(13.0, (12.8, 13.2), reference) == "acima"
    assert ai._sig(None, None, reference) == "indisponivel"


# --------------------------------------------------------------------------- achados: a história do período

def story_rows() -> list[AdRow]:
    rows = two_campaigns()                                                                        # Alta acima da conta, Baixa abaixo
    rows += [ad("Alta", 201, clicks=400, orders=0, spend="40.00", revenue="0"),                  # sem venda, no ar, com evidência
             ad("Alta", 202, clicks=400, orders=0, spend="40.00", revenue="0", status="Desativada"),   # sem venda, já fora do ar
             ad("Alta", 203, clicks=100, orders=30, spend="10.00", revenue="3000.00")]            # destaque de retorno
    return rows


def test_story_tells_the_findings_in_reading_order_with_numbers_taken_from_the_panel() -> None:
    result = ai.build(items(story_rows()))
    story = {s["id"]: s for s in result["story"]}
    assert [s["id"] for s in result["story"]] == ["desperdicio", "destaques", "campanhas", "concentracao", "fora_do_ar"]
    waste = story["desperdicio"]
    assert waste["text"] == result["waste"]["text"] and waste["tone"] == "negative" and waste["cut"] == "stop" and waste["section"] == "anuncios"
    assert story["destaques"]["tone"] == "positive" and story["destaques"]["cut"] == "highlight"
    assert f"{result['highlights']['rows']} anúncio no ar tem retorno ajustado" in story["destaques"]["text"] and "hipótese" in story["destaques"]["text"]
    campaigns = story["campanhas"]["text"]
    flags = {c["campaign"]: c["roas_vs_account"] for c in result["campaigns"]}
    assert flags["Baixa"] == "abaixo" and story["campanhas"]["tone"] == "warning" and "abaixo da conta: Baixa" in campaigns
    assert ("acima da conta" in campaigns) == ("acima" in flags.values())          # a frase só aparece se a tabela diz o mesmo
    conc = result["concentration"]
    assert f"{conc['ads_for_80_percent_revenue']} anúncios" in story["concentracao"]["text"] and story["concentracao"]["section"] == "concentracao"
    out = {s["status"]: s for s in result["by_status"]}["desativado"]
    assert story["fora_do_ar"]["cut"] == "gone" and "R$ 40,00" in story["fora_do_ar"]["text"] and "não conta como economia" in story["fora_do_ar"]["text"]
    assert out["spend"] == "40.00"


def test_story_names_both_sides_when_one_campaign_is_clearly_above_and_another_clearly_below() -> None:
    story = {s["id"]: s for s in ai.build(items(two_campaigns()))["story"]}["campanhas"]
    assert story["tone"] == "warning" and story["section"] == "campanhas" and story["cut"] is None
    assert "abaixo da conta: Baixa (" in story["text"] and "acima da conta: Alta (" in story["text"]
    assert story["text"].startswith("Com 95% de confiança e diferença de pelo menos 5%")


def test_story_stays_quiet_about_what_the_data_does_not_show() -> None:
    """Sem anúncio sem venda, sem destaque e sem diferença entre campanhas, só sobram os achados que existem de fato."""
    rows = [ad("A", n, spend="10.00", revenue=str(100 + (n % 7))) for n in range(1, 31)]
    rows += [ad("B", 100 + n, spend="10.00", revenue=str(100 + (n % 5))) for n in range(1, 31)]
    story = {s["id"]: s for s in ai.build(items(rows))["story"]}
    assert set(story) == {"campanhas", "concentracao"}
    assert story["campanhas"]["tone"] == "neutral" and "podem ser acaso" in story["campanhas"]["text"]
    assert "campanhas" not in {s["id"] for s in ai.build(items([ad("A", 1)]))["story"]}      # uma campanha só: nada a comparar


def test_totals_are_checked_against_the_campaign_report_and_the_size_of_the_gap_is_said() -> None:
    rows = [ad("A", 1, spend="60.00", revenue="600.00"), ad("A", 2, spend="40.00", revenue="400.00"), ad("B", 3, spend="10.00", revenue="50.00")]
    same = {"A": (Decimal("100.00"), Decimal("1000.00")), "B": (Decimal("10.00"), Decimal("50.00"))}
    ok = ai.build(items(rows), reference=same)["reconciliation"]
    assert ok["status"] == "confere" and (ok["campaigns_compared"], ok["campaigns_matching"]) == (2, 2) and ok["largest_gaps"] == []
    assert ok["spend"] == {"ads": "110.00", "campaigns": "110.00", "gap": "0.00", "gap_pct": "0.00"}

    off = {"A": (Decimal("110.00"), Decimal("1100.00")), "B": (Decimal("10.00"), Decimal("50.00")), "C": (Decimal("5.00"), Decimal("20.00"))}
    result = ai.build(items(rows), reference=off)["reconciliation"]
    assert result["status"] == "diverge" and result["campaigns_only_in_campaign_report"] == ["C"] and result["campaigns_only_in_ads"] == []
    assert result["revenue"]["gap"] == "-120.00" and result["revenue"]["gap_pct"] == "-10.26"           # 1.050 contra 1.170: −120 ÷ 1.170
    assert result["largest_gaps"] == [{"campaign": "A", "spend_gap": "-10.00", "revenue_gap": "-100.00", "revenue_gap_pct": "-9.09"}]
    assert "a menos" in result["message"] and "1 campanha do relatório de campanha não aparece aqui" in result["message"]
    assert "Os arquivos não dizem o motivo" in result["message"]                                           # sem inventar causa

    extra = ai.build(items(rows), reference={"A": (Decimal("100.00"), Decimal("1000.00"))})["reconciliation"]
    assert extra["campaigns_only_in_ads"] == ["B"] and "1 campanha daqui não está no relatório de campanha" in extra["message"]
    assert "são iguais aos do relatório" not in extra["message"]                                          # B tem gasto: os totais diferem

    cents = ai.build(items(rows), reference={"A": (Decimal("100.04"), Decimal("1000.00")), "B": (Decimal("10.00"), Decimal("50.00"))})["reconciliation"]
    assert cents["status"] == "confere"                                                                    # R$ 0,04: arredondamento, não divergência


def test_without_a_campaign_report_for_the_same_period_the_check_says_it_cannot_be_done() -> None:
    rows = [ad("A", 1)]
    assert ai.build(items(rows))["reconciliation"]["status"] == "sem_base"
    shown = ai.build(items(rows), reference={})["reconciliation"]
    assert shown["status"] == "sem_base" and "2026-09-11 a 2026-12-10" in shown["message"] and "spend" not in shown


def test_texts_agree_with_the_numbers_instead_of_using_parenthesised_plurals() -> None:
    one = ai._waste_text(Decimal(10), Decimal(100), Decimal(4), 1, Decimal(5), 1)
    many = ai._waste_text(Decimal(10), Decimal(100), Decimal(4), 12, Decimal(5), 925)
    assert "Só 1 anúncio ainda ativo, com R$ 4,00 de gasto, tem evidência" in one and "decidir em 1 anúncio (" in one
    assert "Só 12 anúncios ainda ativos, com R$ 4,00 de gasto, têm evidência" in many and "decidir em 925 anúncios (" in many
    assert "(s)" not in one + many
    assert ai._thousands(2156) == "2.156" and ai._thousands(7) == "7" and ai._count(1, "anúncio", "anúncios") == "1 anúncio"
    rows = [ad("A", n, spend="10.00", revenue=str(1000 if n == 1 else 1)) for n in range(1, 41)]
    concentration = {s["id"]: s for s in ai.build(items(rows))["story"]}["concentracao"]["text"]
    assert concentration.startswith("1 anúncio (2,5% dos 40) traz 80% da receita")                   # singular e verbo concordam


def test_every_ad_falls_in_exactly_one_reading_and_the_spend_adds_up() -> None:
    result = ai.build(items(story_rows() + campaign_with_zero_sale_ads()[0]))
    verdicts = result["verdicts"]
    assert [v["code"] for v in verdicts] == list(ai.VERDICTS)                       # na ordem em que a tela os mostra
    assert sum(v["rows"] for v in verdicts) == result["totals"]["rows"]
    assert sum(Decimal(v["spend"]) for v in verdicts) == Decimal(result["totals"]["spend"])
    assert all(v["rows_still_running"] <= v["rows"] and v["meaning"] for v in verdicts)


def test_roas_gap_splits_exactly_into_conversion_ticket_and_cost_per_click() -> None:
    result = ai.build(items(two_campaigns()))
    account_roas = Decimal(result["totals"]["spend"]) and Decimal(result["totals"]["revenue"]) / Decimal(result["totals"]["spend"])
    for c in result["campaigns"]:
        f = c["factors"]
        assert math.isclose(sum(f["log_effects"].values()), f["total_log"], abs_tol=1e-5)
        campaign_roas = Decimal(c["revenue"]) / Decimal(c["spend"])
        assert float(campaign_roas / account_roas) == pytest.approx(math.exp(f["total_log"]), rel=1e-4)   # a identidade fecha
        assert f["main_driver"] in {"cvr", "ticket", "cpc"} and f["main_driver_label"] in f["text"]
        assert f["main_driver"] == max(f["log_effects"], key=lambda k: abs(f["log_effects"][k]))


def test_the_decomposition_is_unavailable_when_orders_are_unknown() -> None:
    rows = [ad("A", n, orders=None) for n in range(1, 4)]
    assert ai.build(items(rows))["campaigns"][0]["factors"] is None


# --------------------------------------------------------------------------- agrupamento

def test_kmeans_recovers_well_separated_groups_and_is_deterministic() -> None:
    rng = np.random.default_rng(1)
    centers = np.array([[0.0, 0.0], [10.0, 10.0], [-10.0, 10.0]])
    x = np.vstack([c + rng.normal(0, 0.5, size=(60, 2)) for c in centers])
    truth = np.repeat([0, 1, 2], 60)
    labels, _, _ = ai.kmeans(x, 3, np.random.default_rng(7))
    again, _, _ = ai.kmeans(x, 3, np.random.default_rng(7))
    assert np.array_equal(labels, again)
    for group in range(3):                                    # cada grupo verdadeiro cai inteiro num rótulo só
        assert len(set(labels[truth == group])) == 1
    assert len(set(labels)) == 3 and ai.silhouette(x, labels) > 0.8
    assert ai.silhouette(x, np.zeros(len(x), dtype=int)) == -1.0     # um grupo só não tem silhueta


def behavior_groups() -> list[AdRow]:
    rows = []
    for n in range(40):
        rows.append(ad("A", 1000 + n, clicks=100 + n % 4, orders=10, spend=str(50 + n % 3), revenue=str(1000 + 10 * (n % 4))))   # gastam e rendem
        rows.append(ad("A", 2000 + n, clicks=100 + n % 4, orders=1, spend=str(50 + n % 3), revenue=str(100 + 5 * (n % 4))))      # gastam e não rendem
        rows.append(ad("B", 3000 + n, clicks=10 + n % 3, orders=1, spend=str(2 + n % 2), revenue=str(40 + 2 * (n % 3))))         # gastam pouco e rendem
    return rows


def test_profiles_group_ads_that_behave_alike_and_say_so_in_plain_words() -> None:
    result = ai.build(items(behavior_groups()))
    profiles = result["profiles"]
    assert profiles["status"] == "ok" and profiles["silhouette"] > 0.8 and profiles["structure"] == "clara"
    # K=4 tem silhueta um pouco maior (divide "pequenos" por R$ 2 × R$ 3), mas o ganho é marginal: vale o K mais simples.
    scores = {s["k"]: s["silhouette"] for s in profiles["selection"]}
    assert scores[4] > scores[3] and scores[4] - scores[3] < ai.SILHOUETTE_TOLERANCE and profiles["k"] == 3
    clusters = {name: {a["cluster"] for a in result["ads"] if int(a["ad_id"][3:]) // 1000 == group}
                for name, group in (("rendem", 1), ("vazam", 2), ("pequenos", 3))}
    assert all(len(v) == 1 for v in clusters.values()) and len({next(iter(v)) for v in clusters.values()}) == 3
    labels = {g["cluster"]: g["label"] for g in profiles["groups"]}
    assert labels[next(iter(clusters["rendem"]))].endswith(": Grandes, com retorno acima da conta")
    assert labels[next(iter(clusters["vazam"]))].endswith(": Grandes, com retorno abaixo da conta")
    assert labels[next(iter(clusters["pequenos"]))].endswith(": Pequenos, com retorno acima da conta")
    # o número do perfil (1 = o que mais gasta) mantém os nomes únicos, inclusive quando dois grupos têm a mesma descrição
    assert [g["label"].split(":")[0] for g in profiles["groups"]] == [f"Perfil {n}" for n in range(1, len(profiles["groups"]) + 1)]
    assert len({g["label"] for g in profiles["groups"]}) == len(profiles["groups"])
    spends = [Decimal(g["spend"]) for g in profiles["groups"]]
    assert spends == sorted(spends, reverse=True)
    assert sum(g["rows"] for g in profiles["groups"]) == profiles["rows"] == 120
    assert abs(sum(float(g["spend_share_pct"]) for g in profiles["groups"]) - 100) < 0.5


def test_too_few_ads_do_not_get_profiles() -> None:
    result = ai.build(items([ad("A", n) for n in range(1, 11)]))
    assert result["profiles"]["status"] == "poucos_dados" and "60" in result["profiles"]["reason"]


# --------------------------------------------------------------------------- texto

def test_terms_need_support_fold_accents_drop_filler_words_and_stay_associations() -> None:
    rows = []
    for n in range(20):
        rows.append(ad("A", 100 + n, spend="10.00", revenue="400.00", title=f"Fita Dupla Face Premium para Carro {n}"))
        rows.append(ad("A", 200 + n, spend="10.00", revenue="20.00", title=f"Fita Básico para Parede {n}"))
        rows.append(ad("A", 300 + n, spend="10.00", revenue="100.00", title=f"Organizador Cozinha {n}"))
    rows += [ad("A", 400 + n, spend="10.00", revenue="400.00", title=f"Raridade Exclusiva {n}") for n in range(5)]   # termo com pouco apoio
    terms = {t["term"]: t for t in ai.build(items(rows))["terms"]["items"]}
    assert terms["premium"]["signal"] == "acima" and terms["basico"]["signal"] == "abaixo"     # "Básico" e "basico" são o mesmo termo
    assert terms["dupla face"]["ads"] == 20 and "para" not in terms and "carro 3" not in terms
    assert "raridade" not in terms                                                              # só 5 anúncios: sem apoio
    assert all(t["ads"] >= ai.TERM_MIN_ADS for t in terms.values())
    # "Kit", "12", "Peças", "de" e "para" saem; o acento some; o que mede ou descreve o produto fica.
    assert ai.tokens("Kit 12 Peças de Aço Inox para Cozinha 50ml") == ["aco", "inox", "cozinha", "50ml"]


def test_terms_say_when_there_is_not_enough_repeated_text() -> None:
    rows = [ad("A", n, title=f"Produto único {n}x{n}") for n in range(1, 9)]
    terms = ai.build(items(rows))["terms"]
    assert terms["status"] == "indisponivel" and terms["items"] == []


# --------------------------------------------------------------------------- cobertura, período e contrato

def test_coverage_names_what_is_unavailable_and_why() -> None:
    cover = {c["type"]: c for c in ai.build(items(two_campaigns()), history_weeks=2)["coverage"]}
    assert cover["descritiva"]["status"] == "disponivel" and cover["inferencial"]["status"] == "disponivel"
    assert cover["preditiva"]["status"] == "indisponivel" and "2 semana" in cover["preditiva"]["note"] and "8" in cover["preditiva"]["note"]
    assert cover["coorte"]["status"] == "indisponivel" and "3 períodos" in cover["coorte"]["note"]
    assert cover["sentimento"]["status"] == "indisponivel"
    no_status = {c["type"]: c for c in ai.build(items([ad("A", n, status=None) for n in range(1, 5)]))["coverage"]}
    assert no_status["prescritiva"]["status"] == "parcial" and "reimporte" in no_status["prescritiva"]["note"]


def test_the_default_sums_all_periods_and_another_can_be_chosen() -> None:
    old = [ad("A", n, spend="10.00", revenue="50.00") for n in range(1, 4)]
    new = [ad("A", n, spend="20.00", revenue="200.00") for n in range(1, 4)]
    both = items(old, "2026-08-01", "2026-08-31") + items(new, "2026-09-01", "2026-09-30")
    summed = ai.build(both)
    assert summed["period"] == {"from": "2026-08-01", "to": "2026-09-30", "days": 61, "scope": "todos"}
    assert summed["totals"]["spend"] == "90.00"
    assert [p["to"] for p in summed["periods"]] == ["2026-08-31", "2026-09-30"]
    older = ai.build(both, period=("2026-08-01", "2026-08-31"))
    assert older["totals"]["spend"] == "30.00" and older["period"]["days"] == 31 and older["period"]["scope"] == "periodo"
    assert ai.build(both, period=("2020-01-01", "2020-01-31"))["status"] == "sem_dados"


def test_nothing_imported_is_an_empty_state_not_an_error() -> None:
    result = ai.build([])
    assert result["status"] == "sem_dados" and result["ads"] == [] and result["coverage"][0]["type"] == "descritiva"


def test_the_whole_answer_is_deterministic_and_plain_json() -> None:
    rows = behavior_groups() + two_campaigns()
    first, second = ai.build(items(rows)), ai.build(items(rows))
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)      # sem numpy, sem Decimal, sem NaN
    assert "NaN" not in json.dumps(first)
    assert ai.build(items(rows), seed=1)["profiles"]["k"] >= 2


def test_rows_from_facts_reads_the_stored_payload_and_skips_rows_without_keys() -> None:
    facts = [
        {"campaign_name": "A", "ad_id": "MLB1", "listing_title": " Fita ", "ad_status": "Ativo", "impressions": 500, "clicks": 10,
         "spend": "5.50", "total_attributed_revenue": "55.00", "attributed_orders": 2, "period_start": "2026-09-11", "period_end": "2026-12-10"},
        {"campaign_name": "A", "ad_id": "", "spend": "1"},
        {"campaign_name": "", "ad_id": "MLB2", "spend": "1"},
        {"campaign_name": "B", "ad_id": "MLB3", "spend": "n/d", "attributed_orders": None, "date": "2026-12-10"},
    ]
    parsed = ai.rows_from_facts(facts)
    assert [(r.campaign, r.ad_id, r.title, r.status, r.clicks, r.spend, r.revenue, r.orders) for r, _, _ in parsed] == [
        ("A", "MLB1", "Fita", "Ativo", 10, Decimal("5.50"), Decimal("55.00"), 2),
        ("B", "MLB3", None, None, 0, Decimal(0), Decimal(0), None)]
    assert parsed[0][1:] == ("2026-09-11", "2026-12-10") and parsed[1][2] == "2026-12-10"
