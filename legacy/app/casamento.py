"""Casa produtos do ERP (código interno) com anúncios do Mercado Livre (ID).

Os dois lados não compartilham chave: o ML usa EAN no SKU e o ERP usa código interno. O casamento usa:
1) o código interno informado no arquivo de custos (exato);
2) semelhança de título (TF-IDF de palavras, sem as palavras de cor), com regra de cor: cores explícitas diferentes nunca casam;
3) marca: marcas conhecidas diferentes reduzem a nota pela metade.
Cada anúncio vai para no máximo um produto; um produto pode ter vários anúncios (duplicados e variações)."""
from __future__ import annotations

import re

import numpy as np
import pandas as pd

from . import core
from .parsers import key

CORES = {"rosa": "rosa", "pink": "rosa", "branco": "branco", "branca": "branco", "white": "branco", "azul": "azul", "preto": "preto", "preta": "preto",
         "verde": "verde", "vermelho": "vermelho", "vermelha": "vermelho", "amarelo": "amarelo", "amarela": "amarelo", "dourado": "dourado", "dourada": "dourado",
         "prata": "prata", "prateado": "prata", "bordo": "bordo", "cinza": "cinza", "lilas": "lilas", "roxo": "roxo", "roxa": "roxo", "laranja": "laranja",
         "marrom": "marrom", "bege": "bege", "nude": "bege", "transparente": "transparente", "furta": "furta-cor"}
STOP = set("de da do das dos para com e a o as os em um uma por no na nos nas ao se que cor un unid unidades pecas peca pcs kit".split())


JUNTOS = {"silverchef": "silver chef", "silverfestas": "silver festas", "silverfesta": "silver festas"}


def _norm(w: str) -> str:
    if len(w) > 4 and w.endswith("s") and not w.endswith("ss") and not w[-2].isdigit():
        return w[:-1]
    return w


QTD = re.compile(r"(\d+(?:[.,]\d+)?)\s*(pecas|peca|pcs|unidades|unid|un|cm|ml|l|kg|g|x)\b")


def _qtd(t: str) -> dict[str, set[float]]:
    out: dict[str, set[float]] = {}
    for n, u in QTD.findall(key(t)):
        u = "pc" if u in ("pecas", "peca", "pcs") else ("un" if u in ("unidades", "unid", "un") else u)
        out.setdefault(u, set()).add(float(n.replace(",", ".")))
    return out


def _first(base: list[str]) -> str | None:
    return next((w for w in base if not w.isdigit() and len(w) > 2), None)


def _tok(t: str) -> tuple[list[str], set[str]]:
    txt = key(t)
    for a, b in JUNTOS.items():
        txt = txt.replace(a, b)
    ws = [_norm(w) for w in re.findall(r"[a-z0-9]+", txt)]
    cores = {CORES[w] for w in ws if w in CORES}
    base = [w for w in ws if w not in CORES and w not in STOP and len(w) > 1]
    return base, cores


def grupos_erp(df: pd.DataFrame) -> pd.DataFrame:
    """Uma linha por produto: códigos com a mesma descrição e marca são somados (o ERP repete a descrição entre cores)."""
    d = df.copy()
    d["chave"] = d.descricao.map(key) + "|" + d.marca_erp.map(key)
    d["estoque_neg"] = d.estoque < 0
    g = d.groupby("chave").agg(descricao=("descricao", "first"), marca_erp=("marca_erp", "first"), codigos=("codigo", lambda x: ", ".join(dict.fromkeys(x))),
                                n_codigos=("codigo", "nunique"), estoque=("estoque", lambda x: float(x.clip(lower=0).sum())), estoque_neg=("estoque_neg", "any"),
                                qtde=("qtde", "sum"), total=("total", "sum")).reset_index()
    g["marca"] = g.marca_erp.map(core.brand_of)
    g.loc[g.marca == "Sem marca", "marca"] = g.marca_erp
    g["preco"] = g.total / g.qtde.where(g.qtde > 0)
    return g.reset_index(drop=True)


def casar(G: pd.DataFrame, L: pd.DataFrame, manual: dict[str, str] | None = None, limiar: float = 0.55) -> pd.DataFrame:
    """L: anúncios com colunas id, titulo, cores_var (texto das variações). Devolve id → índice do grupo, nota, confiança, método."""
    from scipy import sparse

    manual = manual or {}
    cod2g = {}
    for i, r in G.iterrows():
        for c in str(r.codigos).split(", "):
            cod2g[key(c)] = i
    gb = [_tok(t) for t in G.descricao]
    lb = [_tok(f"{t} {v}") for t, v in zip(L.titulo, L.cores_var)]
    vocab: dict[str, int] = {}
    for b_, _ in gb + lb:
        for w in set(b_):
            vocab.setdefault(w, len(vocab))
    n_docs = len(gb) + len(lb)
    dfreq = np.zeros(len(vocab))
    for b_, _ in gb + lb:
        for w in set(b_):
            dfreq[vocab[w]] += 1
    idf = np.log((1 + n_docs) / (1 + dfreq)) + 1

    def mat(docs):
        r, c = [], []
        for i, (b_, _) in enumerate(docs):
            for w in set(b_):
                r.append(i)
                c.append(vocab[w])
        return sparse.csr_matrix((np.ones(len(r)), (r, c)), shape=(len(docs), len(vocab)))

    E, M = mat(gb), mat(lb)
    inter = (M @ sparse.diags(idf) @ E.T).toarray()  # anúncios × produtos: peso das palavras em comum
    ew = np.asarray(E @ idf).ravel()
    mw = np.asarray(M @ idf).ravel()
    cov = inter / np.where(ew > 0, ew, 1)[None, :]  # quanto da descrição do ERP aparece no título
    rc = inter / np.where(mw > 0, mw, 1)[:, None]  # quanto do título é explicado pela descrição
    S = 0.75 * cov + 0.25 * rc
    cod_num = {}
    for j, r in G.iterrows():
        for c in str(r.codigos).split(", "):
            for d in re.findall(r"\d{4,}", c):
                cod_num[d] = j
    gm = list(G.marca)
    gq = [_qtd(t) for t in G.descricao]
    lq = [_qtd(t) for t in L.titulo]
    gset = [set(b_) for b_, _ in gb]
    lset = [set(b_) for b_, _ in lb]
    gfirst = [_first(b_) for b_, _ in gb]
    lfirst = [_first(b_) for b_, _ in lb]
    out = []
    for i, (lid, (_, lc)) in enumerate(zip(L.id, lb)):
        if lid in manual and manual[lid] == "-":
            out.append(dict(id=lid, g=None, nota=0.0, conf="recusado", metodo="analista", alt=None, nota_alt=None))
            continue
        if lid in manual and key(manual[lid]) in cod2g:
            out.append(dict(id=lid, g=cod2g[key(manual[lid])], nota=1.0, conf="exata", metodo="código no arquivo de custos", alt=None, nota_alt=None))
            continue
        hit = next((cod_num[w] for w in re.findall(r"\d{4,}", key(L.titulo.iloc[i])) if w in cod_num), None)
        if hit is not None:
            out.append(dict(id=lid, g=hit, nota=0.95, conf="alta", metodo="código do ERP no título", alt=None, nota_alt=None))
            continue
        s = S[i].copy()
        lmarca = core.brand_of(L.titulo.iloc[i])
        for j, (_, gc) in enumerate(gb):
            if gc and lc and not (gc & lc):
                s[j] = 0.0
            elif gc and lc and (gc & lc):
                s[j] = min(1.0, s[j] + 0.05)
            if lmarca != "Sem marca" and gm[j] in core.MARCAS_CONHECIDAS and lmarca != gm[j]:
                s[j] *= 0.5
            if s[j] > 0.3:
                # mesma unidade de medida com número diferente (4 peças × 12 peças) → produto diferente
                if any(not (gq[j][u] & lq[i][u]) for u in gq[j].keys() & lq[i].keys()):
                    s[j] *= 0.4
                # tipo de produto: a primeira palavra do anúncio precisa existir na descrição do ERP
                if lfirst[i] and lfirst[i] not in gset[j]:
                    s[j] *= 0.6
        order = np.argsort(-s)
        b, sb = int(order[0]), float(s[order[0]])
        s2 = float(s[order[1]]) if len(order) > 1 else 0.0
        if sb >= 0.67 and sb - s2 >= 0.05:
            out.append(dict(id=lid, g=b, nota=sb, conf="alta" if sb >= 0.8 else "média", metodo="título e cor", alt=int(order[1]), nota_alt=s2))
        else:
            # abaixo de 0,67 ou empatado: vira sugestão para o analista confirmar, não entra nas contas
            out.append(dict(id=lid, g=None, nota=sb, conf="sugestão" if sb >= limiar else "sem casamento", metodo="", alt=b, nota_alt=sb))
    return pd.DataFrame(out, columns=["id", "g", "nota", "conf", "metodo", "alt", "nota_alt"])
