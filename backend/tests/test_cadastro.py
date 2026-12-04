"""Cadastro manual de produtos e leitura do código do produto no relatório: EAN, situação do código, valores e repetições."""
import pytest

from app import cadastro as CD
from app.parsers import codigo_txt, parse_publicacoes

EAN = "7591543135210"  # EAN-13 válido, confirmado contra o relatório real


def test_ean_valido_aceita_8_12_e_13_digitos_com_verificador_certo():
    assert CD.ean_valido(EAN)
    assert CD.ean_valido("750668005267")  # UPC-A de 12 dígitos
    assert CD.ean_valido("96385074")  # EAN-8
    assert not CD.ean_valido("7591543135211")  # verificador errado
    assert not CD.ean_valido("23_51017")  # código do ERP
    assert not CD.ean_valido("1234567")  # tamanho errado
    assert not CD.ean_valido("")


def test_ean_do_relatorio_trata_prefixo_kit_e_codigo_interno():
    assert CD.ean_do_relatorio(EAN) == (EAN, "ok")
    assert CD.ean_do_relatorio("x7908821506387") == ("7908821506387", "prefixo x removido")
    assert CD.ean_do_relatorio("7898962107522/7908821516850") == ("", "dois códigos no mesmo anúncio (kit?)")
    assert CD.ean_do_relatorio("23_51017") == ("", "não é EAN")
    assert CD.ean_do_relatorio(None) == ("", "sem código")
    assert CD.ean_do_relatorio("nan") == ("", "sem código")


def test_codigo_txt_tira_ponto_zero_do_excel_e_nan():
    assert codigo_txt(7591543135210.0) == "7591543135210"
    assert codigo_txt("7591543135210.0") == "7591543135210"
    assert codigo_txt(float("nan")) == ""
    assert codigo_txt(None) == ""
    assert codigo_txt("nan") == ""
    assert codigo_txt("55_1621") == "55_1621"


def test_normaliza_aceita_virgula_e_tipo_sem_acento():
    out = CD.normaliza(dict(produtos=[dict(ean=EAN, tipo="classico", custo_unitario="12,50", frete_venda="", codigo_erp="ERP-9")]))
    p = out["produtos"][0]
    assert p["tipo"] == "Clássico" and p["custo_unitario"] == 12.5 and p["frete_venda"] is None and p["codigo_erp"] == "ERP-9"


def test_normaliza_descarta_linha_vazia_e_ordena():
    out = CD.normaliza(dict(produtos=[dict(ean="750668005267", custo_unitario=3), dict(ean=EAN)]))
    assert [p["ean"] for p in out["produtos"]] == ["750668005267"]  # EAN sem nenhum campo preenchido não é guardado


@pytest.mark.parametrize("bad, msg", [
    (dict(produtos=[dict(ean="7591543135211", custo_unitario=1)]), "inválido"),
    (dict(produtos=[dict(ean=EAN, tipo="Gold")]), "não existe"),
    (dict(produtos=[dict(ean=EAN, custo_unitario="-3")]), "não pode ser negativo"),
    (dict(produtos=[dict(ean=EAN, custo_unitario=1), dict(ean=EAN, custo_unitario=2)]), "mais de uma vez"),
    (dict(produtos=[], anuncios_ean={"3886616397": "7591543135211"}), "inválido"),
    (dict(produtos=[], anuncios_ean={"": EAN}), "número do anúncio"),
])
def test_normaliza_recusa_o_que_nao_faz_sentido(bad, msg):
    with pytest.raises(ValueError, match=msg):
        CD.normaliza(bad)


def test_anuncio_sem_ean_guarda_so_numero_do_anuncio():
    out = CD.normaliza(dict(produtos=[], anuncios_ean={"MLB 3886616397": EAN}))
    assert out["anuncios_ean"] == {"3886616397": EAN}
    assert CD.ean_dos_anuncios(out) == {"3886616397": EAN}


def test_mapa_devolve_produto_por_ean():
    out = CD.normaliza(dict(produtos=[dict(ean=EAN, tipo="Premium", custo_unitario=9)]))
    assert CD.mapa(out)[EAN]["custo_unitario"] == 9.0
    assert CD.mapa(None) == {}


def _rows_pub(extra=()):
    cab = ["ID do anúncio", "Anúncio", "Status atual", "Variação", "SKU", "Qualidade do anúncio", "Experiência de compra",
           "Visitas únicas", "Quantidade de vendas", "Compradores únicos", "Unidades vendidas", "Vendas brutas (BRL)", "% de participação",
           "Conversão de visitas em vendas", "Conversão de visitas em compradores", "Total de opiniões", "Opiniões ruins", "Opiniões boas"]
    linha = lambda id_, sku, var, vend, rec: [id_, "Produto", "Ativa", var, sku, "Básica", "Boa", 100.0, vend, vend, vend, rec, "0%", "1%", "1%", 0, 0, 0]
    return [cab, linha(1, EAN, "Preto", 2.0, 200.0), linha(2, "x" + "7591543135202", "Azul", 1.0, 100.0), *extra]


def test_parser_remove_linha_identica_e_mantem_variacoes_do_mesmo_id():
    # Mesmo ID com métricas diferentes é variação do anúncio: soma. Linha exatamente igual a outra é repetição do arquivo: sai.
    original = [1, "Produto", "Ativa", "Preto", EAN, "Básica", "Boa", 100.0, 2.0, 2.0, 2.0, 200.0, "0%", "1%", "1%", 0, 0, 0]
    variacao = [1, "Produto", "Ativa", "Branco", EAN, "Básica", "Boa", 50.0, 1.0, 1.0, 1.0, 100.0, "0%", "1%", "1%", 0, 0, 0]
    ds = parse_publicacoes(_rows_pub(extra=[original, original, variacao]), 0, "pub.xlsx")
    assert ds.meta["linhas_identicas_removidas"] == 2  # as duas cópias extras da linha original
    assert len(ds.df) == 3  # anúncio 1 (Preto), anúncio 2 e a variação Branco do anúncio 1
    assert ds.df.loc[ds.df.id == "1", "rec"].sum() == pytest.approx(300.0)  # 200 + 100, sem contar a cópia


def test_parser_guarda_sku_como_texto_limpo():
    ds = parse_publicacoes(_rows_pub(), 0, "pub.xlsx")
    assert set(ds.df.sku) == {EAN, "x7591543135202"}
