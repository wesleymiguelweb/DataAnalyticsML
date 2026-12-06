"""Estado em memória + persistência local dos relatórios carregados."""
from __future__ import annotations

import pickle
import threading
from datetime import datetime, timezone
from pathlib import Path

from . import parsers
from .parsers import Dataset

SAMPLES = {
    "campanhas": "campanhas_por_espaco.xlsx",
    "publicacoes": "desempenho_publicacoes.xlsx",
    "publicacoes_hist": "desempenho_publicacoes_ano.xlsx",
    "conta_mes": "desempenho_produtos_mensal.xlsx",
    "conta_dia": "desempenho_produtos_diario.xlsx",
    "negocio": "evolucao_negocio.xlsx",
    "promo_modelo": "modelo_promocoes_rentabilidade.xlsx",
    "canais": "topVendas-30-11-2026-17-22.xlsx",
    "ads_anuncio": "ads_por_anuncio.xlsx",
    "vendas_pub": "vendas_por_publicidade.xlsx",
    # "custos" e "tabela_preco" não têm exemplo: são informação interna da empresa
}


def _read(content: bytes, filename: str) -> Dataset:
    ds = parsers.detect(parsers.read_sheets(content, filename), filename)
    if ds.type == "promo_modelo":
        ds.meta["template_bytes"] = content  # para devolver o arquivo no mesmo formato
    return ds



def ds_to_json(ds: Dataset) -> str:
    """Serializa um Dataset sem perda (floats saem com repr exato; bytes em base64)."""
    import base64
    import json
    import math

    df = ds.df
    rows = [[None if isinstance(v, float) and math.isnan(v) else (v.item() if hasattr(v, "item") else v) for v in r] for r in df.itertuples(index=False, name=None)]
    meta = {}
    for k, v in ds.meta.items():
        meta[k] = {"__b64__": base64.b64encode(v).decode()} if isinstance(v, (bytes, bytearray)) else v
    return json.dumps(dict(type=ds.type, columns=list(df.columns), dtypes=[str(t) for t in df.dtypes], rows=rows, meta=meta), ensure_ascii=False)


def ds_from_json(text: str) -> Dataset:
    import base64
    import json

    import pandas as pd

    d = json.loads(text)
    df = pd.DataFrame(d["rows"], columns=d["columns"])
    for c, t in zip(d["columns"], d["dtypes"]):
        if t.startswith("float"):
            df[c] = pd.to_numeric(df[c], errors="coerce").astype(float)
        elif t.startswith("int") and df[c].notna().all():
            df[c] = df[c].astype("int64")
        elif t == "bool" and df[c].notna().all():
            df[c] = df[c].astype(bool)
    meta = {k: (base64.b64decode(v["__b64__"]) if isinstance(v, dict) and "__b64__" in v else v) for k, v in d["meta"].items()}
    return Dataset(d["type"], df, meta)


class Store:
    def __init__(self, state_dir: Path, sample_dir: Path | None, sample_loader=None):
        """sample_loader(tipo) → Dataset | None substitui a leitura dos .xlsx de exemplo (a versão web usa JSON pré-processado)."""
        self.state_dir, self.sample_dir = state_dir, sample_dir
        self.sample_loader = sample_loader
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.datasets: dict[str, Dataset] = {}
        self.origin: dict[str, dict] = {}
        self.version = 0
        self.premissas = JsonFile(self.state_dir / "premissas.json", dict)
        self.ajustes = JsonFile(self.state_dir / "ajustes.json", list)
        self.acoes = JsonFile(self.state_dir / "acoes.json", dict)  # status das decisões: a fazer, feito, ignorado
        self.vinculos = JsonFile(self.state_dir / "vinculos.json", dict)  # anúncio ML → código do ERP ("-" = não é do ERP)
        self.elos = JsonFile(self.state_dir / "elos.json", dict)  # anúncio ML (número) → EAN da tabela de preço ("-" = não é da tabela)
        self.lancamentos = JsonFile(self.state_dir / "lancamentos.json", list)  # números do período informados por você (ver lancamentos.py)
        self.cadastro = JsonFile(self.state_dir / "cadastro.json", dict)
        self.ofertas = JsonFile(self.state_dir / "ofertas_ads.json", dict)  # ofertas do Mercado Ads com bônus (ver ofertas_ads.py)
        self.orcamento = JsonFile(self.state_dir / "orcamento.json", dict)  # orçamento e gasto de Ads por marca × canal (ver tab_orcamento.py)  # produtos (EAN): tipo, custo, frete, embalagem, código ERP (ver cadastro.py)
        self.load()

    # ---- carga
    def load(self) -> None:
        for t in parsers.TYPES:
            p = self.state_dir / f"{t}.pkl"
            if p.exists():
                try:
                    with p.open("rb") as f:
                        ds, org = pickle.load(f)
                    self.datasets[t], self.origin[t] = ds, org
                    continue
                except Exception:
                    p.unlink(missing_ok=True)
            self._load_sample(t)

    def _load_sample(self, t: str) -> None:
        if self.sample_loader is not None:
            ds = self.sample_loader(t)
            if ds is None:
                self.datasets.pop(t, None)
                self.origin.pop(t, None)
            else:
                self.datasets[t] = ds
                self.origin[t] = dict(origem="amostra", em=None)
            return
        f = self.sample_dir / SAMPLES[t] if (t in SAMPLES and self.sample_dir) else None
        if f is None or not f.exists():
            self.datasets.pop(t, None)
            self.origin.pop(t, None)
            return
        ds = _read(f.read_bytes(), f.name)
        self.datasets[t] = ds
        self.origin[t] = dict(origem="amostra", em=None)

    # ---- escrita
    def ingest(self, content: bytes, filename: str, mode: str = "replace") -> Dataset:
        ds = _read(content, filename)
        with self.lock:
            if mode == "merge" and (ds.type in parsers.MERGE_KEYS or ds.type in parsers.JANELA_TYPES) and ds.type in self.datasets:
                ds = parsers.merge(self.datasets[ds.type], ds)
            self.datasets[ds.type] = ds
            org = dict(origem="enviado", em=datetime.now(timezone.utc).isoformat())
            self.origin[ds.type] = org
            with (self.state_dir / f"{ds.type}.pkl").open("wb") as f:
                pickle.dump((ds, org), f)
            self.version += 1
        return ds

    def put(self, ds: Dataset, org: dict) -> None:
        """Repõe um conjunto já processado (versão web: relatório salvo fora do navegador)."""
        with self.lock:
            self.datasets[ds.type] = ds
            self.origin[ds.type] = org
            self.version += 1

    def reset(self, t: str | None = None) -> None:
        with self.lock:
            for k in ([t] if t else list(parsers.TYPES)):
                (self.state_dir / f"{k}.pkl").unlink(missing_ok=True)
                self._load_sample(k)
            self.version += 1

    def get(self, t: str) -> Dataset | None:
        return self.datasets.get(t)

    def info(self) -> list[dict]:
        out = []
        for t, label in parsers.TYPES.items():
            ds = self.datasets.get(t)
            out.append(dict(type=t, label=label, loaded=ds is not None,
                            file=ds.meta.get("file") if ds else None, de=ds.meta.get("de") if ds else None,
                            ate=ds.meta.get("ate") if ds else None, rows=len(ds.df) if ds else 0,
                            origem=(self.origin.get(t) or {}).get("origem"), em=(self.origin.get(t) or {}).get("em")))
        return out


class JsonFile:
    """Configuração do analista (premissas, diário de ajustes), gravada em JSON ao lado dos relatórios."""

    def __init__(self, path: Path, default):
        import json

        self.path, self.default, self._json = path, default, json
        self.lock = threading.RLock()
        self.version = 0
        try:
            self.data = json.loads(path.read_text("utf-8")) if path.exists() else default()
        except Exception:
            self.data = default()

    def save(self, data, bump: bool = True) -> None:
        """bump=False grava sem mudar a versão: para registro que não muda nenhum cálculo (ex.: data em que uma ação apareceu)."""
        with self.lock:
            self.data = data
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(self._json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
            tmp.replace(self.path)
            if bump:
                self.version += 1
