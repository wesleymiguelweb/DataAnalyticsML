"""Envios reais do Mercado Livre: o sistema tem que aceitar o que o usuário manda, sem quebrar a aba e sem tratar dias que não existem como semana cheia."""
import io
from datetime import date
from pathlib import Path

import openpyxl
import pytest

from app import parsers
from app.api import Api
from app.store import Store

SAMPLES = Path(__file__).resolve().parents[1] / "sample_data"


def _campanhas_xlsx(texto_ajuda: str, linhas) -> bytes:
    wb = openpyxl.Workbook()
    ajuda = wb.active
    ajuda.title = "Ajuda"
    ajuda["A1"] = texto_ajuda
    ws = wb.create_sheet("Relatório de campanha")
    ws.append(["Nome", "Status", "Orçamento", "ROAS objetivo", "Página do espaço", "Espaço de publicidade", "Desde", "Até",
               "Impressões", "Cliques", "Vendas por publicidade", "Investimento", "Receita"])
    for l in linhas:
        ws.append(list(l))
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_periodo_solto_do_cabecalho():
    assert parsers.period_from_text_loose("Data de criação 28 agosto 2026 - 26 novembro 2026") == ("2026-08-28", "2026-11-26")
    assert parsers.period_from_text_loose("Tipo de relatório 27-nov-2026") is None


def test_campanhas_semana_cortada_no_fim_do_relatorio(tmp_path):
    """A última semana do relatório (23–29/11) tem dados só até 26/11: a semana é cortada e o corte fica registrado."""
    linhas = [("Opeco [A]", "Ativa", 200, 25, "Busca", "Carrossel", date(2026, 11, 16), date(2026, 11, 22), 1000, 50, 2, 30.0, 300.0),
              ("Opeco [A]", "Ativa", 200, 25, "Busca", "Carrossel", date(2026, 11, 23), date(2026, 11, 29), 400, 20, 1, 12.0, 100.0)]
    st = Store(tmp_path, None)
    ds = st.ingest(_campanhas_xlsx("Data de criação 28 agosto 2026 - 26 novembro 2026", linhas), "relatorio.xlsx")
    assert ds.type == "campanhas"
    assert ds.meta["dados_ate"] == "2026-11-26" and ds.meta["parcial"] is True
    assert ds.meta["ate"] == "2026-11-26"
    assert ds.df.ate.max() == "2026-11-26"
    # o corte muda a data, nunca o valor: o gasto da semana parcial continua o mesmo
    assert round(ds.df.inv.sum(), 2) == 42.0


def test_campanhas_sem_cabecalho_de_periodo_nao_corta(tmp_path):
    linhas = [("Opeco [A]", "Ativa", 200, 25, "Busca", "Carrossel", date(2026, 11, 23), date(2026, 11, 29), 400, 20, 1, 12.0, 100.0)]
    st = Store(tmp_path, None)
    ds = st.ingest(_campanhas_xlsx("Texto sem período", linhas), "relatorio.xlsx")
    assert ds.meta["dados_ate"] is None and ds.meta["parcial"] is False
    assert ds.df.ate.max() == "2026-11-29"


@pytest.fixture(scope="module")
def store_hist(tmp_path_factory):
    st = Store(tmp_path_factory.mktemp("hist"), SAMPLES)
    st.datasets.pop("publicacoes", None)  # envio atual: só o histórico anual, sem o relatório dos últimos 30 dias
    st.origin.pop("publicacoes", None)
    return st


@pytest.mark.parametrize("aba", ["descritiva", "cruzamento", "prescritiva"])
def test_abas_que_dependiam_do_recente_nao_quebram_so_com_o_historico(store_hist, aba):
    assert store_hist.get("publicacoes_hist") is not None and store_hist.get("publicacoes") is None
    out = Api(store_hist).tab(aba)  # antes: ApiError “'NoneType' object has no attribute 'meta'”
    assert out


def _secao(obj, sid):
    if isinstance(obj, dict):
        if obj.get("id") == sid:
            return obj
        for v in obj.values():
            r = _secao(v, sid)
            if r is not None:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = _secao(v, sid)
            if r is not None:
                return r
    return None


@pytest.mark.parametrize("com_recente", [False, True])
def test_anuncios_x_conta_compara_os_meses_do_periodo(tmp_path_factory, com_recente):
    """Só com o histórico (jan–nov), a conta tem que ser a soma de jan–nov, não o último mês.
    Com o relatório recente também enviado, a comparação é com o período recente (a regra de fonte: recente primeiro)."""
    import pandas as pd

    st = Store(tmp_path_factory.mktemp("cmp"), SAMPLES)
    if not com_recente:
        st.datasets.pop("publicacoes", None)
        st.origin.pop("publicacoes", None)
    fonte = "publicacoes" if com_recente else "publicacoes_hist"
    pm = st.get(fonte).meta
    mes = st.get("conta_mes").df
    de, ate = pd.Timestamp(pm["de"]), pd.Timestamp(pm["ate"])
    cob = [str(p) for p in pd.period_range(de, ate, freq="M") if p.start_time >= de and p.end_time.normalize() <= ate]
    esperado = float(mes[mes.k.isin(cob)].rec.sum())
    sec = _secao(Api(st).tab("cruzamento"), "lst_conta")
    assert sec is not None
    tabela = next(b for b in sec["blocks"] if b["type"] == "table")
    vendas = next(r for r in tabela["rows"] if r["m"] == "Vendas brutas")
    assert abs(vendas["conta"] - esperado) < 0.01
    texto = next(b["body"] for b in sec["blocks"] if b["type"] == "text")
    assert ("mês" in texto) if com_recente else ("meses" in texto)
