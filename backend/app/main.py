"""Servidor local (opcional): expõe as operações de api.Api em HTTP e serve a interface compilada.

A versão web roda as mesmas operações no navegador (web.py); este servidor serve para rodar na sua máquina ou num servidor próprio."""
from __future__ import annotations

import os
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .api import TABS, Api, ApiError  # noqa: F401  (TABS é usado por scripts de checagem)
from .store import Store

BASE = Path(__file__).resolve().parent.parent
STATE = Path(os.environ.get("ML_STATE_DIR", BASE / "state"))
SAMPLES = Path(os.environ.get("ML_SAMPLE_DIR", BASE / "sample_data"))
STATIC = BASE / "static"

store = Store(STATE, SAMPLES)
api = Api(store)
app = FastAPI(title="Crescimento Mercado Livre", docs_url="/api/docs", openapi_url="/api/openapi.json")


def _run(fn, *a, **k):
    try:
        return fn(*a, **k)
    except ApiError as e:
        raise HTTPException(e.status, e.message)


@app.get("/api/state")
def state():
    return api.state()


@app.get("/api/tab/{tab}")
def tab(tab: str, de: str | None = None, ate: str | None = None, semana: str | None = None):
    return JSONResponse(_run(api.tab, tab, de, ate, semana))


@app.post("/api/upload")
async def upload(file: UploadFile = File(...), mode: str = Form("replace")):
    return _run(api.upload, await file.read(), file.filename or "arquivo.xlsx", mode)


@app.post("/api/reset")
def reset(type: str | None = None):
    return api.reset(type)


class Scenario(BaseModel):
    de: str | None = None
    ate: str | None = None
    beta: float = 0.7
    spend_pct: float = 0.0
    incrementalidade: float | None = None
    conv_close: float = 0.0
    top_n: int = 20
    reativar: float = 0.0
    target: float = 0.0


class InvestSim(BaseModel):
    deltas: dict[str, float] = {}


@app.post("/api/investimento/simular")
def invest_sim(s: InvestSim):
    return JSONResponse(_run(api.invest_sim, s.model_dump()))


@app.post("/api/scenario")
def scenario(s: Scenario):
    return JSONResponse(_run(api.scenario, s.model_dump()))


@app.get("/api/premissas")
def get_premissas():
    return api.premissas_get()


class PremissasIn(BaseModel):
    values: dict = {}
    marcas: dict = {}
    replace: bool = False


@app.put("/api/premissas")
def put_premissas(body: PremissasIn):
    return _run(api.premissas_put, body.values, body.marcas, body.replace)


@app.get("/api/lancamentos")
def get_lancamentos():
    return api.lancamentos_get()


class LancamentosIn(BaseModel):
    itens: list = []


@app.put("/api/lancamentos")
def put_lancamentos(body: LancamentosIn):
    return _run(api.lancamentos_put, body.itens)


class CadastroIn(BaseModel):
    # parte ausente fica como está no cadastro salvo (cadastro.mescla); *_parcial altera só os itens enviados
    produtos: list | None = None
    anuncios_ean: dict | None = None
    anuncios: dict | None = None
    produtos_parcial: list | None = None
    anuncios_parcial: dict | None = None


@app.get("/api/cadastro")
def get_cadastro():
    return api.cadastro_get()


@app.put("/api/cadastro")
def put_cadastro(body: CadastroIn):
    return _run(api.cadastro_put, body.model_dump(exclude_none=True))


class OrcamentoIn(BaseModel):
    mes: str | None = None
    canais: list = []
    marcas: list = []
    meses: dict = {}
    media_informada: dict = {}
    custo_pct: dict = {}
    margem_min_pct: float | str | None = None


@app.get("/api/orcamento")
def get_orcamento(mes: str | None = None):
    return api.orcamento_get(mes)


@app.put("/api/orcamento")
def put_orcamento(body: OrcamentoIn):
    return _run(api.orcamento_put, body.model_dump())


class OfertasIn(BaseModel):
    ofertas: list = []


@app.get("/api/ofertas")
def get_ofertas():
    return api.ofertas_get()


@app.put("/api/ofertas")
def put_ofertas(body: OfertasIn):
    return _run(api.ofertas_put, body.model_dump())


@app.get("/api/avisos")
def get_avisos():
    return api.avisos()


class StatusIn(BaseModel):
    status: str
    nota: str | None = None  # ausente: a nota guardada fica


@app.put("/api/acoes/{aid:path}")
def set_acao(aid: str, body: StatusIn):
    return _run(api.acao_set, aid, body.status, body.nota)


class VinculoIn(BaseModel):
    id: str
    codigo: str  # código do ERP; "-" = não é produto do ERP; "" = desfazer


@app.put("/api/vinculos")
def set_vinculo(v: VinculoIn):
    return api.vinculo_set(v.id, v.codigo)


class AjusteIn(BaseModel):
    data: str
    camp: str
    acao: str
    detalhe: str = ""
    nota: str = ""


@app.get("/api/ajustes")
def get_ajustes():
    return api.ajustes_get()


@app.post("/api/ajustes")
def add_ajuste(a: AjusteIn):
    return _run(api.ajuste_add, a.model_dump())


@app.delete("/api/ajustes/{aid}")
def del_ajuste(aid: str):
    return api.ajuste_del(aid)


XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _file(name: str, semana: str | None = None) -> Response:
    content, fname = _run(api.export, name, semana)
    return Response(content, media_type=XLSX, headers={"Content-Disposition": f'attachment; filename="{fname}"'})


@app.get("/api/export/promocoes.xlsx")
def exp_promo():
    return _file("promocoes")


@app.get("/api/export/promocoes-conferencia.xlsx")
def exp_promo_conf():
    return _file("promocoes-conferencia")


@app.get("/api/modelo/custos.xlsx")
def modelo_custos():
    return _file("custos")


@app.get("/api/export/base-custos.xlsx")
def exp_base_custos():
    return _file("base_custos")


@app.get("/api/export/semanal.xlsx")
def exp_semanal(semana: str | None = None):
    return _file("semanal", semana)


@app.get("/api/cockpit")
def cockpit():
    return api.cockpit()


@app.post("/api/precificacao")
def preco_calc(p: dict):
    return _run(api.preco_calc, p)


@app.post("/api/custos/calcular")
def custo_calc(p: dict):
    return JSONResponse(_run(api.custo_calc, p))


@app.get("/api/custos/busca")
def custo_busca(q: str = ""):
    return JSONResponse(api.custo_busca(q))


class EloIn(BaseModel):
    id: str
    ean: str = ""


@app.put("/api/custos/elos")
def set_elo(e: EloIn):
    return _run(api.elo_set, e.id, e.ean)


@app.get("/api/precificacao/anuncios")
def preco_busca(q: str = ""):
    return api.preco_busca(q)


@app.get("/api/health")
def health():
    return dict(ok=True)


if STATIC.exists():
    if (STATIC / "assets").exists():
        app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = (STATIC / path).resolve()
        if path and f.is_file() and STATIC.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(STATIC / "index.html")
