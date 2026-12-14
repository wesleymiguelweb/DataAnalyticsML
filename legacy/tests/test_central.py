"""Centrais de decisão: cada uma reúne, em quatro etapas fixas, o que aconteceu, por quê, o que esperar e o que decidir.

O que se garante aqui é o que enganaria o analista se estivesse errado: número da central diferente do da aba de origem,
selo "em ordem" sobre um achado ruim, zero no lugar de "falta margem", link que leva a um bloco que não existe."""
import importlib
import json
import math
import os
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

SAMPLES = Path(__file__).resolve().parent.parent / "sample_data"
FRONT = Path(__file__).resolve().parent.parent.parent / "frontend" / "src" / "components" / "InvestmentView.tsx"
CENTRAIS = ["c_ads", "c_preco", "c_estoque", "c_resultado"]
ETAPAS = ["situacao", "causa", "projecao", "acao"]


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    os.environ["ML_STATE_DIR"] = str(tmp_path_factory.mktemp("central_state"))
    os.environ["ML_SAMPLE_DIR"] = str(SAMPLES)
    from app import main

    importlib.reload(main)
    return TestClient(main.app)


def _margem(client, v):
    client.put("/api/premissas", json=dict(values=dict(margem_contrib=v)))


def _tab(client, t):
    r = client.get(f"/api/tab/{t}")
    assert r.status_code == 200, (t, r.text[:200])
    return r.json()


def _kpi(sec, prefixo):
    for b in sec["blocks"]:
        if b["type"] == "kpis":
            for k in b["items"]:
                if k["label"].startswith(prefixo):
                    return k
    return None


def _sec(j, sid):
    return next(s for s in j["sections"] if s["id"] == sid)


def _val(k):
    return k["value"] if "value" in k else k.get("valor")


# ------------------------------------------------------------------ estrutura
@pytest.mark.parametrize("margem", [None, 30])
@pytest.mark.parametrize("cid", CENTRAIS)
def test_quatro_etapas_em_ordem_fixa(client, cid, margem):
    _margem(client, margem)
    j = _tab(client, cid)
    c = j["extra"]["central"]
    assert [e["id"] for e in c["etapas"]] == ETAPAS
    assert [e["n"] for e in c["etapas"]] == [1, 2, 3, 4]
    assert [s["id"] for s in j["sections"]] == [f"etapa_{e}" for e in ETAPAS]
    for e in c["etapas"]:
        assert e["tom"] in {"ok", "atencao", "falta"}
        assert e["manchete"].strip() and e["pergunta"].strip()
        assert not re.search(r"\b(nan|None|undefined|inf)\b", e["manchete"], re.I), e["manchete"]
    assert c["decisao"] and c["rotulo"]


def test_menu_em_sete_modulos_cada_tela_em_um_so(client):
    st = client.get("/api/state").json()
    ids = [t["id"] for t in st["tabs"]]
    mods = st["modulos"]
    assert [m["label"] for m in mods] == ["Painel", "Lucro real", "Fechamento do mês", "Curva ABC", "Estoque", "Ads e orçamento", "Dados"]
    filhos = [f for m in mods for f in m["filhos"]]
    assert sorted(filhos) == sorted(ids) and len(filhos) == len(set(filhos))  # toda tela em exatamente um módulo
    por_id = {t["id"]: t for t in st["tabs"]}
    for m in mods:
        assert all(por_id[f]["group"] == m["label"] for f in m["filhos"])
    assert mods[0]["filhos"][0] == "inicio"
    # as centrais continuam, com as telas de detalhe
    assert [c["id"] for c in st["centrais"]] == CENTRAIS
    for c in st["centrais"]:
        assert c["filhos"] and all(f in ids for f in c["filhos"]), c


# ------------------------------------------------------------------ número igual ao da origem
def test_numeros_da_central_sao_os_da_aba_de_origem(client):
    _margem(client, None)
    ads, inv = _tab(client, "c_ads"), _tab(client, "investimento")
    sit = _sec(ads, "etapa_situacao")
    fonte = next(s for s in inv["sections"] if _kpi(s, "Investimento em Ads"))
    for rot in ("Investimento em Ads", "Receita atribuída", "ROAS medido"):
        a, b = _kpi(sit, rot), _kpi(fonte, rot)
        assert a and b, rot
        assert math.isclose(_val(a), _val(b), rel_tol=1e-9), (rot, _val(a), _val(b))
        assert a["origem"] == b["origem"], rot            # a leitura e a origem andam juntas, também na central
    res = _tab(client, "c_resultado")
    ini = _tab(client, "inicio")
    mes = next(s for s in ini["sections"] if s["id"] == "hz_mes")
    a, b = _kpi(_sec(res, "etapa_situacao"), "Vendas brutas"), _kpi(mes, "Vendas brutas")
    assert math.isclose(_val(a), _val(b), rel_tol=1e-9)


def test_grafico_por_situacao_nao_passa_do_investimento_total(client):
    _margem(client, None)
    ads, inv = _tab(client, "c_ads"), _tab(client, "investimento")
    ch = next(b for b in _sec(ads, "etapa_situacao")["blocks"] if b["type"] == "chart")
    total = sum(r["inv"] for r in ch["data"])
    conta = inv["extra"]["inv_dados"]["conta"]["inv"]
    assert 0 < total <= conta + 0.01, (total, conta)
    assert total >= 0.9 * conta, "o gráfico por situação deixou de fora mais de 10% do investimento"


# ------------------------------------------------------------------ fila de decisões
def test_acoes_da_central_vem_da_fila_do_inicio_sem_repetir(client):
    _margem(client, 30)
    fila = {a["id"]: a for a in _tab(client, "inicio")["extra"]["acoes"]}
    vistos: dict[str, str] = {}
    for cid in CENTRAIS:
        for a in _tab(client, cid)["extra"]["central"]["acoes"]:
            assert a["id"] in fila, (cid, a["id"])
            assert a["id"] not in vistos, f"{a['id']} aparece em {vistos[a['id']]} e em {cid}"
            vistos[a["id"]] = cid
            assert a["titulo"] == fila[a["id"]]["titulo"]


def test_resumo_da_inicio_conta_as_decisoes_abertas_de_cada_central(client):
    _margem(client, 30)
    ini = _tab(client, "inicio")["extra"]
    resumo = {c["id"]: c for c in ini["centrais"]}
    assert list(resumo) == CENTRAIS
    for cid in CENTRAIS:
        abertas = [a for a in _tab(client, cid)["extra"]["central"]["acoes"] if a["status"] == "a fazer"]
        assert resumo[cid]["abertas"] == len(abertas), cid
        valores = [a["valor"] for a in abertas if isinstance(a.get("valor"), (int, float)) and a["valor"] > 0]
        assert (resumo[cid]["maior_valor"] or 0) == (max(valores) if valores else 0), cid


# ------------------------------------------------------------------ honestidade sem margem
def test_preco_sem_margem_diz_que_falta_em_vez_de_zero(client):
    _margem(client, None)
    j = _tab(client, "c_preco")
    c = j["extra"]["central"]
    assert [p["tab"] for p in c["pre"]] == ["resultado"]
    por_id = {e["id"]: e for e in c["etapas"]}
    assert por_id["situacao"]["tom"] == "falta" and por_id["projecao"]["tom"] == "falta"
    assert "margem" in por_id["situacao"]["manchete"].lower()
    sit = _sec(j, "etapa_situacao")
    assert _kpi(sit, "Com espaço") is None and _kpi(sit, "Desconto máximo") is None, "não pode mostrar desconto/espaço sem margem"
    assert any(b["type"] == "text" and b.get("tone") == "warn" for b in sit["blocks"])


def test_preco_com_margem_calcula_e_some_o_aviso(client):
    _margem(client, 30)
    j = _tab(client, "c_preco")
    c = j["extra"]["central"]
    assert c["pre"] == []
    assert _kpi(_sec(j, "etapa_situacao"), "Com espaço") is not None


def test_ads_situacao_depende_do_roas_de_equilibrio(client):
    _margem(client, None)
    c = _tab(client, "c_ads")["extra"]["central"]["etapas"][0]
    assert c["tom"] == "falta" and "sem margem" in c["manchete"].lower()
    _margem(client, 30)
    j = _tab(client, "c_ads")
    c = j["extra"]["central"]["etapas"][0]
    be = _tab(client, "investimento")["extra"]["inv_dados"]["margem"]["be"]
    assert math.isclose(be, 1 / (0.30 * 0.70), rel_tol=1e-6)      # equilíbrio = 1 ÷ (margem × incrementalidade padrão de 70%)
    assert "equilíbrio" in c["manchete"] and "4,8x" in c["manchete"]
    roas_lo = _tab(client, "investimento")["extra"]["inv_dados"]["conta"]["roas_lo"]
    assert c["tom"] == ("atencao" if roas_lo < be else "ok")
    # com margem de 80% o equilíbrio cai a 1,25x e o ROAS medido passa com folga; com 3% (33x) não passa
    _margem(client, 3)
    c = _tab(client, "c_ads")["extra"]["central"]["etapas"][0]
    assert c["tom"] == "atencao" and "abaixo do ROAS de equilíbrio" in c["manchete"]
    _margem(client, 80)
    assert _tab(client, "c_ads")["extra"]["central"]["etapas"][0]["tom"] == "ok"
    _margem(client, 30)


def test_resultado_negativo_nao_recebe_selo_verde(client):
    _margem(client, 0.5)                                          # margem minúscula: o resultado depois de Ads fica negativo
    j = _tab(client, "c_resultado")
    mes = next(s for s in _tab(client, "inicio")["sections"] if s["id"] == "hz_mes")
    res = _kpi(mes, "Resultado após Ads")
    assert res is not None and _val(res) < 0, "o cenário do teste deveria dar resultado negativo"
    assert j["extra"]["central"]["etapas"][0]["tom"] == "atencao"
    _margem(client, 30)


# ------------------------------------------------------------------ selo estatístico da Causa de Preço
def test_binomial_exige_diferenca_que_nao_seja_acaso():
    from app.central import _binom_menor

    assert _binom_menor(56, 13923, 0.0244) < 1e-9                 # 0,40% contra 2,44% com 13 mil visitas: não é acaso
    assert _binom_menor(1, 20, 0.05) > 0.5                        # 1 venda em 20 visitas contra 5%: nada a concluir
    assert 0.3 < _binom_menor(24, 1000, 0.0244) < 0.7             # mesma taxa da referência: mediana


def test_causa_de_preco_marca_atencao_na_faixa_que_converte_muito_abaixo(client):
    _margem(client, None)
    c = _tab(client, "c_preco")["extra"]["central"]["etapas"][1]
    assert c["tom"] == "atencao"
    assert "abaixo da referência" in c["manchete"] and "acaso" in c["manchete"]
    sec = _sec(_tab(client, "c_preco"), "etapa_causa")
    assert any(b["type"] == "text" and "não é causa isolada" in b["body"] for b in sec["blocks"]), "falta o aviso de que faixa de preço não prova causa"


# ------------------------------------------------------------------ redação
def test_capital_parado_nao_leva_unidade_de_fluxo(client):
    _margem(client, 30)
    m = _tab(client, "c_estoque")["extra"]["central"]["etapas"][2]["manchete"]
    assert "capital parado em estoque" in m
    assert not re.search(r"capital parado[^;]*por mês", m), m      # capital parado é estoque, não fluxo mensal


# ------------------------------------------------------------------ links de aprofundamento
def test_links_de_aprofundar_levam_a_blocos_que_existem(client):
    _margem(client, 30)
    ids = {t["id"] for t in client.get("/api/state").json()["tabs"]}
    nav_inv = FRONT.read_text() if FRONT.exists() else None
    for cid in CENTRAIS:
        c = _tab(client, cid)["extra"]["central"]
        for e in c["etapas"]:
            for d in e["detalhes"]:
                assert d["tab"] in ids, (cid, d)
                if not d.get("ancora"):
                    continue
                if d["ancora"].startswith("sec-"):
                    secs = {s["id"] for s in _tab(client, d["tab"])["sections"]}
                    assert d["ancora"][4:] in secs, (cid, d, sorted(secs))
                elif d["ancora"].startswith("inv-"):
                    assert d["tab"] == "investimento", d
                    if nav_inv:
                        assert f'"{d["ancora"][4:]}"' in nav_inv, (d, "bloco não existe na tela de Investimento")
                else:
                    pytest.fail(f"âncora fora do padrão: {d}")
        for p in c["pre"]:
            assert p["tab"] in ids, p
