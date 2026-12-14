"""Ponte para a versão que roda no navegador (Pyodide).

O JavaScript chama rpc(op, args_json, blob) e recebe JSON (texto) ou bytes de arquivo.
As mesmas funções do servidor local (api.Api) fazem todo o cálculo."""
from __future__ import annotations

import json
from pathlib import Path

from . import clock
from .api import Api, ApiError
from .store import Store, ds_from_json, ds_to_json

_api: Api | None = None
_samples: dict[str, str] = {}


def init(state_dir: str, sample_json_dir: str) -> str:
    global _api
    d = Path(sample_json_dir)
    for f in d.glob("*.json"):
        _samples[f.stem] = f.read_text("utf-8")

    def loader(t: str):
        return ds_from_json(_samples[t]) if t in _samples else None

    _api = Api(Store(Path(state_dir), None, sample_loader=loader))
    return json.dumps(_api.state(), ensure_ascii=False)


def _ok(obj) -> str:
    return json.dumps(dict(status=200, json=obj), ensure_ascii=False, allow_nan=False)


def rpc(op: str, args_json: str = "{}", blob=None):
    """Devolve JSON {status, json}; arquivos vêm em json.b64."""
    a = json.loads(args_json or "{}")
    clock.definir(a.pop("_hoje", None))
    api = _api
    try:
        if op == "state":
            return _ok(api.state())
        if op == "tab":
            return _ok(api.tab(a["tab"], a.get("de"), a.get("ate"), a.get("semana")))
        if op == "cockpit":
            return _ok(api.cockpit())
        if op == "preco_calc":
            return _ok(api.preco_calc(a))
        if op == "custo_calc":
            return _ok(api.custo_calc(a))
        if op == "custo_busca":
            return _ok(api.custo_busca(a.get("q", "")))
        if op == "elo_set":
            return _ok(api.elo_set(a["id"], a.get("ean", "")))
        if op == "preco_busca":
            return _ok(api.preco_busca(a.get("q", "")))
        if op == "invest_sim":
            return _ok(api.invest_sim(a))
        if op == "scenario":
            return _ok(api.scenario(a))
        if op == "upload":
            content = bytes(blob.to_py()) if hasattr(blob, "to_py") else bytes(blob)
            r = api.upload(content, a.get("filename") or "arquivo.xlsx", a.get("mode", "replace"))
            # o conjunto resultante (já somado ao histórico, se for o caso) vai junto para ser salvo fora do navegador
            # a base de custos grava no cadastro: não há relatório para salvar (o cadastro é salvo à parte)
            r["dataset_json"] = "" if r["type"] == "base_custos" else ds_to_json(api.store.get(r["type"]))
            return _ok(r)
        if op == "reset":
            return _ok(api.reset(a.get("type")))
        if op == "premissas_get":
            return _ok(api.premissas_get())
        if op == "premissas_put":
            return _ok(api.premissas_put(a.get("values") or {}, a.get("marcas") or {}, bool(a.get("replace"))))
        if op == "lancamentos_get":
            return _ok(api.lancamentos_get())
        if op == "lancamentos_put":
            return _ok(api.lancamentos_put(a.get("itens") or []))
        if op == "orcamento_get":
            return _ok(api.orcamento_get(a.get("mes")))
        if op == "orcamento_put":
            return _ok(api.orcamento_put(a.get("dados") or {}))
        if op == "ofertas_get":
            return _ok(api.ofertas_get())
        if op == "ofertas_put":
            return _ok(api.ofertas_put(a.get("dados") or {}))
        if op == "avisos":
            return _ok(api.avisos())
        if op == "cadastro_get":
            return _ok(api.cadastro_get())
        if op == "cadastro_put":
            return _ok(api.cadastro_put(a.get("dados") or {}))
        if op == "acao_set":
            return _ok(api.acao_set(a["id"], a["status"], a.get("nota")))
        if op == "vinculo_set":
            return _ok(api.vinculo_set(a["id"], a.get("codigo", "")))
        if op == "ajustes_get":
            return _ok(api.ajustes_get())
        if op == "ajuste_add":
            return _ok(api.ajuste_add(a))
        if op == "ajuste_del":
            return _ok(api.ajuste_del(a["id"]))
        if op == "export":
            import base64

            content, name = api.export(a["name"], a.get("semana"))
            return _ok(dict(name=name, b64=base64.b64encode(content).decode()))
        # ---- persistência
        if op == "estado_json":
            return _ok(api.estado_json())
        if op == "estado_restaurar":
            api.estado_restaurar(a)
            return _ok(dict(ok=True))
        if op == "dataset_restaurar":
            ds = ds_from_json(blob if isinstance(blob, str) else str(blob))
            api.store.put(ds, dict(origem="enviado", em=a.get("em")))
            api.clear()
            return _ok(dict(ok=True, type=ds.type))
        return json.dumps(dict(status=404, json=dict(detail=f"Operação desconhecida: {op}")))
    except ApiError as e:
        return json.dumps(dict(status=e.status, json=dict(detail=e.message)), ensure_ascii=False)
    except Exception as e:  # nunca deixar um erro de Python virar tela branca
        return json.dumps(dict(status=500, json=dict(detail=f"{type(e).__name__}: {e}")), ensure_ascii=False)
