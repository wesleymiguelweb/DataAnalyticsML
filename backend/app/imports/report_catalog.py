"""Reconhece exportações do Mercado Livre que o app ainda não publica e diz o que fazer com cada uma.

Sem isto, todo arquivo fora dos quatro importados virava o mesmo "não reconhecido" — e o vendedor não sabia se
tinha exportado o relatório errado ou se o app só não usa aquele. Só nomes de abas e rótulos de cabeçalho são
lidos aqui; nenhum valor de linha.
"""

from __future__ import annotations

import io
import re
import unicodedata
from typing import Any

from openpyxl import load_workbook

NOT_NEEDED = "nao_precisa"
NOT_YET = "ainda_nao"


def _key(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", re.sub(r"\(.*?\)", " ", text)).strip()


KNOWN: tuple[dict[str, Any], ...] = (
    {
        "id": "ml_listing_performance",
        "label": "Desempenho de publicações (visitas e vendas por anúncio)",
        "status": NOT_YET,
        "header": {"id do anuncio", "qualidade do anuncio", "visitas unicas"},
        "message": "Relatório reconhecido, mas ainda não é publicado: visitas e conversão por anúncio entram numa "
                   "próxima versão. Hoje a conversão da conta vem do relatório Desempenho dos produtos.",
    },
    {
        "id": "ml_business_evolution",
        "label": "Evolução do negócio (mês a mês)",
        "status": NOT_NEEDED,
        "header": {"taxa de recompra", "novos compradores"},
        "message": "Não precisa importar: vendas, cancelamentos e ticket saem do relatório de Vendas, e visitas do "
                   "relatório Desempenho dos produtos, com mais detalhe.",
    },
    {
        "id": "ml_proactive_recommendations",
        "label": "Recomendações proativas (promoções sugeridas pelo Mercado Livre)",
        "status": NOT_YET,
        "sheet_prefix": "promocoes com base",
        "message": "Relatório reconhecido, mas o app ainda não lê as promoções sugeridas. Nada foi publicado.",
    },
    {
        "id": "ml_ads_sales",
        "label": "Relatório de vendas do Mercado Ads (anúncio patrocinado × anúncio vendido)",
        "status": NOT_YET,
        "header": {"titulo do anuncio patrocinado", "titulo do anuncio vendido"},
        "message": "Relatório reconhecido, mas ainda não é publicado (venda direta × indireta por anúncio). Para Ads, "
                   "use o relatório de Anúncios patrocinados por anúncio e o de Campanhas.",
    },
)


def identify(content: bytes, file_name: str) -> dict[str, Any] | None:
    """Rótulo e orientação para um relatório conhecido que não é importado; None se for desconhecido."""
    if not file_name.lower().endswith((".xlsx", ".xlsm")):
        return None
    try:
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except Exception:  # noqa: BLE001 - arquivo ilegível como XLSX não é relatório conhecido
        return None
    try:
        sheets = [_key(ws.title) for ws in workbook.worksheets]
        headers: list[set[str]] = []
        for ws in workbook.worksheets[:6]:
            for row in ws.iter_rows(max_row=15, values_only=True):
                keys = {_key(v) for v in row or () if isinstance(v, str) and v.strip()}
                if len(keys) >= 3:
                    headers.append(keys)
        for item in KNOWN:
            prefix = item.get("sheet_prefix")
            if prefix and any(s.startswith(prefix) for s in sheets):
                return _result(item)
            wanted = item.get("header")
            if wanted and any(wanted <= keys for keys in headers):
                return _result(item)
        return None
    finally:
        workbook.close()


def _result(item: dict[str, Any]) -> dict[str, Any]:
    return {"id": item["id"], "label": item["label"], "status": item["status"], "message": item["message"]}


SUPPORTED = (
    {"label": "Vendas (Vendas › Exportar)", "kind": "ml_sales"},
    {"label": "Anúncios patrocinados por anúncio (Mercado Ads › Relatórios)", "kind": "ml_ads"},
    {"label": "Campanhas por espaço (Mercado Ads › Relatórios › Campanhas)", "kind": "ml_campaigns"},
    {"label": "Desempenho dos produtos, por dia ou por mês (Métricas › Exportar)", "kind": "ml_traffic"},
)
