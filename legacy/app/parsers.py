"""Leitura e normalização dos relatórios exportados do Mercado Livre.

Cada leitor devolve um `Dataset` com um DataFrame limpo e metadados de auditoria:
`raw_totals` (somas feitas direto nas células brutas, em passada independente do DataFrame)
e `report_totals` (a linha de totais do próprio relatório, quando existe e é confiável).
"""
from __future__ import annotations

from functools import lru_cache

import csv
import io
import math
import re
import html
import unicodedata
from dataclasses import dataclass, field
from typing import Any, Iterable

import pandas as pd

TYPES = {
    "campanhas": "Campanhas por espaço de publicidade",
    "publicacoes": "Desempenho das publicações (período recente)",
    "publicacoes_hist": "Desempenho das publicações (período longo)",
    "conta_mes": "Desempenho dos produtos, mês a mês",
    "conta_dia": "Desempenho dos produtos, dia a dia",
    "negocio": "Evolução do negócio (compradores)",
    "promo_modelo": "Modelo da Central de Promoções (rentabilidade)",
    "custos": "Custos e margens por anúncio (arquivo interno)",
    "tabela_preco": "Tabela de preço do fornecedor (custo por código do produto)",
    "canais": "Estoque e vendas por produto (ERP / outros canais)",
    "pedidos": "Pedidos de todos os canais, com estoque (ERP)",
    "vendas_ml": "Vendas do Mercado Livre (tarifa, envio e líquido por venda)",
    "ads_anuncio": "Anúncios patrocinados: investimento e retorno por anúncio",
    "vendas_pub": "Vendas por publicidade: anúncio patrocinado × anúncio vendido",
}
# Publicações com período acima disso entram como histórico longo; o recente fica para diagnóstico.
PUB_HIST_DIAS = 62

MESES = {
    "jan": 1, "janeiro": 1, "ene": 1, "enero": 1, "fev": 2, "fevereiro": 2, "feb": 2, "febrero": 2,
    "mar": 3, "marco": 3, "marzo": 3, "abr": 4, "abril": 4, "mai": 5, "maio": 5, "may": 5, "mayo": 5,
    "jun": 6, "junho": 6, "junio": 6, "jul": 7, "julho": 7, "julio": 7, "ago": 8, "agosto": 8,
    "set": 9, "setembro": 9, "sep": 9, "sept": 9, "septiembre": 9, "out": 10, "outubro": 10,
    "oct": 10, "octubre": 10, "nov": 11, "novembro": 11, "noviembre": 11, "dez": 12,
    "dezembro": 12, "dic": 12, "diciembre": 12,
}


class ParseError(ValueError):
    pass


@dataclass
class Dataset:
    type: str
    df: pd.DataFrame
    meta: dict[str, Any] = field(default_factory=dict)


# ---------------------------------------------------------------- utilidades
@lru_cache(maxsize=200_000)
def _key(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", s).strip()


def key(v: Any) -> str:
    """Texto sem acento, minúsculo e com espaços simples. Os mesmos títulos aparecem milhares de vezes nos relatórios: o resultado é guardado."""
    return _key("" if v is None else str(v))


def num(v: Any) -> float:
    """Converte célula do Mercado Livre em número. '1.643', 'R$ 1.643', '33,3%', 7122.76."""
    if v is None or v == "":
        return 0.0
    if isinstance(v, bool):
        return 0.0
    if isinstance(v, (int, float)):
        return float(v) if math.isfinite(v) else 0.0
    s = re.sub(r"R\$|\s|%| ", "", str(v))
    if not s or s == "-":
        return 0.0
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"-?\d{1,3}(\.\d{3})+", s):
        s = s.replace(".", "")
    try:
        x = float(s)
    except ValueError:
        return 0.0
    return x if math.isfinite(x) else 0.0


def parse_date(v: Any) -> str | None:
    if v is None or v == "":
        return None
    if hasattr(v, "strftime"):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, (int, float)) and 20000 < v < 80000:
        return (pd.Timestamp("1899-12-30") + pd.Timedelta(days=int(round(v)))).strftime("%Y-%m-%d")
    s = key(v)
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", s)
    if m:
        return f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}"
    m = re.match(r"^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$", s)
    if m:
        y = 2000 + int(m[3]) if len(m[3]) == 2 else int(m[3])
        return f"{y}-{int(m[2]):02d}-{int(m[1]):02d}"
    m = re.match(r"^(\d{1,2})[- ](?:de )?([a-z]+)\.?[- ](?:de )?(\d{2,4})$", s)
    if m and m[2] in MESES:
        y = 2000 + int(m[3]) if len(m[3]) == 2 else int(m[3])
        return f"{y}-{MESES[m[2]]:02d}-{int(m[1]):02d}"
    return None


def period_from_text(txt: str) -> tuple[str, str] | None:
    s = key(txt)
    out = []
    for m in re.finditer(r"(\d{1,2}) de ([a-z]+) de (\d{4})", s):
        if m[2] in MESES:
            out.append(f"{m[3]}-{MESES[m[2]]:02d}-{int(m[1]):02d}")
    return (out[0], out[1]) if len(out) >= 2 else None


def period_from_text_loose(txt: str) -> tuple[str, str] | None:
    """Cabeçalho sem “de” (“28 agosto 2026 - 26 novembro 2026”), como o do relatório de campanhas."""
    s = key(txt)
    out = []
    for m in re.finditer(r"(\d{1,2}) (?:de )?([a-z]+) (?:de )?(\d{4})", s):
        if m[2] in MESES:
            out.append(f"{m[3]}-{MESES[m[2]]:02d}-{int(m[1]):02d}")
    return (out[0], out[1]) if len(out) >= 2 else None


def period_from_filename(name: str) -> tuple[str, str] | None:
    m = re.search(r"(\d{4})_(\d{2})_(\d{2})-(\d{4})_(\d{2})_(\d{2})", name or "")
    return (f"{m[1]}-{m[2]}-{m[3]}", f"{m[4]}-{m[5]}-{m[6]}") if m else None


# ---------------------------------------------------------------- leitura de arquivo
Sheets = list[tuple[str, list[list[Any]]]]


def read_sheets(content: bytes, filename: str) -> Sheets:
    name = filename.lower()
    if name.endswith((".xlsx", ".xlsm")):
        from openpyxl import load_workbook

        # read_only=False: o 'dimension' de alguns relatórios do ML está errado e truncaria a leitura.
        wb = load_workbook(io.BytesIO(content), data_only=True, read_only=False)
        out: Sheets = []
        for ws in wb.worksheets:
            rows = [list(r) for r in ws.iter_rows(values_only=True)]
            out.append((ws.title, rows))
        return out
    if name.endswith(".xls"):
        df = pd.read_excel(io.BytesIO(content), sheet_name=None, header=None, dtype=object)
        return [(k, v.where(v.notna(), None).values.tolist()) for k, v in df.items()]
    if name.endswith((".csv", ".txt")):
        for enc in ("utf-8-sig", "latin-1"):
            try:
                text = content.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        try:
            dialect = csv.Sniffer().sniff(text[:4096], delimiters=";,\t")
        except csv.Error:
            dialect = csv.excel
        return [("csv", [list(r) for r in csv.reader(io.StringIO(text), dialect)])]
    raise ParseError("Formato não suportado. Envie .xlsx, .xls ou .csv exportado do Mercado Livre.")


def _find_header(rows: list[list[Any]], test) -> int:
    for i, r in enumerate(rows[:40]):
        if r and test([key(c) for c in r]):
            return i
    return -1


def _cols(header: list[Any]):
    ks = [key(h) for h in header]

    def find(*alts: str) -> int:
        for a in alts:
            t = key(a)
            if t in ks:
                return ks.index(t)
        for a in alts:
            t = key(a)
            for i, k in enumerate(ks):
                if k.startswith(t):
                    return i
        return -1

    return find


def _text(rows: list[list[Any]], upto: int) -> str:
    return " \n ".join(" ".join(str(c) for c in r if c not in (None, "")) for r in rows[:upto])


def _cell(r: list[Any], i: int) -> Any:
    return r[i] if 0 <= i < len(r) else None


# ---------------------------------------------------------------- detecção
def detect(sheets: Sheets, filename: str) -> Dataset:
    for _, rows in sheets:
        h = _find_header(rows, lambda ks: "tarifa de venda e impostos (brl)" in ks and "total (brl)" in ks and any(k.endswith("de venda") and k.startswith("n") for k in ks))
        if h >= 0:
            return parse_vendas_ml(rows, h, filename)
        h = _find_header(rows, lambda ks: any(k.startswith("varejo pretendido") for k in ks) and any(k.startswith("ean") for k in ks))
        if h >= 0:
            return parse_tabela_preco(rows, h, filename)
        h = _find_header(rows, lambda ks: "numero do anuncio vendido" in ks and any(k.startswith("vendas por") for k in ks))
        if h >= 0:
            return parse_vendas_pub(rows, h, filename)
        h = _find_header(rows, lambda ks: "codigo do anuncio" in ks and "campanha" in ks and any(k.startswith("investimento") for k in ks))
        if h >= 0:
            return parse_ads_anuncio(rows, h, filename)
        h = _find_header(rows, lambda ks: "item_id" in ks and "seller_amount" in ks)
        if h >= 0:
            return parse_promo_modelo(rows, h, filename)
        h = _find_header(rows, lambda ks: any(k in ("id do anuncio", "item_id", "id", "sku") for k in ks)
                         and any(k.startswith(("custo", "margem")) for k in ks) and not any(k.startswith("visitas") for k in ks))
        if h >= 0:
            return parse_custos(rows, h, filename)
        h = _find_header(rows, lambda ks: "pedido" in ks and "ean" in ks and "canal" in ks and any(k.startswith("estoque") for k in ks))
        if h >= 0:
            return parse_pedidos(rows, h, filename)
        h = _find_header(rows, lambda ks: any(k.startswith("estoque") for k in ks) and any(k in ("codigo", "sku", "cod", "codigo do produto") for k in ks)
                         and any(k.startswith(("descricao", "produto", "nome")) for k in ks))
        if h >= 0:
            return parse_canais(rows, h, filename)
        h = _find_header(rows, lambda ks: ks and ks[0] == "mes" and "novos compradores" in ks)
        if h >= 0:
            return parse_negocio(sheets, rows, h, filename)
        h = _find_header(rows, lambda ks: "nome" in ks and any(k.startswith("roas objetivo") for k in ks)
                         and any(k.startswith("investimento") for k in ks))
        if h >= 0:
            # o período do relatório (“Data de criação … - …”) fica na aba de ajuda, a primeira do arquivo
            return parse_campanhas(rows, h, filename, pre=_text(sheets[0][1], 40) if sheets else "")
        h = _find_header(rows, lambda ks: "id do anuncio" in ks and any(k.startswith("visitas") for k in ks))
        if h >= 0:
            return parse_publicacoes(rows, h, filename)
        h = _find_header(rows, lambda ks: ks and ks[0] in ("mes", "data")
                         and any(k.startswith("visitas unicas") for k in ks)
                         and any(k.startswith("vendas brutas") for k in ks))
        if h >= 0:
            return parse_conta(rows, h, filename)
    raise ParseError(
        "Não reconheci o arquivo. Use um destes relatórios do Mercado Livre: desempenho dos produtos "
        "(mês ou dia), desempenho das publicações, campanhas por espaço de publicidade, anúncios patrocinados "
        "ou vendas por publicidade."
    )


def parse_campanhas(rows, h, filename, pre: str = "") -> Dataset:
    f = _cols(rows[h])
    ix = dict(nome=f("nome"), status=f("status"), orc=f("orcamento"), obj=f("roas objetivo"),
              pagina=f("pagina do espaco"), espaco=f("espaco de publicidade"), de=f("desde"), ate=f("ate"),
              imp=f("impressoes"), cli=f("cliques"), vendas=f("vendas por publicidade", "vendas"),
              inv=f("investimento"), rec=f("receita"))
    data, raw_named = [], []
    for r in rows[h + 1:]:
        if not r:
            continue
        nome = _cell(r, ix["nome"])
        if nome is None or str(nome).strip() == "":
            continue
        raw_named.append(r)
        de = parse_date(_cell(r, ix["de"]))
        if not de:
            continue
        ate = parse_date(_cell(r, ix["ate"])) or de
        data.append(dict(
            camp=str(nome).strip(), status=str(_cell(r, ix["status"]) or "").strip(),
            orc=num(_cell(r, ix["orc"])), obj=num(_cell(r, ix["obj"])),
            pagina=str(_cell(r, ix["pagina"]) or "—").strip(), espaco=str(_cell(r, ix["espaco"]) or "—").strip(),
            de=de, ate=ate, imp=num(_cell(r, ix["imp"])), cli=num(_cell(r, ix["cli"])),
            vendas=num(_cell(r, ix["vendas"])), inv=num(_cell(r, ix["inv"])), rec=num(_cell(r, ix["rec"]))))
    df = pd.DataFrame(data)
    if df.empty:
        raise ParseError("O relatório de campanhas foi reconhecido, mas não tem linhas de dados.")
    raw = {k: math.fsum(num(_cell(r, ix[k])) for r in raw_named) for k in ("inv", "rec", "vendas", "cli", "imp")}
    raw["linhas"] = len(raw_named)
    # o relatório traz a semana inteira, mas os dados só vão até a data de criação do arquivo: a última semana fica com os dias que existem
    fim = (period_from_text_loose(pre or _text(rows, h)) or (None, None))[1]
    parcial = False
    if fim:
        parcial = bool((df.ate > fim).any())
        df["ate"] = df.ate.where(df.ate <= fim, fim)
    meta = dict(file=filename, de=df.de.min(), ate=df.ate.max(), raw_totals=raw, report_totals=None, dados_ate=fim, parcial=parcial)
    return Dataset("campanhas", df, meta)


def idn(v: Any) -> str:
    """Número do anúncio sem o prefixo do país (MLB5892761182 → 5892761182): é a chave comum entre o Mercado Ads e o relatório de publicações."""
    return re.sub(r"\D", "", str(v or ""))


def _janela(rows, ix) -> tuple[str | None, str | None]:
    de = [parse_date(_cell(r, ix["de"])) for r in rows]
    ate = [parse_date(_cell(r, ix["ate"])) for r in rows]
    de, ate = [d for d in de if d], [a for a in ate if a]
    return (min(de), max(ate)) if de and ate else (None, None)


def parse_ads_anuncio(rows, h, filename) -> Dataset:
    """Relatório “Anúncios patrocinados” do Mercado Ads: uma linha por campanha × anúncio, com diretas e indiretas."""
    f = _cols(rows[h])
    ix = dict(de=f("desde"), ate=f("ate"), camp=f("campanha"), titulo=f("titulo do anuncio patrocinado", "titulo"), id=f("codigo do anuncio"),
              status=f("status"), imp=f("impressoes"), cli=f("cliques"), rec=f("receita ("), inv=f("investimento"), vd=f("vendas diretas"),
              vi=f("vendas indiretas"), vendas=f("vendas por publicidade"), rec_d=f("receita por vendas diretas"), rec_i=f("receita por vendas indiretas"))
    if ix["rec"] < 0:
        ix["rec"] = f("receita")
    data, raw_rows = [], []
    for r in rows[h + 1:]:
        if not r:
            continue
        i = _cell(r, ix["id"])
        if i is None or str(i).strip() == "":
            continue
        raw_rows.append(r)
        de = parse_date(_cell(r, ix["de"]))
        if not de:
            continue
        data.append(dict(
            camp=str(_cell(r, ix["camp"]) or "—").strip(), id=str(i).strip(), idn=idn(i), titulo=str(_cell(r, ix["titulo"]) or "").strip(),
            status=str(_cell(r, ix["status"]) or "").strip(), de=de, ate=parse_date(_cell(r, ix["ate"])) or de,
            imp=num(_cell(r, ix["imp"])), cli=num(_cell(r, ix["cli"])), inv=num(_cell(r, ix["inv"])), rec=num(_cell(r, ix["rec"])),
            vd=num(_cell(r, ix["vd"])), vi=num(_cell(r, ix["vi"])), vendas=num(_cell(r, ix["vendas"])),
            rec_d=num(_cell(r, ix["rec_d"])), rec_i=num(_cell(r, ix["rec_i"]))))
    df = pd.DataFrame(data)
    if df.empty:
        raise ParseError("O relatório de anúncios patrocinados foi reconhecido, mas não tem linhas de dados.")
    keys = ("imp", "cli", "inv", "rec", "vd", "vi", "vendas", "rec_d", "rec_i")
    raw = {k: math.fsum(num(_cell(r, ix[k])) for r in raw_rows) for k in keys}
    raw["linhas"] = len(raw_rows)
    de, ate = df.de.min(), df.ate.max()
    return Dataset("ads_anuncio", df, dict(file=filename, de=de, ate=ate, raw_totals=raw, report_totals=None))


def parse_vendas_pub(rows, h, filename) -> Dataset:
    """Relatório “Vendas por publicidade”: para cada anúncio patrocinado, o que foi vendido (o próprio anúncio = venda direta; outro = assistida)."""
    f = _cols(rows[h])
    ix = dict(de=f("desde"), ate=f("ate"), camp=f("campanha"), t_pat=f("titulo do anuncio patrocinado"), id_pat=f("numero do anuncio patrocinado"),
              status=f("status do anuncio patrocinado"), t_ven=f("titulo do anuncio vendido"), id_ven=f("numero do anuncio vendido"),
              vendas=f("vendas por publicidade"), rec=f("receita"))
    data, raw_rows = [], []
    for r in rows[h + 1:]:
        if not r:
            continue
        a, b = _cell(r, ix["id_pat"]), _cell(r, ix["id_ven"])
        if a is None or b is None or str(a).strip() == "":
            continue
        raw_rows.append(r)
        de = parse_date(_cell(r, ix["de"]))
        if not de:
            continue
        data.append(dict(
            camp=str(_cell(r, ix["camp"]) or "—").strip(), id_pat=str(a).strip(), idn_pat=idn(a), t_pat=str(_cell(r, ix["t_pat"]) or "").strip(),
            status=str(_cell(r, ix["status"]) or "").strip(), id_ven=str(b).strip(), idn_ven=idn(b), t_ven=str(_cell(r, ix["t_ven"]) or "").strip(),
            de=de, ate=parse_date(_cell(r, ix["ate"])) or de, vendas=num(_cell(r, ix["vendas"])), rec=num(_cell(r, ix["rec"]))))
    df = pd.DataFrame(data)
    if df.empty:
        raise ParseError("O relatório de vendas por publicidade foi reconhecido, mas não tem linhas de dados.")
    df["direta"] = df.idn_pat == df.idn_ven
    raw = {k: math.fsum(num(_cell(r, ix[k])) for r in raw_rows) for k in ("vendas", "rec")}
    raw["linhas"] = len(raw_rows)
    return Dataset("vendas_pub", df, dict(file=filename, de=df.de.min(), ate=df.ate.max(), raw_totals=raw, report_totals=None))


def parse_publicacoes(rows, h, filename) -> Dataset:
    f = _cols(rows[h])
    ix = dict(id=f("id do anuncio"), titulo=f("anuncio"), status=f("status atual", "status"),
              variacao=f("variacao"), sku=f("sku"), qual=f("qualidade do anuncio"),
              exp=f("experiencia de compra"), vis=f("visitas unicas", "visitas"),
              vendas=f("quantidade de vendas"), comp=f("compradores unicos"), uni=f("unidades vendidas"),
              rec=f("vendas brutas"), op=f("total de opinioes"), ruins=f("opinioes ruins"),
              boas=f("opinioes boas"))
    data, raw_rows = [], []
    for r in rows[h + 1:]:
        if not r:
            continue
        i = _cell(r, ix["id"])
        if i is None or str(i).strip() == "" or key(i).startswith("valores totais"):
            continue
        raw_rows.append(r)
        data.append(dict(
            id=str(i).strip(), titulo=str(_cell(r, ix["titulo"]) or "").strip(),
            status=str(_cell(r, ix["status"]) or "").strip(), variacao=str(_cell(r, ix["variacao"]) or "").strip(),
            sku=codigo_txt(_cell(r, ix["sku"])),
            qual=str(_cell(r, ix["qual"]) or "Sem calcular").strip() or "Sem calcular",
            exp=str(_cell(r, ix["exp"]) or "Sem calcular").strip() or "Sem calcular",
            vis=num(_cell(r, ix["vis"])), vendas=num(_cell(r, ix["vendas"])), comp=num(_cell(r, ix["comp"])),
            uni=num(_cell(r, ix["uni"])), rec=num(_cell(r, ix["rec"])), op=num(_cell(r, ix["op"])),
            ruins=num(_cell(r, ix["ruins"])), boas=num(_cell(r, ix["boas"]))))
    df = pd.DataFrame(data)
    if df.empty:
        raise ParseError("O relatório de publicações foi reconhecido, mas não tem linhas de dados.")
    # Mesmo ID com métricas diferentes são variações do anúncio (legítimas, somam). Só a linha idêntica a outra é repetição do arquivo.
    dup = df.duplicated()
    repetidas = int(dup.sum())
    removidas_tot = {k: math.fsum(df.loc[dup, k]) for k in ("vis", "vendas", "uni", "rec", "op", "ruins", "boas")} if repetidas else {}
    df = df.drop_duplicates().reset_index(drop=True)
    per = period_from_text(_text(rows, h)) or period_from_filename(filename) or (None, None)
    raw = {k: math.fsum(num(_cell(r, ix[k])) for r in raw_rows) for k in ("vis", "vendas", "uni", "rec", "op", "ruins")}
    raw["linhas"] = len(raw_rows)
    meta = dict(file=filename, de=per[0], ate=per[1], raw_totals=raw, report_totals=None, linhas_identicas_removidas=repetidas, removidas_totais=removidas_tot)
    t = "publicacoes"
    if per[0] and per[1] and (pd.Timestamp(per[1]) - pd.Timestamp(per[0])).days + 1 > PUB_HIST_DIAS:
        t = "publicacoes_hist"
    return Dataset(t, df, meta)


def parse_conta(rows, h, filename) -> Dataset:
    head = rows[h]
    f = _cols(head)
    gran = "mes" if key(head[0]) == "mes" else "dia"
    per = period_from_text(_text(rows, h)) or period_from_filename(filename) or (None, None)
    year = int(per[0][:4]) if per[0] else pd.Timestamp.today().year
    ix = dict(vis=f("visitas unicas"), vis_tot=f("total de visitas"), curtir=f("curtir"),
              int_uni=f("visitas unicas com intencao"), int_qtd=f("quantidade de intencoes"),
              int_valor=f("valor bruto de intencao"), vendas=f("quantidade de vendas"),
              comp=f("compradores unicos"), uni=f("unidades vendidas"), rec=f("vendas brutas"))
    out, last_m, totals_row = [], 0, None
    for r in rows[h + 1:]:
        if not r or r[0] in (None, ""):
            continue
        lab = key(r[0])
        if lab.startswith("valores totais") or lab.startswith("total"):
            totals_row = r
            continue
        if gran == "mes":
            m = MESES.get(lab) or MESES.get(lab[:3])
            if not m:
                continue
            if m < last_m:
                year += 1
            last_m = m
            k = f"{year}-{m:02d}"
        else:
            k = parse_date(r[0])
            if not k:
                continue
        row = {c: num(_cell(r, i)) if i >= 0 else 0.0 for c, i in ix.items()}
        row["k"] = k
        out.append(row)
    df = pd.DataFrame(out)
    if df.empty:
        raise ParseError("O relatório de conta foi reconhecido, mas não tem linhas de dados.")
    df = df.sort_values("k").reset_index(drop=True)
    # meses futuros zerados não entram na análise
    df = df[(df.vis != 0) | (df.vendas != 0) | (df.rec != 0)].reset_index(drop=True)
    raw = {c: math.fsum(num(_cell(r, i)) for r in rows[h + 1:] if r and r[0] not in (None, "")
                        and not key(r[0]).startswith(("valores totais", "total")))
           for c, i in ix.items() if c in ("vis", "vendas", "rec", "uni", "comp")}
    report = None
    if totals_row is not None:
        report = {c: num(_cell(totals_row, ix[c])) for c in ("vis", "vendas", "rec", "uni", "comp")}
        # Em alguns exportes diários a linha de totais vem corrompida (todas as colunas = nº de linhas).
        vals = [report[c] for c in ("vis", "vendas", "rec")]
        if len(set(vals)) == 1:
            report = None
    t = "conta_mes" if gran == "mes" else "conta_dia"
    meta = dict(file=filename, de=per[0] or df.k.iloc[0], ate=per[1] or df.k.iloc[-1],
                raw_totals=raw, report_totals=report)
    return Dataset(t, df, meta)


# ---------------------------------------------------------------- junção de históricos
MERGE_KEYS = {
    "campanhas": ["camp", "pagina", "espaco", "de"],
    "conta_mes": ["k"],
    "conta_dia": ["k"],
}


JANELA_TYPES = {"ads_anuncio", "vendas_pub"}  # relatórios de período livre: cada envio cobre uma janela


def merge(old: Dataset, new: Dataset) -> Dataset:
    """Junta histórico: a linha do arquivo novo substitui a de mesma chave; o resto é mantido."""
    if new.type in JANELA_TYPES and old is not None:
        # janelas que se sobrepõem à nova são substituídas; as anteriores ficam, para comparar mês com mês
        de, ate = new.meta.get("de"), new.meta.get("ate")
        keep = old.df[(old.df.ate < de) | (old.df.de > ate)]
        df = pd.concat([keep, new.df], ignore_index=True)
        meta = dict(file=f"{old.meta.get('file')} + {new.meta.get('file')}" if len(keep) else new.meta.get("file"),
                    de=df.de.min(), ate=df.ate.max(), raw_totals=new.meta.get("raw_totals"), report_totals=None, merged=bool(len(keep)))
        return Dataset(new.type, df, meta)
    keys = MERGE_KEYS.get(new.type)
    if not keys or old is None:
        return new
    # O Off-site vem em duas linhas com a mesma chave (uma com cliques, outra só com vendas): a ordem dentro da chave faz parte dela.
    a, b = old.df.copy(), new.df.copy()
    a["_n"], b["_n"] = a.groupby(keys).cumcount(), b.groupby(keys).cumcount()
    df = pd.concat([a, b], ignore_index=True).drop_duplicates(subset=keys + ["_n"], keep="last").drop(columns="_n")
    sort = ["de", "camp"] if new.type == "campanhas" else ["k"]
    df = df.sort_values(sort).reset_index(drop=True)
    des = [d for d in (old.meta.get("de"), new.meta.get("de")) if d]
    ats = [d for d in (old.meta.get("ate"), new.meta.get("ate")) if d]
    raw = {c: math.fsum(df[c]) for c in (old.meta.get("raw_totals") or {}) if c in df.columns}
    meta = dict(file=f"{old.meta.get('file')} + {new.meta.get('file')}", de=min(des), ate=max(ats),
                raw_totals=raw, report_totals=None, merged=True)
    return Dataset(new.type, df, meta)


# ---------------------------------------------------------------- evolução do negócio
def _band_rows(rows: list[list[Any]], first: str) -> list[list[Any]]:
    h = _find_header(rows, lambda ks: ks and ks[0].startswith(first))
    if h < 0:
        return []
    out = []
    for r in rows[h + 1:]:
        if not r or r[0] in (None, "") or isinstance(r[0], (int, float)):
            continue
        out.append(r)
    return out


def parse_negocio(sheets: Sheets, rows, h, filename) -> Dataset:
    f = _cols(rows[h])
    ix = dict(vis=f("visitas"), comp=f("compradores unicos"), novos=f("novos compradores"), exist=f("compradores existentes"),
              recompra=f("taxa de recompra"), vendas=f("quantidade de vendas"), uni=f("unidades vendidas"), rec=f("vendas brutas"),
              canc_n=f("quantidade de vendas canceladas"), canc_v=f("valor de vendas canceladas"),
              dev_n=f("quantidade de vendas devolvidas"), dev_v=f("valor de vendas devolvidas"))
    per = period_from_text(_text(rows, h)) or period_from_filename(filename) or (None, None)
    year = int(per[0][:4]) if per[0] else pd.Timestamp.today().year
    out, last_m, month_rows, totals = [], 0, [], None
    for r in rows[h + 1:]:
        if not r:
            continue
        lab = key(r[0])
        m = MESES.get(lab) or MESES.get(lab[:3]) if lab else None
        if not m:
            if out and totals is None and any(isinstance(c, (int, float)) and c for c in r):
                totals = r
            continue
        if m < last_m:
            year += 1
        last_m = m
        row = {c: num(_cell(r, i)) if i >= 0 else 0.0 for c, i in ix.items()}
        if not (row["vis"] or row["vendas"] or row["rec"]):
            continue
        row["k"] = f"{year}-{m:02d}"
        out.append(row)
        month_rows.append(r)
    df = pd.DataFrame(out)
    if df.empty:
        raise ParseError("O relatório de evolução do negócio foi reconhecido, mas não tem meses com dados.")
    raw = {c: math.fsum(num(_cell(r, ix[c])) for r in month_rows) for c in ("vis", "comp", "vendas", "uni", "rec")}
    report = None
    if totals is not None:
        # a linha de totais vem sem rótulo: os valores podem estar deslocados uma coluna à esquerda
        vals = [num(c) for c in totals if isinstance(c, (int, float))]
        if len(vals) >= 9:
            report = dict(vis=vals[0], comp=vals[1], vendas=vals[6], uni=vals[7], rec=vals[8])
    faixas, tipos = [], []
    for name, srows in sheets:
        kname = key(name)
        if "faixa" in kname:
            for r in _band_rows(srows, "faixa de preco"):
                faixas.append(dict(faixa=str(r[0]).strip(), comp=num(_cell(r, 1)), share_comp=num(_cell(r, 2)) / 100, rec=num(_cell(r, 3))))
        if "tipo de comprador" in kname:
            for r in _band_rows(srows, "tipo de comprador"):
                tipos.append(dict(tipo=str(r[0]).strip(), comp=num(_cell(r, 1)), share_comp=num(_cell(r, 2)) / 100, rec=num(_cell(r, 3)),
                                  share_rec=num(_cell(r, 4)) / 100))
    meta = dict(file=filename, de=per[0] or df.k.iloc[0] + "-01", ate=per[1], raw_totals=raw, report_totals=report, faixas=faixas, tipos=tipos)
    return Dataset("negocio", df, meta)


# ---------------------------------------------------------------- modelo da Central de Promoções
def parse_promo_modelo(rows, h, filename) -> Dataset:
    f = _cols(rows[h])
    i_id, i_amt = f("item_id"), f("seller_amount")
    ids, seen, linhas = [], set(), 0
    for r in rows[h + 1:]:
        v = _cell(r, i_id)
        if v is None:
            continue
        s = str(v).strip()
        if s.endswith(".0"):
            s = s[:-2]
        if not s.isdigit():
            continue
        linhas += 1
        if s not in seen:
            seen.add(s)
            ids.append(dict(id=s, valor=num(_cell(r, i_amt)) if _cell(r, i_amt) not in (None, "") else None))
    if not ids:
        raise ParseError("O modelo da Central de Promoções foi reconhecido, mas não tem IDs de anúncio.")
    meta = dict(file=filename, de=None, ate=None, raw_totals=dict(linhas=linhas), report_totals=None, duplicados=linhas - len(ids))
    return Dataset("promo_modelo", pd.DataFrame(ids), meta)


# ---------------------------------------------------------------- custos internos
def parse_custos(rows, h, filename) -> Dataset:
    ks = [key(x) for x in rows[h]]
    f = _cols(rows[h])
    i_id = next((ks.index(k) for k in ("id do anuncio", "item_id", "id") if k in ks), -1)
    i_sku = f("sku")
    i_custo = next((i for i, k in enumerate(ks) if k.startswith("custo")), -1)
    i_marg = next((i for i, k in enumerate(ks) if k.startswith("margem")), -1)
    i_preco = next((i for i, k in enumerate(ks) if k.startswith("preco atual") or k.startswith("preco de venda")), -1)
    i_cod = next((i for i, k in enumerate(ks) if k.startswith("codigo")), -1)
    data = []
    for r in rows[h + 1:]:
        if not r:
            continue
        idv = str(_cell(r, i_id) or "").strip() if i_id >= 0 else ""
        if idv.endswith(".0"):
            idv = idv[:-2]
        sku = str(_cell(r, i_sku) or "").strip() if i_sku >= 0 else ""
        if sku.endswith(".0"):
            sku = sku[:-2]
        if not idv and not sku:
            continue
        def opt(i):
            v = _cell(r, i) if i >= 0 else None
            return None if v in (None, "") else num(v)
        custo, marg, preco = opt(i_custo), opt(i_marg), opt(i_preco)
        cod = str(_cell(r, i_cod) or "").strip() if i_cod >= 0 else ""
        if marg is not None and marg > 1:
            marg = marg / 100
        if custo is None and marg is None and preco is None and not cod:
            continue
        data.append(dict(id=idv, sku=sku, custo=custo, margem=marg, preco=preco, codigo=cod))
    if not data:
        raise ParseError("O arquivo de custos foi reconhecido, mas nenhuma linha tem custo, margem ou preço preenchido.")
    df = pd.DataFrame(data)
    meta = dict(file=filename, de=None, ate=None, raw_totals=dict(linhas=len(df)), report_totals=None)
    return Dataset("custos", df, meta)


# ---------------------------------------------------------------- ERP / outros canais
def parse_canais(rows, h, filename) -> Dataset:
    ks = [key(x) for x in rows[h]]
    f = _cols(rows[h])
    i_cod = next((ks.index(k) for k in ("codigo", "sku", "cod", "codigo do produto") if k in ks), -1)
    i_desc = next((i for i, k in enumerate(ks) if k.startswith(("descricao", "produto", "nome"))), -1)
    i_est = next((i for i, k in enumerate(ks) if k.startswith("estoque")), -1)
    i_qtd = next((i for i, k in enumerate(ks) if k in ("qtde", "qtd", "quantidade", "quantidade vendida", "unidades", "unidades vendidas")), -1)
    i_tot = next((i for i, k in enumerate(ks) if k in ("total", "valor total", "faturamento", "receita", "vendas", "total vendido")), -1)
    i_sel = next((i for i, k in enumerate(ks) if k in ("seller", "marca", "fornecedor", "fabricante")), -1)
    i_can = next((i for i, k in enumerate(ks) if k in ("canal", "marketplace", "loja", "origem", "canal de venda")), -1)
    data, raw_rows = [], []
    for r in rows[h + 1:]:
        if not r:
            continue
        cod = _cell(r, i_cod)
        desc = _cell(r, i_desc)
        if (cod is None or str(cod).strip() == "") and (desc is None or str(desc).strip() == ""):
            continue
        raw_rows.append(r)
        data.append(dict(codigo=str(cod or "").strip(), descricao=str(desc or "").strip(), marca_erp=str(_cell(r, i_sel) or "").strip(),
                         canal=str(_cell(r, i_can) or "Todos (ERP)").strip() or "Todos (ERP)", estoque=num(_cell(r, i_est)),
                         qtde=num(_cell(r, i_qtd)) if i_qtd >= 0 else 0.0, total=num(_cell(r, i_tot)) if i_tot >= 0 else 0.0))
    df = pd.DataFrame(data)
    if df.empty:
        raise ParseError("O relatório de estoque/vendas foi reconhecido, mas não tem produtos.")
    raw = {k: math.fsum(num(_cell(r, i)) for r in raw_rows) for k, i in (("estoque", i_est), ("qtde", i_qtd), ("total", i_tot)) if i >= 0}
    raw["linhas"] = len(raw_rows)
    m = re.search(r"(\d{2})-(\d{2})-(\d{4})", filename or "")
    meta = dict(file=filename, de=None, ate=f"{m[3]}-{m[2]}-{m[1]}" if m else None, raw_totals=raw, report_totals=None, exportado_em=f"{m[3]}-{m[2]}-{m[1]}" if m else None)
    return Dataset("canais", df, meta)


# ---------------------------------------------------------------- vendas do Mercado Livre (exportação do painel de vendas)
VML_DINHEIRO = ("rec", "acresc", "parcel", "tarifa", "rec_envio", "tar_envio", "dif_medidas", "descontos", "cancel", "total")


def _grupo_venda(estado: str) -> str:
    k = key(estado)
    if "cancel" in k:
        return "cancelada"
    if "devol" in k or "reembols" in k or "devolvemos" in k:
        return "devolvida"
    if "entregue" in k:
        return "entregue"
    return "em andamento"


def parse_vendas_ml(rows, h, filename) -> Dataset:
    """Vendas do Mercado Livre: uma linha por produto vendido, com tarifa de venda, envio, descontos e bônus, cancelamentos e o total líquido.

    Dados do comprador (nome, documento, endereço, rastreio) não são lidos. Pacote com vários produtos vem numa linha-mãe com o dinheiro
    e linhas-filhas com os produtos sem dinheiro: o dinheiro da mãe é repartido entre as filhas pelo preço × unidades de cada uma, e as somas
    se mantêm. "outros" é o que o Total desconta sem coluna própria (ex.: cupom bancado pelo vendedor): Total − soma das colunas."""
    f = _cols(rows[h])
    ix = dict(venda=f("n.º de venda", "n.o de venda", "numero de venda"), data=f("data de venda"), estado=f("estado"), unidades=f("unidades"),
              rec=f("receita por produtos (brl)"), acresc=f("receita por acrescimo no preco"), parcel=f("taxa de parcelamento equivalente"),
              tarifa=f("tarifa de venda e impostos (brl)"), rec_envio=f("receita por envio (brl)"), tar_envio=f("tarifas de envio (brl)"),
              dif_medidas=f("custo por diferencas nas medidas"), descontos=f("descontos e bonus"), cancel=f("cancelamentos e reembolsos (brl)"),
              total=f("total (brl)"), mes_fat=f("mes de faturamento das suas tarifas"), publicidade=f("venda por publicidade"), sku=f("sku"),
              anuncio=f("# de anuncio"), titulo=f("titulo do anuncio"), variacao=f("variacao"), preco_unit=f("preco unitario de venda do anuncio (brl)"),
              tipo=f("tipo de anuncio"), entrega=f("forma de entrega"))
    txt = lambda r, k: str(_cell(r, ix[k]) or "").strip()
    linhas = []
    for r in rows[h + 1:]:
        if not r or not txt(r, "venda"):
            continue
        vazio = all(str(_cell(r, ix[k]) if ix[k] >= 0 else "").strip() in ("", "None") for k in VML_DINHEIRO)
        d = dict(venda=codigo_txt(_cell(r, ix["venda"])), estado=txt(r, "estado"), vazio=vazio,
                 data=parse_date(re.sub(r"\s+\d{1,2}:\d{2}.*$", "", txt(r, "data"))), unidades=num(_cell(r, ix["unidades"])),
                 **{k: num(_cell(r, ix[k])) if ix[k] >= 0 else 0.0 for k in VML_DINHEIRO},
                 mes_fat=txt(r, "mes_fat"), publicidade=key(txt(r, "publicidade")) == "sim", sku=codigo_txt(_cell(r, ix["sku"])),
                 anuncio=txt(r, "anuncio"), titulo=txt(r, "titulo"), variacao=txt(r, "variacao"), preco_unit=num(_cell(r, ix["preco_unit"])),
                 tipo=txt(r, "tipo"), entrega=txt(r, "entrega"))
        d["mae"] = key(d["estado"]).startswith("pacote de") and not d["sku"] and not d["anuncio"]
        linhas.append(d)
    raw = {k: math.fsum(l[k] for l in linhas if not l["vazio"]) for k in VML_DINHEIRO}
    out, i, pacotes = [], 0, 0
    while i < len(linhas):
        l = linhas[i]
        if l["mae"]:
            k = int((re.search(r"(\d+)", l["estado"]) or [0, 0])[1]) or 0
            filhas = []
            j = i + 1
            while j < len(linhas) and len(filhas) < max(k, 1) and linhas[j]["vazio"] and not linhas[j]["mae"]:
                filhas.append(linhas[j]); j += 1
            if not filhas:
                raise ParseError(f"Pacote {l['venda']} sem as linhas dos produtos logo abaixo: exporte de novo sem filtrar linhas.")
            peso = [max(x["preco_unit"] * x["unidades"], 0.0) for x in filhas]
            tot = sum(peso)
            for x, w in zip(filhas, peso):
                p = w / tot if tot > 0 else 1 / len(filhas)
                out.append({**x, **{m: l[m] * p for m in VML_DINHEIRO}, "pacote": l["venda"], "mes_fat": l["mes_fat"]})
            pacotes += 1
            i = j
            continue
        if not l["vazio"] or l["sku"]:
            out.append({**l, "pacote": ""})
        i += 1
    df = pd.DataFrame(out).drop(columns=["vazio", "mae"])
    if df.empty:
        raise ParseError("Reconheci as vendas do Mercado Livre, mas não há linhas de venda.")
    df["outros"] = df.total - df[["rec", "acresc", "parcel", "tarifa", "rec_envio", "tar_envio", "dif_medidas", "descontos", "cancel"]].sum(axis=1)
    df["grupo"] = df.estado.map(_grupo_venda)
    df["idn"] = df.anuncio.map(idn)
    datas = df.data.dropna()
    raw["linhas"] = len(df)
    meta = dict(file=filename, de=datas.min() if len(datas) else None, ate=datas.max() if len(datas) else None, raw_totals=raw, report_totals=None,
                pacotes=pacotes, outros=float(df.outros.sum()))
    return Dataset("vendas_ml", df, meta)


# ---------------------------------------------------------------- pedidos do ERP (todos os canais)
def parse_pedidos(rows, h, filename) -> Dataset:
    """Administração de pedidos do ERP: uma linha por produto de cada pedido, de todos os canais, com o estoque do produto.

    O nome do comprador não é lido: não serve à análise e não deve ficar guardado. O estoque é uma foto do momento da exportação
    (o mesmo valor em todas as linhas do EAN); as vendas são o histórico de pedidos. Linhas idênticas são mantidas: sem número de linha
    não dá para separar repetição do arquivo de dois itens iguais no mesmo pedido, e a contagem fica na meta."""
    f = _cols(rows[h])
    ix = dict(seller=f("seller"), pedido=f("pedido"), data=f("data"), canal=f("canal"), codigo=f("produto", "codigo"), ean=f("ean"),
              desc=f("descricao"), marca=f("marca"), qtde=f("qtde", "quantidade"), preco=f("preco"), total=f("total"),
              est_local=f("estoque local"), est_full=f("estoque full"), est_total=f("estoque total"))
    data, raw_rows, sem_data = [], [], 0
    for r in rows[h + 1:]:
        if not r:
            continue
        ped, ean, cod = codigo_txt(_cell(r, ix["pedido"])), codigo_txt(_cell(r, ix["ean"])), codigo_txt(_cell(r, ix["codigo"]))
        if not (ped or ean or cod):
            continue
        raw_rows.append(r)
        dt = parse_date(_cell(r, ix["data"]))
        sem_data += dt is None
        el, ef = num(_cell(r, ix["est_local"])), num(_cell(r, ix["est_full"]))
        et = num(_cell(r, ix["est_total"])) if ix["est_total"] >= 0 else el + ef
        data.append(dict(pedido=ped, data=dt, canal=str(_cell(r, ix["canal"]) or "").strip().upper(),
                         seller=html.unescape(str(_cell(r, ix["seller"]) or "").strip()), codigo=cod, ean=ean,
                         descricao=str(_cell(r, ix["desc"]) or "").strip(), marca=str(_cell(r, ix["marca"]) or "").strip(),
                         qtde=num(_cell(r, ix["qtde"])), preco=num(_cell(r, ix["preco"])), total=num(_cell(r, ix["total"])),
                         est_local=el, est_full=ef, est_total=et))
    df = pd.DataFrame(data)
    if df.empty:
        raise ParseError("Reconheci a base de pedidos, mas ela não tem linhas com pedido, EAN ou código do produto.")
    datas = df.data.dropna()
    m = re.search(r"(\d{2})-(\d{2})-(\d{4})", filename or "")
    estoque_em = f"{m[3]}-{m[2]}-{m[1]}" if m else (datas.max() if len(datas) else None)
    raw = {k: math.fsum(num(_cell(r, ix[k])) for r in raw_rows) for k in ("qtde", "total")}
    raw["linhas"] = len(raw_rows)
    meta = dict(file=filename, de=datas.min() if len(datas) else None, ate=datas.max() if len(datas) else None, raw_totals=raw, report_totals=None,
                estoque_em=estoque_em, sem_data=int(sem_data), linhas_identicas=int(df.duplicated().sum()), canais=sorted(df.canal.unique().tolist()))
    return Dataset("pedidos", df, meta)


# ---------------------------------------------------------------- tabela de preço do fornecedor
PCT_COLUNAS = (("imp", "% impostos"), ("op", "% operacao"), ("mkt", "% mkt places"), ("contrib", "% contribuicao"), ("fre", "% frete"), ("emb", "% emb"))


def codigo_txt(v: Any) -> str:
    """Código de produto como texto: 7898603985359.0 → '7898603985359'; '55_1621' fica como está; vazio (None ou NaN) vira ''."""
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return ""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    s = str(v).strip()
    if s.lower() == "nan":
        return ""
    return s[:-2] if re.fullmatch(r"\d+\.0", s) else s


def parse_tabela_preco(rows, h, filename) -> Dataset:
    """Tabela de cálculo de preço por canal (ex.: Plastilânia/Opeco).

    O preço de varejo pretendido (S) paga, em percentuais sobre S, impostos, operação, marketplaces, contribuição, frete e embalagem; o que sobra
    é o valor líquido que paga o produto. Nos marketplaces o preço final do anúncio é S + um valor fixo (R$ 12,00 na tabela original).
    Os percentuais ficam na linha logo abaixo do cabeçalho; o acréscimo, no texto da coluna do preço final."""
    ks = [key(x) for x in rows[h]]
    f = _cols(rows[h])
    ix = dict(ean=f("ean opeco"), sku=f("sku opeco"), var=f("variacao"), ean_m=f("ean marca"), sku_m=f("sku marca"), ncm=f("ncm"), desc=f("descricao"),
              atacado=f("atacado"), liq=f("valor liquido"), S=next((i for i, k in enumerate(ks) if k.startswith("varejo pretendido")), -1),
              T=next((i for i, k in enumerate(ks) if k.startswith("mercado livre")), -1))
    if ix["ean"] < 0:
        ix["ean"] = next((i for i, k in enumerate(ks) if k.startswith("ean")), -1)
    pc_ix = {k: next((i for i, c in enumerate(ks) if c.startswith(t)), -1) for k, t in PCT_COLUNAS}
    # percentuais: primeira linha abaixo do cabeçalho com pelo menos 4 colunas de % numéricas entre 0 e 1
    pcts, ini = {}, h + 1
    for j in range(h + 1, min(h + 6, len(rows))):
        r = rows[j]
        vals = {k: _cell(r, i) for k, i in pc_ix.items() if i >= 0}
        ok = {k: float(v) for k, v in vals.items() if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v < 1}
        if len(ok) >= 4:
            pcts, ini = ok, j + 1
            break
    if len(pcts) < 4:
        raise ParseError("Reconheci a tabela de preço, mas não achei os percentuais (impostos, operação, marketplaces…) na linha abaixo do cabeçalho.")
    acresc, acresc_fonte = None, "padrão"
    for j in range(h, min(h + 6, len(rows))):
        t = _cell(rows[j], ix["T"]) if ix["T"] >= 0 else None
        if isinstance(t, str) and "+" in t:
            m = re.search(r"\+\s*(?:R\$)?\s*(\d+(?:[.,]\d+)?)", t)
            if m:
                acresc, acresc_fonte = float(m.group(1).replace(",", ".")), "tabela"
                break
    if acresc is None:
        acresc = 12.0
    data, raw_rows = [], []
    for seq, r in enumerate(rows[ini:], 1):
        if not r:
            continue
        ean, sku = codigo_txt(_cell(r, ix["ean"])), codigo_txt(_cell(r, ix["sku"])) if ix["sku"] >= 0 else ""
        S = _cell(r, ix["S"])
        if not (ean or sku) or not isinstance(S, (int, float)) or isinstance(S, bool) or S <= 0:
            continue
        raw_rows.append(r)
        data.append(dict(
            seq=len(data) + 1, ean=ean, sku_opeco=sku, variacao=str(_cell(r, ix["var"]) or "").strip() if ix["var"] >= 0 else "",
            ean_marca=codigo_txt(_cell(r, ix["ean_m"])) if ix["ean_m"] >= 0 else "", sku_marca=codigo_txt(_cell(r, ix["sku_m"])) if ix["sku_m"] >= 0 else "",
            ncm=codigo_txt(_cell(r, ix["ncm"])) if ix["ncm"] >= 0 else "", desc=str(_cell(r, ix["desc"]) or "").strip() if ix["desc"] >= 0 else "",
            S=float(S), liquido=num(_cell(r, ix["liq"])) if ix["liq"] >= 0 and isinstance(_cell(r, ix["liq"]), (int, float)) else None,
            atacado=num(_cell(r, ix["atacado"])) if ix["atacado"] >= 0 and isinstance(_cell(r, ix["atacado"]), (int, float)) else None))
    if not data:
        raise ParseError("Reconheci a tabela de preço, mas nenhuma linha tem código (EAN ou SKU) e preço de varejo pretendido.")
    df = pd.DataFrame(data)
    raw = dict(linhas=len(raw_rows), S=math.fsum(float(_cell(r, ix["S"])) for r in raw_rows))
    meta = dict(file=filename, de=None, ate=None, raw_totals=raw, report_totals=None, pcts=pcts, acrescimo=acresc, acrescimo_fonte=acresc_fonte)
    return Dataset("tabela_preco", df, meta)
