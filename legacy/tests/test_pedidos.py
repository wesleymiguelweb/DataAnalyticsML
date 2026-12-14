"""Base de pedidos do ERP (administração de pedidos de todos os canais, com estoque): leitura e privacidade."""
import pytest

from app.parsers import detect

CAB = ["Seller", "Pedido", "Data", "Cliente", "Canal", "Produto", "EAN", "Descricao", "Marca", "Qtde", "Preço", "Total",
       "Estoque Local", "Estoque Full", "Estoque Total"]
EAN_A, EAN_B = "7898606481360", "7591543135210"


def _rows():
    a = ["Aiká Body &amp; Soul", 934042, "12/03/2026", "COMPRADOR UM", "MERCADO LIVRE", "50_AROMA", int(EAN_A), "Aromatizador", "AIKA", 1, "43,99", "43,99", 0, 0, 0]
    b = ["Rofer", 934045, "13/03/2026", "COMPRADOR DOIS", "SHOPEE", "25_X", float(EAN_B), "Faca", "ROFER", 3, "33,33", "99,99", 4, 2, 6]
    return [CAB, a, b, list(b)]  # a última é cópia idêntica: fica, e é contada


def test_reconhece_pela_coluna_pedido_ean_canal_e_estoque():
    ds = detect([("Worksheet", _rows())], "AdmPedidos-03-12-2026-15-49.xlsx")
    assert ds.type == "pedidos" and len(ds.df) == 3


def test_nome_do_comprador_nao_e_lido_nem_guardado():
    ds = detect([("Worksheet", _rows())], "AdmPedidos-03-12-2026-15-49.xlsx")
    assert not any("client" in c for c in ds.df.columns)
    assert not ds.df.astype(str).apply(lambda s: s.str.contains("COMPRADOR")).any().any()


def test_converte_data_preco_ean_e_nome_do_seller():
    df = detect([("Worksheet", _rows())], "AdmPedidos-03-12-2026-15-49.xlsx").df
    a, b = df.iloc[0], df.iloc[1]
    assert a.data == "2026-03-12" and a.preco == pytest.approx(43.99) and a.ean == EAN_A and a.seller == "Aiká Body & Soul"
    assert b.ean == EAN_B and b.total == pytest.approx(99.99) and b.qtde == 3 and (b.est_local, b.est_full, b.est_total) == (4, 2, 6)
    assert b.canal == "SHOPEE" and b.codigo == "25_X"


def test_meta_traz_foto_do_estoque_periodo_e_totais_brutos():
    m = detect([("Worksheet", _rows())], "AdmPedidos-03-12-2026-15-49.xlsx").meta
    assert m["estoque_em"] == "2026-12-03" and (m["de"], m["ate"]) == ("2026-03-12", "2026-03-13")
    assert m["raw_totals"] == dict(qtde=7.0, total=pytest.approx(43.99 + 99.99 * 2), linhas=3)
    assert m["linhas_identicas"] == 1


def test_sem_estoque_total_soma_local_e_full():
    cab = [c for c in CAB if c != "Estoque Total"]
    r = ["Rofer", 1, "01/11/2026", "X", "AMAZON", "25_X", EAN_B, "Faca", "ROFER", 1, "10", "10", 3, 5]
    ds = detect([("W", [cab, r])], "pedidos.xlsx")
    assert ds.df.iloc[0].est_total == 8
