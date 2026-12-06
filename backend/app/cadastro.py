"""Cadastro manual de produtos: o que os relatórios do Mercado Livre não informam, você informa conforme a realidade atual.

Chave do produto: EAN (código de barras de 8, 12 ou 13 dígitos com dígito verificador válido). A coluna SKU do relatório de publicações
traz o EAN do produto; um anúncio vendido que chega sem EAN recebe o EAN informado aqui, anúncio por anúncio.

Campos por produto (só o EAN é obrigatório; os demais vazios usam o padrão ou ficam como lacuna, nunca viram zero escondido):
- tipo            Clássico ou Premium. A tarifa do Mercado Livre muda entre os dois. Vazio: usa o tipo padrão das Premissas.
- codigo_erp      código do produto no seu ERP, para cruzar com o estoque. Vazio: estoque não informado.
- custo_unitario  custo de compra de 1 unidade, em R$. Vazio: a margem do produto não é calculada.
- frete_venda     frete que você paga por venda, em R$. Vazio: usa a premissa geral de frete.
- embalagem_venda embalagem e outros custos fixos por venda, em R$. Vazio: usa a premissa geral de custo fixo.
- marca           marca do produto, para o Ads e o faturamento por marca. Vazio: a marca vem do ERP, da campanha ou fica Pendente.
- obs             observação livre (de onde saiu o custo, por exemplo). Não entra em conta.

Por anúncio (chave: número do anúncio, só dígitos), o que muda o custo de uma venda daquele anúncio (ver custo_base.py):
- comp            composição: lista de [EAN, quantidade]. Kit de 2 unidades do mesmo produto = [[EAN, 2]]. Vazio: vem do ERP ou do EAN do anúncio.
- custo_unit      custo do produto por unidade vendida do anúncio, em R$. Substitui o cálculo pela composição (anúncio fora do ERP, por exemplo).
- embalagem_venda embalagem e outros custos fixos por venda deste anúncio, em R$.
- obs             observação livre.
"""
from __future__ import annotations

import re

from . import lancamentos as LC

TIPOS = ("Clássico", "Premium")
CAMPOS: list[tuple[str, str, str]] = [
    # chave, rótulo, ajuda
    ("tipo", "Tipo de anúncio", "Clássico ou Premium. Vazio usa o tipo padrão das Premissas."),
    ("codigo_erp", "Código no ERP", "Código do produto no seu ERP. Liga o produto ao estoque."),
    ("custo_unitario", "Custo unitário (R$)", "Custo de compra de 1 unidade. Sem ele, a margem não é calculada."),
    ("frete_venda", "Frete por venda (R$)", "O que você paga de frete em cada venda. Vazio usa a premissa geral."),
    ("embalagem_venda", "Embalagem por venda (R$)", "Embalagem e outros custos fixos por venda. Vazio usa a premissa geral."),
    ("marca", "Marca", "Marca do produto. Vazio: vem do fornecedor no ERP, do nome da campanha ou fica Pendente."),
]
NUMERICOS = ("custo_unitario", "frete_venda", "embalagem_venda")


def ean_valido(s: str) -> bool:
    """Dígito verificador GS1 (módulo 10) para EAN-8, UPC-A (12) e EAN-13."""
    if not re.fullmatch(r"\d{8}|\d{12}|\d{13}", s or ""):
        return False
    corpo, verificador = [int(c) for c in s[:-1]], int(s[-1])
    n = len(corpo)
    soma = sum(x * (3 if (n - i) % 2 == 1 else 1) for i, x in enumerate(corpo))
    return (10 - soma % 10) % 10 == verificador


def ean_do_relatorio(codigo) -> tuple[str, str]:
    """EAN de uma célula SKU do relatório, com a situação do código. Devolve ('', situação) quando não dá para usar."""
    t = str(codigo or "").strip()
    if not t or t.lower() == "nan":
        return "", "sem código"
    m = re.fullmatch(r"[xX]?(\d{8}|\d{12}|\d{13})", t)
    if m and ean_valido(m.group(1)):
        return m.group(1), ("prefixo x removido" if t[0] in "xX" else "ok")
    if "/" in t:
        return "", "dois códigos no mesmo anúncio (kit?)"
    return "", "não é EAN"


def _tipo(v) -> str:
    t = str(v or "").strip()
    if not t:
        return ""
    for ok in TIPOS:
        if t.lower() in (ok.lower(), ok.lower().replace("á", "a")):
            return ok
    raise ValueError(f"Tipo “{t}” não existe: use Clássico ou Premium")


def _texto(v) -> str:
    if v is None or (isinstance(v, float) and v != v):
        return ""
    s = str(v).strip()
    return s[:-2] if re.fullmatch(r"\d+\.0", s) else s


def normaliza_produto(item: dict) -> dict:
    ean = re.sub(r"\s", "", _texto(item.get("ean")))
    if not ean_valido(ean):
        raise ValueError(f"EAN “{ean or '(vazio)'}” inválido: precisa ter 8, 12 ou 13 dígitos e dígito verificador correto")
    out: dict = dict(ean=ean, tipo=_tipo(item.get("tipo")), codigo_erp=_texto(item.get("codigo_erp")), marca=_texto(item.get("marca")),
                     obs=_texto(item.get("obs"))[:200])
    for k in NUMERICOS:
        rotulo = dict((c, r) for c, r, _ in CAMPOS)[k]
        out[k] = LC._num(item.get(k), f"{ean}: {rotulo}")
        if out[k] is not None and out[k] < 0:
            raise ValueError(f"{ean}: {rotulo} não pode ser negativo")
    return out


def _vazio(p: dict) -> bool:
    return not p["tipo"] and not p["codigo_erp"] and not p.get("marca") and not p.get("obs") and all(p[k] is None for k in NUMERICOS)


# ------------------------------------------------------------------ por anúncio: composição e custo direto
def le_composicao(v) -> list[list]:
    """Texto ou lista → [[EAN, quantidade], ...]. Aceita “7891234567895 x2 + 7899999999999”, “2x 7891234567895; 7899999999999*3”.
    Quantidade vazia = 1. Levanta ValueError com a parte que não deu para ler."""
    if v is None or (isinstance(v, float) and v != v):
        return []
    if isinstance(v, (list, tuple)):
        partes = [f"{e} x{q}" for e, q in v]
    else:
        partes = [p for p in re.split(r"[+;,\n]|\s+e\s+", str(v)) if p.strip()]
    out: dict[str, float] = {}
    for p in partes:
        t = p.strip().lower().replace("×", "x").replace("*", "x")
        m = re.fullmatch(r"(?:(\d+(?:[.,]\d+)?)\s*x\s*)?x?(\d{8,14})(?:\.0)?(?:\s*x\s*(\d+(?:[.,]\d+)?))?(?:\s*(?:un|unid|unidades?))?", t)
        if not m:
            raise ValueError(f"composição “{p.strip()}” não lida: use EAN x quantidade, separados por +")
        ean = m.group(2)
        if not ean_valido(ean):
            raise ValueError(f"composição: EAN “{ean}” inválido")
        q = float((m.group(1) or m.group(3) or "1").replace(",", "."))
        if q <= 0 or q > 1000:
            raise ValueError(f"composição: quantidade {q:g} de {ean} fora do razoável")
        out[ean] = out.get(ean, 0.0) + q
    return [[e, q] for e, q in out.items()]


def composicao_txt(comp) -> str:
    return " + ".join(f"{e} x{q:g}" if q != 1 else str(e) for e, q in (comp or []))


def normaliza_anuncio(idn_raw, item: dict) -> tuple[str, dict]:
    i = re.sub(r"\D", "", str(idn_raw or ""))
    if not i:
        raise ValueError(f"anúncio “{idn_raw}”: número inválido")
    item = item if isinstance(item, dict) else {}
    comp = le_composicao(item.get("comp"))
    cu = LC._num(item.get("custo_unit"), f"anúncio {i}: custo por unidade vendida")
    emb = LC._num(item.get("embalagem_venda"), f"anúncio {i}: embalagem por venda")
    for v, r in ((cu, "custo por unidade vendida"), (emb, "embalagem por venda")):
        if v is not None and v < 0:
            raise ValueError(f"anúncio {i}: {r} não pode ser negativo")
    return i, dict(comp=comp, custo_unit=cu, embalagem_venda=emb, obs=_texto(item.get("obs"))[:200])


def _anuncio_vazio(a: dict) -> bool:
    return not a["comp"] and a["custo_unit"] is None and a["embalagem_venda"] is None and not a["obs"]


def normaliza(dados: dict | None) -> dict:
    """Valida e limpa o cadastro inteiro. Levanta ValueError com a mensagem para quem digitou."""
    dados = dados or {}
    produtos, vistos, erros = [], set(), []
    for i, it in enumerate(dados.get("produtos") or []):
        try:
            p = normaliza_produto(it if isinstance(it, dict) else {})
        except ValueError as e:
            erros.append(f"linha {i + 1}: {e}")
            continue
        if p["ean"] in vistos:
            erros.append(f"EAN {p['ean']} aparece mais de uma vez")
            continue
        vistos.add(p["ean"])
        if not _vazio(p):
            produtos.append(p)
    anuncios: dict[str, str] = {}
    for idn_raw, ean_raw in (dados.get("anuncios_ean") or {}).items():
        idn = re.sub(r"\D", "", str(idn_raw))
        ean = re.sub(r"\s", "", _texto(ean_raw))
        if not ean:
            continue
        if not idn:
            erros.append(f"anúncio “{idn_raw}”: número do anúncio inválido")
            continue
        if not ean_valido(ean):
            erros.append(f"anúncio {idn}: EAN “{ean}” inválido")
            continue
        anuncios[idn] = ean
    por_anuncio: dict[str, dict] = {}
    for idn_raw, it in (dados.get("anuncios") or {}).items():
        try:
            i, a = normaliza_anuncio(idn_raw, it)
        except ValueError as e:
            erros.append(str(e))
            continue
        if not _anuncio_vazio(a):
            por_anuncio[i] = a
    if erros:
        raise ValueError("; ".join(erros[:6]) + (f" (e mais {len(erros) - 6})" if len(erros) > 6 else ""))
    return dict(produtos=sorted(produtos, key=lambda p: p["ean"]), anuncios_ean=dict(sorted(anuncios.items())), anuncios=dict(sorted(por_anuncio.items())))


def mapa(dados: dict | None) -> dict[str, dict]:
    """EAN → campos cadastrados (sem os vazios)."""
    return {p["ean"]: p for p in (dados or {}).get("produtos", [])}


def ean_dos_anuncios(dados: dict | None) -> dict[str, str]:
    return dict((dados or {}).get("anuncios_ean", {}))


def por_anuncio(dados: dict | None) -> dict[str, dict]:
    """Número do anúncio → composição, custo direto, embalagem e observação informados."""
    return dict((dados or {}).get("anuncios", {}))


def mescla(atual: dict | None, novo: dict) -> dict:
    """Junta uma alteração parcial ao cadastro salvo: chave ausente no novo fica como está. A observação de um produto que o formulário
    não manda (o formulário do cadastro não mostra observação) também fica como está."""
    atual = atual or {}
    out = {k: novo[k] if k in novo else atual.get(k) for k in ("produtos", "anuncios_ean", "anuncios")}
    if "produtos" in novo:
        obs = {p["ean"]: p.get("obs", "") for p in atual.get("produtos", [])}
        out["produtos"] = [dict(p, obs=obs.get(str(p.get("ean", "")).strip(), "")) if "obs" not in p else p for p in novo["produtos"] or []]
    if novo.get("produtos_parcial"):  # só os campos enviados dos EANs enviados
        por = {p["ean"]: dict(p) for p in out.get("produtos") or []}
        for p in novo["produtos_parcial"]:
            e = re.sub(r"\s", "", _texto((p or {}).get("ean")))
            por[e] = {**por.get(e, {"ean": e}), **{k: v for k, v in (p or {}).items() if k != "ean"}, "ean": e}
        out["produtos"] = list(por.values())
    if novo.get("anuncios_parcial"):  # o registro inteiro de cada anúncio enviado; vazio apaga
        an = dict(out.get("anuncios") or {})
        for i, a in novo["anuncios_parcial"].items():
            an[re.sub(r"\D", "", str(i))] = a or {}
        out["anuncios"] = an
    return {k: v for k, v in out.items() if v is not None}
