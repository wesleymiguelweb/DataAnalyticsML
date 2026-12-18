"""Relatório Desempenho dos anúncios (visitas e vendas por anúncio): leitura, linhas repetidas, publicação por período,
funil por segmento e paginação no servidor. Planilhas sintéticas no formato exportado pelo ML (tudo como texto)."""

from __future__ import annotations

import io
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from backend.app.analytics import listing_performance
from backend.app.api.pagination import PageParams
from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_listing_performance_report as report
from backend.app.imports import ml_reports_service as service
from backend.app.imports import ml_traffic_report
from backend.app.imports.report_hints import InputNeeded
from backend.app.main import app

HEADER = ["ID do anúncio", "Anúncio", "Status atual", "Variação", "SKU", "Qualidade do anúncio", "Experiência de compra",
          "Visitas únicas", "Quantidade de vendas", "Compradores únicos", "Unidades vendidas", "Vendas brutas (BRL)",
          "% de participação", "Conversão de visitas em vendas", "Conversão de visitas em compradores", "Total de opiniões",
          "Opiniões ruins", "Opiniões boas"]


def row(listing: str, title: str, visits: str, sales: str, gross: str = "R$ 0", *, status: str = "Ativa", variation: str = "",
        sku: str = "", quality: str = "Básica", experience: str = "Boa", units: str | None = None) -> list[str]:
    return [listing, title, status, variation, sku, quality, experience, visits, sales, sales, units if units is not None else sales,
            gross, "0%", "", "", "0", "0", "0"]


def xlsx(rows: list[list[str]], *, start: str = "31 de outubro de 2026", end: str = "30 de novembro de 2026") -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Relatório"
    ws.append(["Métricas de desempenho dos seus anúncios"])
    ws.append([])
    ws.append([f"Este relatório mostra as métricas de desempenho dos seus anúncios de {start} até {end}."])
    ws.append([])
    ws.append(["Informações do anúncio", None, None, None, None, None, None, "Visitas", "Vendas"])
    ws.append(HEADER)
    for line in rows:
        ws.append(line)
    ws.append([""] * len(HEADER))  # a exportação termina com uma linha vazia
    wb.create_sheet("Definições").append(["Definições de métricas"])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


SAMPLE = [
    row("1001", "Tapete Sala Ação", "400", "20", "R$ 2.000", sku="TAP-1"),            # converte 5,00% (acima da média)
    row("1002", "Caneca Branca", "200", "2", "R$ 40", sku="CAN-1", experience="Ruim"),  # converte 1,00%
    row("1003", "Vaso Cerâmica", "150", "0", "R$ 0"),                                   # tráfego sem venda
    row("1004", "Prato Fundo", "12", "0", "R$ 0"),                                      # pouco tráfego
    row("1005", "Copo Longo", "0", "0", "R$ 0", status="Inativa"),                       # sem visita
    row("1006", "Garfo Inox", "", "", ""),                                              # sem dados (células vazias)
    row("1007", "Faca Serra", "100", "1", "R$ 10", variation="Preto"),                   # 1,00%
]


def test_parse_reads_text_numbers_period_and_blank_cells() -> None:
    content = xlsx([row("2001", "Panela Grande", "1.234", "1.002", "R$ 12.345", units="1.100"),
                    row("2002", "Tampa", "", "0", "")])
    assert report.detect(content, "qualquer.xlsx") and not report.detect(content, "qualquer.csv")
    parsed = report.parse(content, "qualquer.xlsx")
    assert (parsed.period_start, parsed.period_end) == (date(2026, 10, 31), date(2026, 11, 30))
    big, blank = parsed.rows
    assert (big["visits_unique"], big["sales_count"], big["units"], big["gross"]) == ("1234", "1002", "1100", "12345")
    assert big["conversion_sales_pct"] is None  # célula vazia no arquivo: indisponível, nunca zero
    assert blank["visits_unique"] is None and blank["gross"] is None  # vazio não vira 0
    assert blank["sales_count"] == "0"  # zero escrito no arquivo é zero de verdade
    assert big["days_in_period"] == 31 and big["listing_key"] == "2001" and big["active"] is True
    assert "natural_key" in big and big["natural_key"].startswith("desempenho_anuncio|2026-10-31|2026-11-30|2001|")


def test_title_column_named_anuncio_is_not_reported_missing() -> None:
    # O título tem dois nomes possíveis ("Anúncio" e "Publicação", dez/2026). Com "Anúncio" no arquivo, a prévia dizia
    # que o título faltava porque o outro nome não estava lá.
    parsed = report.parse(xlsx(SAMPLE), "d.xlsx")
    assert parsed.rows[0]["title"] == "Tapete Sala Ação"
    assert "title" not in parsed.columns_missing


def test_percentages_are_percentage_points_and_can_exceed_100() -> None:
    line = row("3001", "Item", "10", "1", "R$ 34")
    line[12], line[13], line[14] = "9,9%", "333%", "10%"
    parsed = report.parse(xlsx([line]), "p.xlsx")
    one = parsed.rows[0]
    assert (one["share_pct"], one["conversion_sales_pct"], one["conversion_buyers_pct"]) == ("9.9", "333", "10")


def test_repeated_row_uses_max_and_never_sums_visits() -> None:
    content = xlsx([
        row("4001", "Microscópio", "152", "0", "R$ 0", variation="Prateado | 120-240X"),
        row("4001", "Microscópio", "152", "9", "R$ 1.646", variation="Prateado | 120-240X"),
        row("4002", "Nave", "0", "0", variation="Azul"),
        row("4002", "Nave", "0", "0", variation="Verde"),  # mesma publicação, outra variação: duas linhas legítimas
    ])
    parsed = report.parse(content, "r.xlsx")
    assert len(parsed.rows) == 3
    merged = next(r for r in parsed.rows if r["listing_id"] == "4001")
    assert (merged["visits_unique"], merged["sales_count"], merged["gross"]) == ("152", "9", "1646")
    assert merged["duplicate_rows"] == 1
    assert parsed.duplicates == [{"listing_id": "4001", "variation": "Prateado | 120-240X", "rows": 2}]
    assert any("mais de uma linha" in w for w in parsed.warnings)
    assert report.summary(parsed)["visits_unique"] == "152"  # nem 304


def test_blank_and_broken_rows() -> None:
    broken = row("5001", "Item ruim", "abc", "1")
    no_id = row("", "Sem id", "5", "0")
    negative = row("5003", "Negativo", "-4", "0")
    parsed = report.parse(xlsx([row("5000", "Bom", "5", "1", "R$ 3"), broken, no_id, negative]), "q.xlsx")
    assert [r["listing_id"] for r in parsed.rows] == ["5000"]  # a linha final em branco nem entra na quarentena
    assert {q["reason_code"] for q in parsed.quarantine} == {"metrica_ilegivel", "sem_id_anuncio"}
    assert len(parsed.quarantine) == 3
    with pytest.raises(report.MlListingPerformanceError, match="Nenhuma linha"):
        report.parse(xlsx([broken]), "q.xlsx")


def test_missing_period_or_columns_are_refused() -> None:
    wb = Workbook()
    ws = wb.active
    ws.append(["Métricas de desempenho dos seus anúncios"])
    ws.append([])
    ws.append(["Este relatório foi editado e perdeu o período."])
    ws.append(HEADER)
    out = io.BytesIO()
    wb.save(out)
    # Sem período no topo nem no nome do arquivo: pede ao vendedor em vez de recusar ou adivinhar.
    with pytest.raises(InputNeeded, match="Informe o início e o fim") as asked:
        report.parse(out.getvalue(), "e.xlsx")
    assert asked.value.need == "period"
    assert not report.detect(b"nao e xlsx", "x.xlsx")


def test_not_confused_with_the_account_traffic_report() -> None:
    wb = Workbook()
    ws = wb.active
    ws.append(["Métricas do desempenho dos seus produtos"])
    ws.append([])
    ws.append(["de 1 de novembro de 2026 até 5 de novembro de 2026"])
    ws.append(["Data", "Visitas únicas", "Quantidade de vendas"])
    ws.append(["01/11/26", 10, 1])
    out = io.BytesIO()
    wb.save(out)
    traffic = out.getvalue()
    assert ml_traffic_report.detect(traffic, "t.xlsx") and not report.detect(traffic, "t.xlsx")
    listing = xlsx(SAMPLE)
    assert report.detect(listing, "l.xlsx") and not ml_traffic_report.detect(listing, "l.xlsx")
    assert service.detect(listing, "l.xlsx") == "ml_listing_performance"


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> LocalStore:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    s = LocalStore(tmp_path / "anuncios.db")
    s.initialize()
    monkeypatch.setattr(app.state, "local_store", s, raising=False)
    return s


def commit(store: LocalStore, content: bytes, name: str = "a.xlsx") -> dict:
    return service.commit(store, content, name, workspace_id="ws_principal", profile_id="loja_oficial", principal_id="teste")


def view(store: LocalStore, **kwargs) -> dict:
    page = PageParams(page=kwargs.pop("page", 1), page_size=kwargs.pop("page_size", 50))
    return listing_performance.listing_performance(store, "ws_principal", "loja_oficial", params=page, **kwargs)


def test_empty_store_says_why(store: LocalStore) -> None:
    # sem relatório publicado: indisponível com motivo, nunca uma tela de zeros
    answer = view(store)
    assert answer["available"] is False and "Importar" in answer["reason"] and answer["periods"] == []


def test_commit_is_idempotent_and_newest_export_replaces_same_period(store: LocalStore) -> None:
    content = xlsx(SAMPLE)  # os mesmos bytes: o zip carimba a hora, então duas chamadas a xlsx() podem ter hashes diferentes
    first = commit(store, content)
    assert first["kind"] == "ml_listing_performance" and first["rows_valid"] == 7 and first["idempotent"] is False
    assert commit(store, content)["idempotent"] is True

    changed = [row("1001", "Tapete Sala Ação", "500", "25", "R$ 2.500", sku="TAP-1")]
    commit(store, xlsx(changed))  # mesma janela, arquivo novo: vale a versão mais recente de cada anúncio
    rows = store.list_listing_performance("ws_principal", "loja_oficial", "2026-10-31", "2026-11-30")
    by_id = {r["listing_id"]: r for r in rows}
    assert len(rows) == 7 and by_id["1001"]["visits_unique"] == "500" and by_id["1002"]["visits_unique"] == "200"


def test_periods_sit_side_by_side_and_are_never_summed(store: LocalStore) -> None:
    commit(store, xlsx([row("1", "A", "100", "10", "R$ 100")], start="1 de outubro de 2026", end="30 de outubro de 2026"))
    commit(store, xlsx([row("1", "A", "300", "9", "R$ 90")]))
    periods = store.list_listing_performance_periods("ws_principal", "loja_oficial")
    assert [p["period_end"] for p in periods] == ["2026-11-30", "2026-10-30"]
    latest = view(store)
    assert latest["period"] == {"from": "2026-10-31", "to": "2026-11-30"} and latest["kpis"]["visits_unique"] == "300"
    older = view(store, period="2026-10-01_2026-10-30")
    assert older["kpis"]["visits_unique"] == "100" and older["kpis"]["sales_count"] == "10"
    assert view(store, period="2020-01-01_2020-01-31")["available"] is False


def test_kpis_use_ratio_of_sums_and_flag_idle_visits(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    kpis = view(store)["kpis"]
    assert kpis["visits_unique"] == "862" and kpis["sales_count"] == "23" and kpis["gross"] == "2050"
    # 23 vendas ÷ 862 visitas (só linhas com visita E venda conhecidas); nunca média das conversões por anúncio
    assert Decimal(kpis["conversion_pct"]) == (Decimal(23) * 100 / Decimal(862)).quantize(Decimal("0.01"))
    # visitas que foram para anúncios sem venda: 150 + 12 + 0 de 862
    assert kpis["visits_without_sales_pct"] == str((Decimal(162) * 100 / Decimal(862)).quantize(Decimal("0.01")))
    assert kpis["listings"] == 7 and kpis["listings_with_sales"] == 3 and kpis["listings_active"] == 6


def test_segments_filters_and_never_turn_missing_into_zero(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    answer = view(store)
    assert answer["segments"] == {"vendem": 3, "trafego_sem_venda": 1, "pouco_trafego": 1, "sem_visita": 1, "sem_dados": 1,
                                  "converte_acima_media": 1, "experiencia_ruim": 1}
    by_id = {i["listing_id"]: i for i in answer["items"]}
    assert by_id["1006"]["segment"] == "sem_dados" and by_id["1006"]["conversion_pct"] is None
    assert by_id["1006"]["visits_unique"] is None and by_id["1006"]["gross"] is None
    assert by_id["1004"]["segment"] == "pouco_trafego" and by_id["1004"]["conversion_reliable"] is False
    assert by_id["1001"]["above_average"] is True and by_id["1007"]["above_average"] is False  # 1 venda não prova nada
    assert [i["listing_id"] for i in view(store, segment="trafego_sem_venda")["items"]] == ["1003"]
    assert [i["listing_id"] for i in view(store, segment="converte_acima_media")["items"]] == ["1001"]
    assert [i["listing_id"] for i in view(store, segment="experiencia_ruim")["items"]] == ["1002"]
    assert [i["listing_id"] for i in view(store, status="inativa")["items"]] == ["1005"]
    assert view(store, min_visits=10)["segments"]["trafego_sem_venda"] == 2  # o limite de visitas é configurável


def test_search_ignores_accents_and_case(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    assert [i["listing_id"] for i in view(store, q="acao")["items"]] == ["1001"]
    assert [i["listing_id"] for i in view(store, q="CERAMICA")["items"]] == ["1003"]
    assert [i["listing_id"] for i in view(store, q="tap-1")["items"]] == ["1001"]
    assert view(store, q="inexistente")["filtered_total"] == 0


def test_sort_pagination_and_stable_tie_breaker(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    ids = [i["listing_id"] for i in view(store)["items"]]
    assert ids[:3] == ["1001", "1002", "1007"] and ids[-1] == "1006"  # ausente fica por último
    asc = [i["listing_id"] for i in view(store, sort="gross", direction="asc")["items"]]
    assert asc[-1] == "1006"  # ausente fica por último também em ordem crescente
    pages = [view(store, page=p, page_size=3) for p in (1, 2, 3)]
    assert [len(p["items"]) for p in pages] == [3, 3, 1] and [p["has_more"] for p in pages] == [True, True, False]
    seen = [i["listing_id"] for p in pages for i in p["items"]]
    assert sorted(seen) == sorted(ids) and len(set(seen)) == 7  # páginas completas e sem repetição
    assert pages[0]["total"] == 7 and pages[0]["tie_breaker"] == "source_row" and pages[0]["sort"] == "gross:desc"
    ties = [i["listing_id"] for i in view(store, sort="visits", direction="desc", segment="vendem")["items"]]
    assert ties == ["1001", "1002", "1007"]


def test_concentration_and_data_quality(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    answer = view(store)
    concentration = answer["concentration"]
    assert concentration["listings_with_gross"] == 3 and concentration["listings_for_80_pct"] == 1
    assert Decimal(concentration["top_10_share_pct"]) == Decimal("100.00")
    assert answer["quality"]["experience"]["Ruim"] == 1 and answer["quality"]["quality"]["Básica"] == 7
    assert answer["data_as_of"] == "2026-11-30" and answer["currency_code"] == "BRL"
    assert any("arredondadas" in note for note in answer["notes"])


def test_route_validates_input_and_returns_envelope(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    client = TestClient(app)
    ok = client.get("/api/v1/listings/performance?page_size=3&sort=visits&segment=vendem").json()
    assert ok["available"] and ok["page_size"] == 3 and ok["filtered_total"] == 3 and len(ok["items"]) == 3
    assert client.get("/api/v1/listings/performance?sort=drop_table").status_code == 422
    assert client.get("/api/v1/listings/performance?segment=qualquer").status_code == 422
    assert client.get("/api/v1/listings/performance?page_size=9999").status_code == 422
    assert client.get("/api/v1/listings/performance?period=2026-11").status_code == 422
    assert client.get("/api/v1/listings/performance?q=" + "a" * 81).status_code == 422


DEC_HEADER = ["ID do anúncio", "Publicação", "Status atual", "Variação", "SKU", "Visitas únicas", "Quantidade de vendas",
              "Compradores únicos", "Unidades vendidas", "Vendas brutas (ARS)", "% de participação",
              "Conversão de visitas em vendas", "Conversão de visitas em compradores"]
DEC_NAME = "Relatorio_desempenho_publicacoes_2026_11_27-2026_12_04.xlsx"


def dec_xlsx(rows: list[list[str]], *, title: str | None = "=PRODUCT_PERFORMANCE_REPORT_TITLE") -> bytes:
    """Formato de dez/2026: título e período como fórmula sem valor, coluna "Publicação" e centavos."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Relatório"
    ws.append([title])
    ws.append([])
    ws.append(["=PRODUCT_PERFORMANCE_REPORT_SUBTITLE" if title and title.startswith("=") else title])
    ws.append([])
    ws.append(["Informações do anúncio", None, None, None, None, "Visitas", "Vendas"])
    ws.append(DEC_HEADER)
    for line in rows:
        ws.append(line)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def dec_row(listing: str, visits: str, sales: str, gross: str) -> list[str]:
    return [listing, "Kit Velas", "Ativa", "", "SKU-" + listing, visits, sales, sales, sales, gross, "1%", "", ""]


def test_dec_2026_export_without_title_reads_period_from_the_file_name() -> None:
    content = dec_xlsx([dec_row("5516328597", "2", "1", "44"), dec_row("6198228076", "13", "2", "86.47")])
    assert report.detect(content, DEC_NAME) and service.detect(content, DEC_NAME) == "ml_listing_performance"
    parsed = report.parse(content, DEC_NAME)
    assert (parsed.period_start, parsed.period_end) == (date(2026, 11, 27), date(2026, 12, 4))
    assert parsed.period_source == "file_name" and parsed.rows[0]["title"] == "Kit Velas"
    assert any("lido do nome do arquivo: 27/11/2026 a 04/12/2026" in w for w in parsed.warnings)
    assert not any("reais inteiros" in w for w in parsed.warnings)  # há centavos: não há arredondamento a avisar
    assert parsed.sold_only and all(r["sold_only_export"] for r in parsed.rows)
    assert any("não trouxe os anúncios sem venda" in w for w in parsed.warnings)
    summary = report.summary(parsed)
    assert summary["period_source"] == "file_name" and summary["sold_only"] is True


def test_dec_2026_export_needs_the_dates_somewhere() -> None:
    content = dec_xlsx([dec_row("1", "2", "1", "44")])
    with pytest.raises(InputNeeded, match="nome do arquivo não tem as datas"):
        report.parse(content, "desempenho.xlsx")
    # cached #NAME? (arquivo aberto e salvo no Excel) é o mesmo caso
    cached = dec_xlsx([dec_row("1", "2", "1", "44"), dec_row("2", "9", "0", "0")], title="#NAME?")
    parsed = report.parse(cached, DEC_NAME)
    assert parsed.period_source == "file_name" and parsed.sold_only is False  # há anúncio sem venda: arquivo completo


def test_title_in_the_file_wins_over_the_file_name() -> None:
    parsed = report.parse(xlsx(SAMPLE), DEC_NAME)
    assert (parsed.period_start, parsed.period_end) == (date(2026, 10, 31), date(2026, 11, 30))
    assert parsed.period_source == "file"


def test_sold_only_export_is_flagged_on_the_funnel(store: LocalStore) -> None:
    commit(store, dec_xlsx([dec_row("10", "20", "2", "50"), dec_row("11", "40", "1", "30.5")]), DEC_NAME)
    answer = view(store)
    assert answer["sold_only"] is True and answer["notes"][0].startswith("Esta exportação só traz anúncios que venderam")
    commit(store, xlsx(SAMPLE))
    assert view(store, period="2026-10-31_2026-11-30")["sold_only"] is False  # outro período, com anúncios sem venda
