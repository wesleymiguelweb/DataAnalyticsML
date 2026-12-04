"""Decisão por produto (EAN): cada regra conferida com um produto de referência, a conta de margem contra cálculo manual,
e o retorno marginal estimado numa série conhecida."""
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from app.premissas import INCR_PADRAO

from app import alinhamento as AL
from app import cadastro as CD
from app import tab_sku as TS
from app.premissas import resolve
from app.store import Store

SAMPLES = Path(__file__).resolve().parents[1] / "sample_data"
PERIODO = dict(de="2026-11-01", ate="2026-11-30")


def ean13(corpo12: str) -> str:
    """EAN-13 válido a partir de 12 dígitos (pesos 1 e 3 alternados, da esquerda)."""
    soma = sum(int(c) * (1 if i % 2 == 0 else 3) for i, c in enumerate(corpo12))
    return corpo12 + str((10 - soma % 10) % 10)


class _DS:
    def __init__(self, df, meta=None):
        self.df = df
        self.meta = meta or {}


class _Ctx:
    """Contexto mínimo com o que tab_sku lê: ds(), P e cadastro. Premissas fixadas para a conta ser feita à mão."""

    def __init__(self, datasets: dict, cadastro: dict | None = None, saved: dict | None = None):
        self._d = datasets
        base = dict(frete_unit=0, custo_fixo_unit=0)
        base.update(saved or {})
        self.P = resolve(base, {})
        self.cadastro = cadastro or {}
        self.store = SimpleNamespace(lancamentos=SimpleNamespace(data=[]), origin={})

    def ds(self, t):
        return self._d.get(t)


def _pub(linhas):
    base = dict(titulo="Produto teste", status="Ativa", sku="", vis=0, vendas=0, uni=0, rec=0)
    return pd.DataFrame([{**base, **l} for l in linhas])


# Produtos de referência, com EAN de verdade. Preço 100 em todos com venda; custo 40; Premium (tarifa 16,5%, print de 03/12) e imposto 13%.
# Margem antes do Ads = 1 − 0,165 − 0,13 − 0,40 = 0,305 → ROAS de equilíbrio = 3,28; escalar a partir de 4,26.
E = {k: ean13(f"75915431{i:04d}") for i, k in enumerate(["E1", "Z", "I", "C1", "C2", "C3", "C4", "N", "M", "R", "X", "T"], start=1)}


def _cenario(com_custo=True):
    pub_rows = [
        dict(id="201", sku=E["E1"], vis=1000),  # sem venda, muitas visitas → revisar página e preço
        dict(id="202", sku=E["Z"], vis=5),  # sem venda, poucas visitas → dar tráfego
        dict(id="203", sku=E["I"], status="Inativa", vis=0),  # inativo sem venda → encerrar ou reativar
        dict(id="204", sku=E["C1"], vis=500, vendas=10, uni=10, rec=1000),  # ROAS 8 ≥ 1,3 × 3,33 → escalar
        dict(id="205", sku=E["C2"], vis=500, vendas=10, uni=10, rec=1000),  # ROAS 1,0 < 3,33 → reduzir
        dict(id="206", sku=E["C3"], vis=500, vendas=10, uni=10, rec=1000),  # ROAS 3,8: entre 3,33 e 4,33 → manter
        dict(id="207", sku=E["C4"], vis=500, vendas=20, uni=20, rec=2000),  # sem Ads, orgânico 100% → testar Ads
        dict(id="208", sku=E["N"], vis=300, vendas=10, uni=10, rec=1000),  # vende sem custo → não decidir Ads
        dict(id="209", sku=E["M"], vis=300, vendas=10, uni=10, rec=1000),  # custo 120 → margem negativa
        dict(id="210", sku=E["R"], vis=300, vendas=10, uni=10, rec=1000),  # estoque 2 → repor antes de escalar
        dict(id="211", sku=E["X"], vis=300, vendas=10, uni=10, rec=1000),  # venda assistida maior que a venda
        dict(id="212", sku=E["T"], status="Inativa", vis=300, vendas=10, uni=10, rec=1000),  # inativo com venda → reativar antes de Ads
        dict(id="999", sku="", vis=10),  # anúncio sem EAN, sem venda
        dict(id="998", sku="23_51017", vendas=2, uni=2, rec=200),  # código interno do ERP, não é EAN: fica de fora
        dict(id="997", sku="", vendas=1, uni=1, rec=50),  # vendido sem EAN: R$ 50 fora dos produtos
    ]
    ads_rows = [dict(idn="204", inv=100.0, rec=800.0, vendas=8.0), dict(idn="205", inv=300.0, rec=300.0, vendas=3.0),
                dict(idn="206", inv=100.0, rec=380.0, vendas=2.0), dict(idn="210", inv=100.0, rec=800.0, vendas=8.0),
                dict(idn="888", inv=50.0, rec=0.0, vendas=0.0)]
    rng = np.random.default_rng(7)
    for i in range(1, 41):  # produtos de regressão: receita assistida ≈ 3 × investimento, com ruído
        ean = ean13(f"7591544{i:05d}")
        pub_rows.append(dict(id=str(1000 + i), sku=ean, vis=50, vendas=5, uni=5, rec=500))
        inv = 10.0 * i
        ads_rows.append(dict(idn=str(1000 + i), inv=inv, rec=3 * inv + float(rng.normal(0, 3)), vendas=1.0))
    datasets = dict(
        publicacoes=_DS(_pub(pub_rows), PERIODO),
        ads_anuncio=_DS(pd.DataFrame(ads_rows), PERIODO),
        vendas_pub=_DS(pd.DataFrame([dict(idn_ven="211", vendas=12.0, rec=1200.0), dict(idn_ven="204", vendas=4.0, rec=400.0)]), PERIODO),
        canais=_DS(pd.DataFrame([dict(codigo="ERP-R", canal="ML", estoque=2.0), dict(codigo="ERP-R", canal="Loja", estoque=0.0)]), {}),
    )
    custos = {"C1": 40, "C2": 40, "C3": 40, "C4": 40, "E1": 40, "Z": 40, "M": 120, "I": 40, "T": 40, "X": 40, "R": 40}
    produtos = []
    for k, v in custos.items():  # cada produto aparece uma vez; o de estoque também leva o código do ERP
        p = dict(ean=E[k], tipo="Premium")
        if com_custo:
            p["custo_unitario"] = v
        if k == "R":
            p["codigo_erp"] = "ERP-R"
        produtos.append(p)
    return _Ctx(datasets, CD.normaliza(dict(produtos=produtos)))


def _linha(x, ean):
    return x["A"].loc[x["A"].ean == ean].iloc[0]


def _acao(x, k):
    return _linha(x, E[k]).acao


def test_cada_regra_com_o_produto_de_referencia():
    x = TS.dados(_cenario())
    assert _acao(x, "E1") == "Revisar página e preço"
    assert _acao(x, "Z") == "Dar tráfego ou tirar do catálogo"
    assert _acao(x, "I") == "Encerrar ou reativar"
    assert _acao(x, "C1") == "Escalar Ads"  # ROAS 8 ≥ 1,3 × 3,33
    assert _acao(x, "C2") == "Reduzir Ads"  # ROAS 1,0 < 3,33
    assert _acao(x, "C3") == "Manter Ads"  # ROAS 3,8 entre o equilíbrio 3,33 e a escala 4,33
    assert _acao(x, "C4") == "Testar Ads"  # sem Ads, orgânico 100%, margem positiva
    assert _acao(x, "N") == "Falta custo: não decidir Ads"
    assert _acao(x, "M") == "Corrigir preço ou custo"  # custo 120 sobre preço 100
    assert _acao(x, "R") == "Repor estoque"  # ROAS 8, mas 6 dias de cobertura
    assert _acao(x, "X") == "Manter"
    assert _acao(x, "T") == "Reativar antes de Ads"  # vende, mas o anúncio está inativo


def test_conta_de_margem_contra_calculo_manual():
    x = TS.dados(_cenario())
    c1 = _linha(x, E["C1"])
    # custo 40 × 10 un. + (0 + 0) × 10 vendas + (16,5% + 13%) × 1000 = 695; lucro antes do Ads = 1000 − 695 = 305
    assert c1.custo_total == pytest.approx(695.0)
    assert c1.lucro_pre == pytest.approx(305.0)
    assert c1.m == pytest.approx(0.305)
    assert c1.roas_eq == pytest.approx(1 / (0.305 * INCR_PADRAO))  # equilíbrio de Ads = 1 ÷ (margem × incrementalidade padrão)
    assert c1.lucro == pytest.approx(305.0 - 100.0)  # depois de R$ 100 de Ads
    assert c1.pos_ads == pytest.approx(900.0)  # faturamento bruto − Ads
    assert c1.preco_unit == pytest.approx(100.0)
    assert c1.tarifa == pytest.approx(0.165) and c1.tipo == "Premium" and c1.tipo_fonte == "cadastro"


def test_tarifa_muda_com_o_tipo():
    cad = CD.normaliza(dict(produtos=[dict(ean=E["C1"], custo_unitario=40, tipo="Clássico")]))
    ctx = _cenario()
    ctx.cadastro = cad
    x = TS.dados(ctx)
    c1 = _linha(x, E["C1"])
    assert c1.tarifa == pytest.approx(0.115)  # Clássico: 11,5% (print de 03/12), não 16,5%
    assert c1.m == pytest.approx(1 - 0.115 - 0.13 - 0.40)


def test_organico_e_assistido():
    x = TS.dados(_cenario())
    c1 = _linha(x, E["C1"])
    assert c1.rec_ass == pytest.approx(400.0)  # venda assistida que o vendas_pub atribuiu ao produto
    assert c1.org_rec == pytest.approx(600.0)  # 1000 − 400
    assert c1.org_pct == pytest.approx(0.6)


def test_atribuicao_maior_que_venda_e_sinalizada():
    x = TS.dados(_cenario())
    assert x["tot"]["atrib_excede"] == 1  # X: 12 vendas atribuídas contra 10 vendidas
    assert _linha(x, E["X"]).org_rec == 0.0  # cortado em zero, não negativo


def test_faturamento_sem_ean_fica_fora_do_produto_mas_aparece_no_total():
    x = TS.dados(_cenario())
    t = x["tot"]
    assert t["sem_ean"] == 3  # anúncio 999 (sem venda), 998 (código do ERP) e 997 (venda sem EAN)
    assert t["sem_ean_com_venda"] == 2  # 998 (código do ERP) e 997
    assert t["invalidos"] == 1  # 23_51017
    assert t["sem_ean_rec"] == pytest.approx(250.0)
    assert t["rec_total"] == pytest.approx(t["rec"] + 250.0)  # o total do relatório inclui o que não tem produto


def test_anuncio_sem_ean_recebe_ean_informado_no_cadastro():
    ctx = _cenario()
    ctx.cadastro = CD.normaliza(dict(produtos=[], anuncios_ean={"997": E["C4"]}))
    x = TS.dados(ctx)
    assert x["tot"]["sem_ean_rec"] == pytest.approx(0.0 + 200.0)  # o anúncio 997 virou parte do C4
    assert _linha(x, E["C4"]).rec == pytest.approx(2050.0)
    assert _linha(x, E["C4"]).titulo  # produto continua identificado


def test_sem_custo_nao_inventa_lucro_nem_margem():
    x = TS.dados(_cenario(com_custo=False))
    assert _acao(x, "C1") == "Falta custo: não decidir Ads"
    assert x["tot"]["cobertura_custo"] == 0
    assert x["tot"]["contrib"] is None and x["tot"]["lucro"] is None and x["tot"]["lucro_parcial"] is None
    assert x["regressao"]["roas_eq"] is None
    assert "Sem margem" in x["regressao"]["veredito"]


def test_premissa_provisoria_aparece_como_provisoria():
    x = TS.dados(_cenario())
    assert any("imposto" in p for p in x["tot"]["provisorios"])  # 13% é o padrão do app, não um valor salvo nas Premissas
    ctx = _Ctx({"publicacoes": _DS(_pub([dict(id="1", sku=E["C1"], vendas=1, uni=1, rec=100)]), PERIODO)}, saved={"frete_unit": None})
    x2 = TS.dados(ctx)
    assert any("frete" in p for p in x2["tot"]["provisorios"])


def test_estoque_e_situacao():
    x = TS.dados(_cenario())
    assert _linha(x, E["R"]).situacao_estoque == "Ativo com estoque"
    assert _linha(x, E["R"]).estoque == pytest.approx(2.0)  # soma dos canais do código ERP
    assert _linha(x, E["C1"]).situacao_estoque == "Ativo, estoque não informado"
    assert _linha(x, E["I"]).situacao_estoque == "Inativo, estoque não informado"


def test_situacao_do_estoque_nomes():
    assert TS._situacao_estoque(True, 5) == "Ativo com estoque"
    assert TS._situacao_estoque(True, 0) == "Ativo sem estoque: vai parar"
    assert TS._situacao_estoque(False, 0) == "Inativo por falta de estoque"
    assert TS._situacao_estoque(False, 4) == "Inativo com estoque: verificar"
    assert TS._situacao_estoque(False, None) == "Inativo, estoque não informado"


def test_previsibilidade_faixas():
    h = dict(rec_h=1000.0 * 11, vendas_h=40.0)  # 11 mil no ano: 1000 por mês
    # período de 30 dias, ano de 330 dias (1 jan a 30 nov): média mensal do ano = 11000 / 330 × 30 = 1000
    assert TS._previsao(1000.0, 30, 10, h, 330) == ("Alta", pytest.approx(1.0, rel=1e-6))
    assert TS._previsao(600.0, 30, 6, h, 330)[0] == "Média"  # 0,6
    assert TS._previsao(300.0, 30, 3, h, 330)[0] == "Baixa"  # 0,3
    assert TS._previsao(0.0, 30, 0, h, 330)[0] == "Parou de vender"
    assert TS._previsao(500.0, 30, 5, None, 330)[0] == "Não medida"  # sem histórico carregado
    assert TS._previsao(500.0, 30, 5, dict(rec_h=0.0, vendas_h=0.0), 330)[0] == "Novo ou retomado"
    assert TS._previsao(0.0, 30, 0, dict(rec_h=0.0, vendas_h=0.0), 330)[0] == "Sem venda no período e no ano"
    assert TS._previsao(1000.0, 30, 10, dict(rec_h=1000.0, vendas_h=2.0), 330)[0] == "Baixa"  # histórico curto demais


def test_fracao_do_mes_para_orcamento():
    assert TS._fracao("2026-11-01", "2026-11-30") == pytest.approx(1.0)
    assert TS._fracao("2026-11-01", "2026-11-15") == pytest.approx(15 / 30)
    assert TS._fracao("2026-10-31", "2026-11-30") == pytest.approx(31 / 30.44)  # cruza meses: divide por 30,44


def test_regressao_recupera_a_inclinacao_de_uma_serie_conhecida():
    rng = np.random.default_rng(1)
    inv = np.arange(10.0, 410.0, 10.0)  # 40 pontos
    rec = 3.0 * inv + rng.normal(0, 4, len(inv))
    r = TS._regressao(pd.DataFrame(dict(inv=inv, rec_ads=rec)), roas_eq_geral=1.5)
    assert r["n"] == 40
    assert r["b"] == pytest.approx(3.0, abs=0.05)
    assert r["lo"] < 3.0 < r["hi"]
    assert r["tom"] == "ok"  # o intervalo está acima de 1,5
    assert r["r2"] > 0.99


def test_regressao_avisa_quando_o_intervalo_cruza_o_equilibrio():
    rng = np.random.default_rng(2)
    inv = np.arange(10.0, 410.0, 10.0)
    rec = 3.0 * inv + rng.normal(0, 4, len(inv))
    assert TS._regressao(pd.DataFrame(dict(inv=inv, rec_ads=rec)), roas_eq_geral=6.0)["tom"] == "alto"
    assert TS._regressao(pd.DataFrame(dict(inv=inv, rec_ads=rec)), roas_eq_geral=3.0)["tom"] == "info"


def test_regressao_com_poucos_produtos_nao_estima():
    r = TS._regressao(pd.DataFrame(dict(inv=[1.0, 2.0, 3.0], rec_ads=[2.0, 4.0, 6.0])), roas_eq_geral=2.0)
    assert r["b"] is None and "mínimo" in r["veredito"]


def test_alinhamento_marca_janela_diferente():
    ctx = _Ctx({"publicacoes": _DS(_pub([dict(id="1", sku=E["C1"], rec=10, uni=1, vendas=1)]), PERIODO),
                "ads_anuncio": _DS(pd.DataFrame(dict(idn=["1"], inv=[1.0], rec=[1.0], vendas=[1.0])), dict(de="2026-11-01", ate="2026-11-15"))})
    al = AL.alinhamento(ctx)
    assert al["alinhado"] is False
    ads = next(l for l in al["linhas"] if l["tipo"] == "ads_anuncio")
    assert ads["situacao"] == "diferente" and "termina em 2026-11-15" in ads["nota"]


def test_cadastro_tela_lista_produtos_e_anuncios_sem_ean():
    ctx = _cenario()
    tela = TS.cadastro_tela(ctx, dict(produtos=[dict(ean=E["C1"], custo_unitario=40, tipo="Premium")], anuncios_ean={}))
    eans = [p["ean"] for p in tela["produtos"]]
    assert E["C1"] in eans and tela["com_custo"] == 1
    assert any(s["idn"] == "997" for s in tela["sem_ean"])
    assert tela["campos"][0]["key"] == "tipo"


def test_build_real_tem_as_secoes_e_e_serializavel(tmp_path):
    import json

    from app.ctx import Ctx
    st = Store(tmp_path, SAMPLES)
    out = TS.build(Ctx(st))
    ids = [s["id"] for s in out["sections"]]
    for esperado in ("resumo", "tipos", "estoque", "previsibilidade", "decisoes", "regressao", "perguntas", "lacunas", "dicionario", "periodo", "notas"):
        assert esperado in ids
    json.dumps(out, default=str)


def test_build_sem_publicacoes_avisa(tmp_path):
    from app.ctx import Ctx
    st = Store(tmp_path, None)
    out = TS.build(Ctx(st))
    assert out["sections"][0]["id"] == "sem"


# ---------------------------------------------------------------- tarifa e frete do print de 03/12
def test_defaults_reproduzem_o_print_de_03_12():
    """Print: copo Clássico R$ 23,53 → comissão R$ 2,71 e 'você receberá' R$ 13,67; Premium R$ 20,08 → R$ 3,31 e R$ 9,62. O ML cobrou R$ 7,15 em cada um."""
    P = resolve({}, {})
    t_cl, _ = TS._tarifa(P, "Clássico")
    t_pr, _ = TS._tarifa(P, "Premium")
    assert round(23.53 * t_cl, 2) == 2.71 and round(20.08 * t_pr, 2) == 3.31
    assert round(23.53 - round(23.53 * t_cl, 2) - 7.15, 2) == 13.67
    assert round(20.08 - round(20.08 * t_pr, 2) - 7.15, 2) == 9.62
    assert P.values["tp_custo_ml_unit"] == 7.15


def test_frete_medio_do_periodo_vence_o_padrao():
    ctx = _cenario()
    vendas = float(ctx.ds("publicacoes").df["vendas"].sum())
    ctx.store = SimpleNamespace(lancamentos=SimpleNamespace(data=[dict(de="2026-11-01", ate="2026-11-30", fretes=7.0 * vendas)]))
    c1 = _linha(TS.dados(ctx), E["C1"])
    assert c1.frete == pytest.approx(7.0)  # R$ 7 por venda: fretes lançados ÷ vendas do período
    assert c1.frete_fonte == "lançamentos (média do período)"


def test_frete_do_cadastro_vence_o_frete_medio():
    ctx = _cenario()
    vendas = float(ctx.ds("publicacoes").df["vendas"].sum())
    ctx.store = SimpleNamespace(lancamentos=SimpleNamespace(data=[dict(de="2026-11-01", ate="2026-11-30", fretes=7.0 * vendas)]))
    ctx.cadastro = CD.normaliza(dict(produtos=[dict(ean=E["C1"], frete_venda=3.0)]))
    c1 = _linha(TS.dados(ctx), E["C1"])
    assert c1.frete == pytest.approx(3.0) and c1.frete_fonte == "cadastro"


def test_lancamento_de_outro_periodo_nao_entra_na_media():
    ctx = _cenario()
    ctx.store = SimpleNamespace(lancamentos=SimpleNamespace(data=[dict(de="2026-10-01", ate="2026-10-31", fretes=9999.0)]))
    c1 = _linha(TS.dados(ctx), E["C1"])
    assert c1.frete_fonte != "lançamentos (média do período)"


# ---------------------------------------------------------------- base de pedidos do ERP: estoque por EAN e outros canais
NOVO, OUTRA_CONTA = ean13("789900000001"), ean13("789900000002")


def _ped(linhas):
    base = dict(pedido="1", seller="Rofer", codigo="", descricao="Produto", marca="", preco=0.0, est_local=0.0, est_full=0.0)
    df = pd.DataFrame([{**base, **l} for l in linhas])
    df["est_total"] = df.est_local + df.est_full
    return _DS(df, dict(estoque_em="2026-12-03", de="2026-01-01", ate="2026-12-03"))


def _cenario_pedidos():
    ctx = _cenario()
    ctx._d["pedidos"] = _ped([
        # R: 20 un. no ML e 10 na Shopee nos últimos 30 dias, 60 em estoque → 60 dias de cobertura pela demanda de todos os canais
        dict(ean=E["R"], codigo="ERP-R2", canal="MERCADO LIVRE", data="2026-11-20", qtde=20, total=2000.0, est_local=40, est_full=20),
        dict(ean=E["R"], codigo="ERP-R2", canal="SHOPEE", data="2026-11-25", qtde=10, total=900.0, est_local=40, est_full=20),
        dict(ean=E["I"], codigo="ERP-I", canal="AMAZON", data="2026-06-01", qtde=1, total=100.0),  # inativo, estoque 0
        dict(ean=E["T"], codigo="ERP-T", canal="MERCADO LIVRE", data="2026-11-10", qtde=1, total=100.0, est_local=5),  # inativo com estoque
        dict(ean=E["Z"], codigo="ERP-Z", canal="AMAZON", data="2026-11-15", qtde=4, total=400.0, est_local=9),  # anúncio ativo, vende só fora
        dict(ean=NOVO, codigo="ERP-N", canal="SHOPEE", data="2026-10-01", qtde=7, total=700.0, est_local=12, descricao="Sem anúncio"),
        dict(ean=OUTRA_CONTA, codigo="ERP-O", canal="SHOPEE", data="2026-10-01", qtde=2, total=200.0, est_local=3),
        dict(ean=OUTRA_CONTA, codigo="ERP-O", canal="MERCADO LIVRE 02", data="2026-10-02", qtde=1, total=100.0, est_local=3),
    ])
    return ctx


def test_estoque_vem_da_base_de_pedidos_pelo_ean_sem_codigo():
    x = TS.dados(_cenario_pedidos())
    r, i, t = _linha(x, E["R"]), _linha(x, E["I"]), _linha(x, E["T"])
    assert r.estoque == 60 and r.est_full == 20 and r.est_fonte == "pedidos do ERP"  # a base vence o código digitado
    assert i.situacao_estoque == "Inativo por falta de estoque" and i.codigo_erp == "ERP-I"  # código vem da base
    assert t.situacao_estoque == "Inativo com estoque: verificar"
    assert _linha(x, E["C1"]).est_fonte == "ausente"  # fora da base: não inventa estoque


def test_cobertura_usa_a_demanda_de_todos_os_canais():
    r = _linha(TS.dados(_cenario_pedidos()), E["R"])
    assert r.cob == pytest.approx(60 / (30 / 30)) and r.cob_base == "todos os canais, 30 dias"


def test_vende_fora_do_ml_e_nao_no_ml_vira_oportunidade():
    op = TS.dados(_cenario_pedidos())["ped"]["oportunidades"].set_index("ean")
    assert op.loc[NOVO, "anuncio"] == "Sem anúncio neste relatório" and op.loc[NOVO, "rec_fora"] == pytest.approx(700.0)
    assert op.loc[E["Z"], "anuncio"] == "Ativo, sem venda no ML"
    assert OUTRA_CONTA not in op.index  # vendeu na outra conta do Mercado Livre: não é "fora do ML"
    assert E["R"] not in op.index  # vende no ML


def test_resumo_separa_as_contas_do_ml_e_mostra_a_cobertura():
    p = TS.dados(_cenario_pedidos())["ped"]
    assert p["ml_canais"] == {"MERCADO LIVRE": pytest.approx(2100.0)}  # só o período da tela (nov); a outra conta vendeu em outubro
    assert 0 < p["cobertura_rec"] < 1


def test_tela_mostra_origem_do_estoque_e_lista_de_outros_canais():
    out = TS.build(_cenario_pedidos())
    sec = next(s for s in out["sections"] if s["id"] == "estoque")
    titulos = [b.get("title") for b in sec["blocks"]]
    assert "De onde vem o estoque" in titulos and "Vende em outros canais, não no Mercado Livre" in titulos


def test_sem_base_de_pedidos_avisa_e_nao_quebra():
    out = TS.build(_cenario())
    sec = next(s for s in out["sections"] if s["id"] == "estoque")
    assert any(b.get("title") == "Estoque por EAN" for b in sec["blocks"])


# ---------------------------------------------------------------- tarifa e frete medidos nas vendas do Mercado Livre
def _vml(ean, n, rec_un=100.0, tarifa_pct=0.20, frete=12.0, tipo="Clássico"):
    linhas = [dict(venda=str(i), data="2026-11-10", grupo="entregue", sku=ean, idn="", unidades=1.0, rec=rec_un, tarifa=-tarifa_pct * rec_un,
                   tar_envio=-frete, rec_envio=0.0, descontos=0.0, cancel=0.0, outros=0.0, total=rec_un * (1 - tarifa_pct) - frete, tipo=tipo,
                   entrega="Coleta do Mercado Envios", publicidade=False) for i in range(n)]
    return _DS(pd.DataFrame(linhas), dict(de="2026-11-01", ate="2026-11-30"))


def test_tarifa_frete_e_tipo_medidos_nas_vendas_substituem_o_padrao():
    ctx = _cenario()
    ctx._d["vendas_ml"] = _vml(E["C1"], 4)
    ctx.cadastro = CD.normaliza(dict(produtos=[dict(ean=E["C1"], custo_unitario=40)]))  # sem tipo no cadastro
    c1 = _linha(TS.dados(ctx), E["C1"])
    assert c1.tarifa == pytest.approx(0.20) and c1.tarifa_fonte == "vendas do ML (4 entregues)"
    assert c1.frete == pytest.approx(12.0) and c1.tipo == "Clássico" and c1.tipo_fonte == "vendas do ML"
    # 40 × 10 un. + 12 × 10 vendas + (20% + 13%) × 1000 = 850 → lucro antes do Ads 150
    assert c1.lucro_pre == pytest.approx(150.0)


def test_cadastro_continua_vencendo_o_medido():
    ctx = _cenario()
    ctx._d["vendas_ml"] = _vml(E["C1"], 4)
    c1 = _linha(TS.dados(ctx), E["C1"])  # cenário já tem tipo Premium e frete 0 nas premissas, sem frete no cadastro
    assert c1.tipo == "Premium" and c1.tipo_fonte == "cadastro"
    assert c1.tarifa == pytest.approx(0.20)  # a tarifa medida vale mesmo com tipo do cadastro: é o que o canal cobrou
