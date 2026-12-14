"""Blocos de interface devolvidos pela API. O frontend só desenha; todo número nasce aqui."""
from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd


def clean(o: Any) -> Any:
    """Converte tipos numpy/pandas em JSON puro. NaN e inf viram null."""
    if isinstance(o, dict):
        return {str(k): clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple, set)):
        return [clean(v) for v in o]
    if isinstance(o, pd.DataFrame):
        return clean(o.to_dict("records"))
    if isinstance(o, pd.Series):
        return clean(o.tolist())
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating, float)):
        x = float(o)
        return x if math.isfinite(x) else None
    if isinstance(o, np.bool_):
        return bool(o)
    if isinstance(o, np.ndarray):
        return clean(o.tolist())
    if isinstance(o, pd.Timestamp):
        return o.strftime("%Y-%m-%d")
    if o is pd.NaT:
        return None
    return o


def kpis(items: list[dict]) -> dict:
    """item: {label, value, fmt, delta?(razão, ex.: 0.12), note?, tone?}"""
    return {"type": "kpis", "items": items}


def kpi(label: str, value: Any, fmt: str = "int", note: str | None = None, delta: float | None = None,
        tone: str | None = None, spark: list | None = None, link: str | None = None, origem: dict | None = None,
        intervalo: tuple[float, float] | None = None) -> dict:
    """spark: série curta para o minigráfico do indicador; link: aba para onde o indicador leva;
    origem: de onde vem o número (ver origem.ref); intervalo: (baixo, alto) quando o número é estimado."""
    return {"label": label, "value": value, "fmt": fmt, "note": note, "delta": delta, "tone": tone, "spark": spark, "link": link,
            "origem": origem, "intervalo": list(intervalo) if intervalo else None}


def com_origem(block: dict, origem: dict | None) -> dict:
    """Anexa a origem a qualquer bloco (gráfico, tabela, texto): a tela mostra a fonte logo abaixo dele."""
    block["origem"] = origem
    return block


def chart(title: str, kind: str, data: list[dict], x: str, series: list[dict], *, note: str | None = None,
          xfmt: str = "text", refs: list[dict] | None = None, height: int = 320, stacked: bool = False,
          yfmt: str | None = None, y2fmt: str | None = None, colorKey: str | None = None) -> dict:
    """kind: bar | hbar | line | combo | scatter | area.
    series: [{key,label,fmt,kind?('bar'|'line'),axis?('left'|'right'),color?}]"""
    return {"type": "chart", "title": title, "kind": kind, "data": data, "x": x, "series": series, "note": note,
            "xfmt": xfmt, "refs": refs or [], "height": height, "stacked": stacked, "yfmt": yfmt, "y2fmt": y2fmt,
            "colorKey": colorKey}


def table(title: str | None, columns: list[dict], rows: list[dict], *, note: str | None = None,
          page_size: int = 15, sort: str | None = None, desc: bool = True) -> dict:
    """columns: [{key,label,fmt?('brl','int','pct','x','num','text','tag'),align?}]"""
    return {"type": "table", "title": title, "columns": columns, "rows": rows, "note": note,
            "pageSize": page_size, "sort": sort, "desc": desc}


def text(body: str, tone: str = "info", title: str | None = None) -> dict:
    """tone: info | warn | alto | ok"""
    return {"type": "text", "tone": tone, "title": title, "body": body}


def explica(title: str, aconteceu: str, importa: str, fazer: list[str] | str, tone: str = "info") -> dict:
    """Explicação em três partes, para ler de cima para baixo: o que aconteceu (com os números), por que importa e o que fazer.
    tone: info | warn | alto | ok"""
    return {"type": "explain", "tone": tone, "title": title, "aconteceu": aconteceu, "importa": importa,
            "fazer": [fazer] if isinstance(fazer, str) else list(fazer)}


def heatmap(title: str, rows: list[str], cols: list[str], values: list[list[float | None]], *, fmt: str = "num",
            diverging: bool = False, note: str | None = None) -> dict:
    return {"type": "heatmap", "title": title, "rows": rows, "cols": cols, "values": values, "fmt": fmt,
            "diverging": diverging, "note": note}


def section(sid: str, title: str, subtitle: str | None, blocks: list[dict]) -> dict:
    return {"id": sid, "title": title, "subtitle": subtitle, "blocks": blocks}


def col(key: str, label: str, fmt: str = "text", align: str | None = None, prio: int | None = None) -> dict:
    """prio: em tela estreita, a ordem em que a coluna fica visível (1 = fica junto com as duas primeiras; 3 = sai primeiro)."""
    d = {"key": key, "label": label, "fmt": fmt, "align": align}
    if prio is not None:
        d["prio"] = prio
    return d


# ---- formatação pt-BR para textos montados no servidor
def n(x: float | None, d: int = 0) -> str:
    if x is None or (isinstance(x, float) and not math.isfinite(x)):
        return "—"
    s = f"{x:,.{d}f}"
    return s.replace(",", "§").replace(".", ",").replace("§", ".")


def brl(x: float | None, d: int = 0) -> str:
    return "R$\u00a0" + n(x, d)


def pc(x: float | None, d: int = 1, sign: bool = False) -> str:
    if x is None:
        return "—"
    s = n(x * 100, d) + "%"
    return ("+" + s if x > 0 else s.replace("-", "−")) if sign else s


def xx(x: float | None, d: int = 1) -> str:
    return n(x, d) + "x"
