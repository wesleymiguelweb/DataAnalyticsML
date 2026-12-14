"""Modelo estatístico do retorno de Ads por anúncio e por campanha.

O relatório “Anúncios patrocinados” traz, por campanha e anúncio, impressões, cliques, investimento, vendas e receita. Com ele:

    ROAS = conversão × ticket ÷ CPC        (identidade exata: (vendas/cliques) × (receita/vendas) × (cliques/investimento))

Um anúncio com 8 cliques e nenhuma venda não prova nada; um com 400 cliques e nenhuma venda prova. Por isso cada anúncio
recebe uma distribuição beta para a taxa de venda por clique (empirical Bayes: a prior vem da própria campanha, com a
força estimada pela dispersão real entre os anúncios dela) e o retorno esperado sai com intervalo, não como um número solto.

Tudo aqui é função pura sobre DataFrames: sem leitura de arquivo, sem estado, testável contra contas independentes.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd
from scipy import stats as st

from .stats import div

MIN_CLI = 10          # cliques mínimos para o anúncio entrar nos testes
ALFA_ZERO = 0.05      # “zero venda” só é comprovado se, com a taxa da campanha, a chance de ver zero for menor que isto
FDR = 0.10            # taxa de falsas descobertas aceita nos testes feitos em lote (Benjamini–Hochberg)
K_TICKET = 2.0        # peso da campanha no ticket do anúncio, em “vendas equivalentes”
K_CPC = 15.0          # peso da campanha no CPC do anúncio, em “cliques equivalentes”
KAPPA_MIN, KAPPA_MAX = 10.0, 300.0
Q = (0.10, 0.50, 0.90)

STATUS_ORDEM = {"Ativo": 0, "Pausado": 1, "Desativada": 2, "Movido": 3}

SEGMENTOS = {
    "zero": ("Sem venda, comprovado", "Tirar da campanha: gastou e a chance de isso ser acaso é menor que 5%", "alto"),
    "abaixo": ("Retorno esperado abaixo do equilíbrio", "Tirar da campanha ou subir o preço: o retorno esperado não paga a margem", "alto"),
    "zero_duvida": ("Sem venda, pouco dado", "Esperar: ainda não há cliques para concluir. O custo de decidir está na tabela", "medio"),
    "ok": ("Dentro do esperado", "Manter", "ok"),
    "acima": ("Converte acima da campanha", "Proteger e dar espaço: é onde o dinheiro rende mais", "oportunidade"),
    "parado": ("Sem entrega", "Sem gasto no período: não entra na conta do dinheiro", "baixo"),
}


# ---------------------------------------------------------------- janelas
def janelas(df: pd.DataFrame) -> list[tuple[str, str]]:
    """Períodos distintos do relatório, do mais antigo ao mais recente."""
    return sorted({(a, b) for a, b in zip(df.de, df.ate)}, key=lambda x: (x[1], x[0]))


def recorte(df: pd.DataFrame, jan: tuple[str, str]) -> pd.DataFrame:
    return df[(df.de == jan[0]) & (df.ate == jan[1])].copy()


def dias_janela(jan: tuple[str, str]) -> int:
    return (pd.Timestamp(jan[1]) - pd.Timestamp(jan[0])).days + 1


# ---------------------------------------------------------------- agregações simples
def metricas(inv: float, rec: float, cli: float, imp: float, vendas: float, rec_i: float = 0.0, rec_atip: float = 0.0) -> dict:
    return dict(inv=float(inv), rec=float(rec), cli=float(cli), imp=float(imp), vendas=float(vendas),
                roas=div(rec, inv) if inv else None, acos=div(inv, rec) if rec else None, cpc=div(inv, cli) if cli else None,
                ctr=div(cli, imp) if imp else None, cvr=div(vendas, cli) if cli else None, ticket=div(rec, vendas) if vendas else None,
                ind=div(rec_i, rec) if rec else None, roas_dir=div(rec - rec_i, inv) if inv else None,
                roas_limpo=div(rec - rec_atip, inv) if inv else None)


def teto_ticket(df: pd.DataFrame) -> float:
    """Ticket acima do qual uma venda é “atípica” (mesma regra do relatório de campanhas): max(5× mediana, Q3 + 3·IQR)."""
    v = df[df.vendas > 0]
    if v.empty:
        return float("inf")
    tk = v.rec / v.vendas
    q1, q3 = float(tk.quantile(0.25)), float(tk.quantile(0.75))
    return max(5 * float(tk.median()), q3 + 3 * (q3 - q1))


# ---------------------------------------------------------------- prior beta por campanha
def _kappa(cli: np.ndarray, vend: np.ndarray, p: float) -> float | None:
    """Força da prior (n equivalente) pelo método dos momentos: estatística de Pearson ÷ graus de liberdade → correlação intraclasse ρ; κ = 1/ρ − 1."""
    m = cli >= 5
    if m.sum() < 15 or not 0 < p < 1:
        return None
    n, s = cli[m], np.minimum(vend[m], cli[m])
    x2 = float((((s - n * p) ** 2) / (n * p * (1 - p))).sum())
    den = float((n - 1).sum())
    rho = (x2 - len(n)) / den if den > 0 else 0.0
    if rho <= 1e-6:
        return KAPPA_MAX
    return float(min(KAPPA_MAX, max(KAPPA_MIN, 1 / rho - 1)))


FAIXAS = [0, 50, 150, 500, float("inf")]


def faixa(preco: float | None) -> int | None:
    """Faixa de preço do anúncio (0: até R$ 50, 1: 50 a 150, 2: 150 a 500, 3: acima de 500). Item barato converte muito mais que item caro."""
    if preco is None or not preco == preco or preco <= 0:
        return None
    return int(np.searchsorted(FAIXAS, preco, side="right") - 1)


def priors(rows: pd.DataFrame) -> tuple[dict, dict, tuple[float, float]]:
    """Prior (p0, κ) da taxa de venda por clique. A conversão depende do preço (câmera de R$ 1.800 não converte como prato de R$ 8), então
    a prior é da faixa de preço; dentro da faixa, a da campanha quando ela tem cliques suficientes. Sem preço conhecido, a da campanha."""
    cli, vend = rows.cli.to_numpy(float), np.minimum(rows.vendas.to_numpy(float), rows.cli.to_numpy(float))
    p_g = float(vend.sum() / cli.sum()) if cli.sum() else 0.01
    k_g = _kappa(cli, vend, p_g) or 50.0
    por_faixa: dict = {}
    for b, g in rows.groupby("faixa"):
        n, s_ = g.cli.to_numpy(float), np.minimum(g.vendas.to_numpy(float), g.cli.to_numpy(float))
        if n.sum() >= 150:
            p = float(s_.sum() / n.sum())
            por_faixa[b] = (max(p, 1e-4), _kappa(n, s_, p) or k_g)
    por_celula: dict = {}
    for (c, b), g in rows.groupby(["camp", "faixa"]):
        n, s_ = g.cli.to_numpy(float), np.minimum(g.vendas.to_numpy(float), g.cli.to_numpy(float))
        if n.sum() >= 250 and b in por_faixa:
            p = float(s_.sum() / n.sum())
            por_celula[(c, b)] = (max(p, 1e-4), por_faixa[b][1])
    por_camp: dict = {}
    for c, g in rows.groupby("camp"):
        n, s_ = g.cli.to_numpy(float), np.minimum(g.vendas.to_numpy(float), g.cli.to_numpy(float))
        p = float(s_.sum() / n.sum()) if n.sum() >= 150 else p_g
        por_camp[c] = (max(p, 1e-4), (_kappa(n, s_, p) if n.sum() >= 150 else None) or k_g)
    return dict(faixa=por_faixa, celula=por_celula, camp=por_camp), (max(p_g, 1e-4), k_g)


def prior_de(pri: dict, pri_g: tuple[float, float], camp: str, fx: int | None) -> tuple[float, float]:
    if fx is not None:
        if (camp, fx) in pri["celula"]:
            return pri["celula"][(camp, fx)]
        if fx in pri["faixa"]:
            return pri["faixa"][fx]
    return pri["camp"].get(camp, pri_g)


# ---------------------------------------------------------------- BH
def bh(p: np.ndarray, q: float = FDR) -> np.ndarray:
    """Benjamini–Hochberg: True onde a hipótese é rejeitada com taxa de falsas descobertas ≤ q."""
    m = len(p)
    if m == 0:
        return np.zeros(0, bool)
    o = np.argsort(p)
    ok = p[o] <= q * (np.arange(1, m + 1) / m)
    k = int(np.max(np.nonzero(ok)[0]) + 1) if ok.any() else 0
    r = np.zeros(m, bool)
    r[o[:k]] = True
    return r


# ---------------------------------------------------------------- por anúncio
def por_anuncio(win: pd.DataFrame, be_de, marca, preco: dict | None = None) -> tuple[pd.DataFrame, dict]:
    """Uma linha por anúncio (somando as campanhas por onde passou) com retorno esperado, intervalo e segmento.

    be_de: função marca → ROAS de equilíbrio (1 ÷ margem após incrementalidade) ou None se a margem não foi informada.
    marca: função título → marca. preco: número do anúncio → preço unitário (do relatório de publicações), usado como ponto de partida do ticket.
    Câmera de R$ 1.800 não pode herdar o ticket médio de uma campanha de R$ 280: sem o preço próprio, o retorno esperado dela sairia 6x menor."""
    pr = preco or {}
    rows = win.assign(faixa=[faixa(pr.get(i)) for i in win.idn])
    pri, pri_g = priors(rows)
    teto = teto_ticket(rows)
    # campanha principal do anúncio: a de maior investimento; se não gastou, a que está ativa
    rows = rows.assign(_ord=rows.status.map(STATUS_ORDEM).fillna(9))
    princ = rows.sort_values(["inv", "_ord"], ascending=[False, True]).drop_duplicates("id").set_index("id").camp
    st_ad = rows.sort_values("_ord").drop_duplicates("id").set_index("id").status
    g = rows.groupby("id").agg(idn=("idn", "first"), titulo=("titulo", "first"), imp=("imp", "sum"), cli=("cli", "sum"), inv=("inv", "sum"), rec=("rec", "sum"),
                               rec_d=("rec_d", "sum"), rec_i=("rec_i", "sum"), vd=("vd", "sum"), vi=("vi", "sum"), vendas=("vendas", "sum"),
                               n_camp=("camp", "nunique")).reset_index()
    g["camp"] = g.id.map(princ)
    g["status"] = g.id.map(st_ad)
    g["marca"] = g.titulo.map(marca)
    g["be"] = g.marca.map(be_de).astype(float)
    # venda de ticket muito acima do típico: não é cortada do modelo (é venda real), mas é sinalizada: poucas vendas assim movem o ROAS
    g["atip"] = (g.vendas > 0) & (g.rec / g.vendas.where(g.vendas > 0, 1) > teto)
    g["rec_limpa"] = np.where(g.atip, g.vendas * teto, g.rec)

    # médias por campanha (cleaned) para a prior de ticket e CPC
    c_tk = {c: div(x.rec.sum(), x.vendas.sum()) for c, x in g.groupby("camp") if x.vendas.sum() > 0}
    c_cpc = {c: div(x.inv.sum(), x.cli.sum()) for c, x in g.groupby("camp") if x.cli.sum() > 0}
    tk_g = div(g.rec.sum(), g.vendas.sum()) or 1.0
    cpc_g = div(g.inv.sum(), g.cli.sum()) or 0.2
    fx = [faixa(pr.get(i)) for i in g.idn]
    pk = [prior_de(pri, pri_g, c, f) for c, f in zip(g.camp, fx)]
    p0, kap = np.array([x[0] for x in pk]), np.array([x[1] for x in pk])
    g["faixa"] = fx
    tk0 = np.array([pr.get(i) or c_tk.get(c, tk_g) for i, c in zip(g.idn, g.camp)])
    g["preco"] = [pr.get(i) for i in g.idn]
    cpc0 = np.array([c_cpc.get(c, cpc_g) for c in g.camp])
    cli, vend = g.cli.to_numpy(float), g.vendas.to_numpy(float)
    s = np.minimum(vend, cli)
    a, b = p0 * kap + s, (1 - p0) * kap + (cli - s)
    g["p0"], g["kappa"] = p0, kap
    g["cvr_post"] = a / (a + b)
    ticket = (g.rec.to_numpy(float) + K_TICKET * tk0) / (vend + K_TICKET)
    cpc = (g.inv.to_numpy(float) + K_CPC * cpc0) / (cli + K_CPC)
    g["ticket_post"], g["cpc_post"] = ticket, cpc
    fator = ticket / cpc
    g["roas_esp"] = g.cvr_post * fator
    for q, nome in zip(Q, ("p10", "p50", "p90")):
        g[f"roas_{nome}"] = st.beta.ppf(q, a, b) * fator

    # observados
    g["cpc"] = np.where(cli > 0, g.inv / np.where(cli > 0, cli, 1), np.nan)
    g["ctr"] = np.where(g.imp > 0, g.cli / np.where(g.imp > 0, g.imp, 1), np.nan)
    g["cvr"] = np.where(cli > 0, vend / np.where(cli > 0, cli, 1), np.nan)
    g["ticket"] = np.where(vend > 0, g.rec / np.where(vend > 0, vend, 1), np.nan)
    g["roas"] = np.where(g.inv > 0, g.rec / np.where(g.inv > 0, g.inv, 1), np.nan)
    g["roas_dir"] = np.where(g.inv > 0, g.rec_d / np.where(g.inv > 0, g.inv, 1), np.nan)
    g["ind"] = np.where(g.rec > 0, g.rec_i / np.where(g.rec > 0, g.rec, 1), np.nan)

    # testes contra a taxa da campanha (só com cliques suficientes), com correção para muitos testes
    ok = (cli >= MIN_CLI) & (g.inv.to_numpy() > 0)
    p_baixo = np.where(ok, st.binom.cdf(s, np.maximum(cli, 1), p0), 1.0)
    p_alto = np.where(ok, st.binom.sf(s - 1, np.maximum(cli, 1), p0), 1.0)
    g["p_baixo"], g["p_alto"] = p_baixo, p_alto
    g["sig_baixo"] = False
    g["sig_alto"] = False
    g.loc[ok, "sig_baixo"] = bh(p_baixo[ok])
    g.loc[ok, "sig_alto"] = bh(p_alto[ok])
    # cliques para “zero” virar prova: (1−p0)^n < 5%
    g["cli_prova"] = np.ceil(np.log(ALFA_ZERO) / np.log(1 - np.minimum(p0, 0.5))).clip(1, 5000)
    g["cli_faltam"] = np.maximum(0.0, g.cli_prova - g.cli)
    g["custo_decidir"] = g.cli_faltam * g.cpc_post

    # margem mínima para o anúncio pagar a si mesmo: 1 ÷ (ROAS esperado × incrementalidade). Não depende de a margem ter sido informada.
    g["margem_min"] = np.where(g.roas_esp > 0, 1 / np.where(g.roas_esp > 0, g.roas_esp, 1), np.nan)
    seg = []
    for r in g.itertuples():
        be = None if r.be != r.be else r.be
        if r.inv <= 0:
            seg.append("parado")
        elif r.vendas == 0 and r.cli >= r.cli_prova:
            seg.append("zero")
        elif be and r.roas_esp < be:
            seg.append("abaixo")  # o retorno esperado não paga a margem (com margem informada)
        elif r.vendas == 0:
            seg.append("zero_duvida")
        elif r.sig_alto and (not be or r.roas_p10 >= be):
            seg.append("acima")
        else:
            seg.append("ok")
    g["seg"] = seg
    g["certeza_abaixo"] = (g.seg == "abaixo") & (g.roas_p90 < g.be)
    # receita que o modelo ainda espera desses anúncios (cliques × taxa esperada × ticket): o que se arrisca perder ao tirá-los
    g["rec_esp"] = g.cli * g.cvr_post * g.ticket_post
    return g, dict(prior_conta=pri_g, priors=pri, teto_ticket=teto, n_testes=int(ok.sum()))


# ---------------------------------------------------------------- por campanha
def por_campanha(win: pd.DataFrame, n_boot: int = 400, seed: int = 7) -> pd.DataFrame:
    """Campanha com métricas, decomposição do ROAS contra a conta e intervalo do ROAS por bootstrap dos anúncios."""
    tot = metricas(win.inv.sum(), win.rec.sum(), win.cli.sum(), win.imp.sum(), win.vendas.sum(), win.rec_i.sum())
    rng = np.random.default_rng(seed)
    out = []
    for c, g in win.groupby("camp"):
        m = metricas(g.inv.sum(), g.rec.sum(), g.cli.sum(), g.imp.sum(), g.vendas.sum(), g.rec_i.sum())
        act = g[(g.inv > 0) | (g.rec > 0)]
        lo = mid = hi = None
        if len(act) >= 5 and m["inv"] > 0:
            iv, rv = act.inv.to_numpy(float), act.rec.to_numpy(float)
            ix = rng.integers(0, len(act), (n_boot, len(act)))
            si = iv[ix].sum(1)
            r = np.where(si > 0, rv[ix].sum(1) / np.where(si > 0, si, 1), np.nan)
            lo, mid, hi = (float(np.nanquantile(r, q)) for q in Q)
        # ROAS_c / ROAS_conta = (cvr_c/cvr) × (ticket_c/ticket) ÷ (cpc_c/cpc)
        f = {}
        if m["inv"] > 0 and m["vendas"] > 0 and tot["cvr"] and tot["ticket"] and tot["cpc"] and m["cpc"]:
            f = dict(f_cvr=m["cvr"] / tot["cvr"], f_ticket=m["ticket"] / tot["ticket"], f_cpc=tot["cpc"] / m["cpc"])
        out.append(dict(camp=c, n_ads=int(act.id.nunique()), n_ads_total=int(g.id.nunique()), roas_lo=lo, roas_mid=mid, roas_hi=hi, **m, **f))
    return pd.DataFrame(out).sort_values("inv", ascending=False).reset_index(drop=True)


def alavanca(c: dict) -> tuple[str, str, bool] | None:
    """O fator que mais separa o ROAS da campanha do ROAS da conta. Abaixo da conta: o pior fator é onde mexer; acima: o melhor é o ponto forte.
    Devolve (chave, texto, é_problema)."""
    f = {"f_cvr": c.get("f_cvr"), "f_ticket": c.get("f_ticket"), "f_cpc": c.get("f_cpc")}
    if any(v is None or v <= 0 for v in f.values()):
        return None
    nomes = {"f_cvr": ("conversão", "baixa", "alta"), "f_ticket": ("ticket", "baixo", "alto"), "f_cpc": ("custo por clique", "alto", "baixo")}
    lg = {k: math.log(v) for k, v in f.items()}
    problema = sum(lg.values()) < 0
    k = min(lg, key=lambda x: lg[x]) if problema else max(lg, key=lambda x: lg[x])
    n, ruim, bom = nomes[k]
    return (k, f"{n} {ruim if problema else bom}", problema)


# ---------------------------------------------------------------- elasticidade do investimento (série semanal das campanhas)
def elasticidade(camp_semanal: pd.DataFrame, nivel: float = 0.90) -> dict | None:
    """Quanto a receita responde ao investimento: log(receita) = α_campanha + b·log(investimento).

    Estimador de efeitos fixos por campanha (usa só a variação dentro de cada campanha ao longo das semanas).
    b = 1: receita cresce na mesma proporção do gasto; b < 1: retornos decrescentes; b > 1: ganho de escala.
    Com poucas semanas por campanha o intervalo é largo; a sazonalidade (gasto e demanda sobem juntos) tende a inflar b."""
    w = camp_semanal.groupby(["camp", "de"]).agg(inv=("inv", "sum"), rec=("rec", "sum")).reset_index()
    w = w[(w.inv >= 10) & (w.rec > 0)]
    w = w[w.groupby("camp").de.transform("count") >= 4].copy()
    if len(w) < 12 or w.camp.nunique() < 2:
        return None
    w["ly"], w["lx"] = np.log(w.rec), np.log(w.inv)
    x = (w.lx - w.groupby("camp").lx.transform("mean")).to_numpy()
    y = (w.ly - w.groupby("camp").ly.transform("mean")).to_numpy()
    sxx = float((x * x).sum())
    if sxx <= 0:
        return None
    b = float((x * y).sum() / sxx)
    n, k = len(w), w.camp.nunique()
    gl = n - k - 1
    se = math.sqrt(float(((y - b * x) ** 2).sum()) / gl / sxx)
    t = float(st.t.ppf(0.5 + nivel / 2, gl))
    lo, hi = b - t * se, b + t * se
    clamp = lambda v: float(min(1.3, max(0.3, v)))  # noqa: E731
    return dict(b=clamp(b), b_lo=clamp(lo), b_hi=clamp(hi), b_bruto=b, se=se, n=int(n), camps=int(k), nivel=nivel,
                satura=hi < 1.0, escala=lo > 1.0)


# ---------------------------------------------------------------- cenário de investimento
def efeito(rec0: float, inv0: float, delta: float, b: float) -> tuple[float, float]:
    """(Δreceita, Δinvestimento) ao mudar o gasto em `delta` (fração) com elasticidade b: rec = rec0 × (1+Δ)^b."""
    return rec0 * ((1 + delta) ** b - 1), inv0 * delta


def simular(camps: list[dict], deltas: dict[str, float], el: dict, margem: float | None, incr: float, n: int = 4000, seed: int = 11,
            eficiencia_nova: float = 1.0) -> dict:
    """Receita, investimento e (se há margem) lucro de um conjunto de mudanças de gasto por campanha.

    camps: [{camp, inv, rec, roas_lo, roas_mid, roas_hi}], com `rec` = receita esperada no período (investimento × ROAS esperado, já encolhido).
    O intervalo vem de duas fontes: a elasticidade b (compartilhada, distribuição t) e a persistência do ROAS de cada campanha (intervalo do ROAS esperado).
    eficiencia_nova < 1 testa o caso pessimista: o dinheiro novo rende essa fração do que o dinheiro atual rende (o leilão entrega primeiro os melhores cliques).
    Devolve p10, p50, p90 e a chance de o resultado ser positivo."""
    rng = np.random.default_rng(seed)
    se_b = max(el["se"], 1e-6)
    b = np.clip(rng.normal(el["b_bruto"], se_b, n), 0.3, 1.3)
    d_rec = np.zeros(n)
    d_inv = 0.0
    for c in camps:
        d = deltas.get(c["camp"], 0.0)
        if not d or not c["inv"]:
            continue
        mult = np.ones(n)
        if c.get("roas_lo") is not None and c.get("roas_hi") is not None and c.get("roas_mid"):
            sd = max((c["roas_hi"] - c["roas_lo"]) / (2 * 1.2816), 1e-9)
            mult = np.clip(rng.normal(c["roas_mid"], sd, n) / c["roas_mid"], 0.2, 3.0)
        ganho = c["rec"] * mult * ((1 + d) ** b - 1)
        d_rec += ganho * (eficiencia_nova if d > 0 else 1.0)
        d_inv += c["inv"] * d
    res = dict(d_inv=d_inv, d_rec=dict(zip(("p10", "p50", "p90"), (float(np.quantile(d_rec, q)) for q in Q))), p_rec_pos=float((d_rec > 0).mean()))
    if margem:
        lucro = incr * margem * d_rec - d_inv
        res["d_lucro"] = dict(zip(("p10", "p50", "p90"), (float(np.quantile(lucro, q)) for q in Q)))
        res["p_lucro_pos"] = float((lucro > 0).mean())
    return res


def tabela_equilibrio(g: pd.DataFrame, margens=(0.10, 0.15, 0.20, 0.30, 0.40), incr: float = 1.0) -> list[dict]:
    """Para cada margem possível: ROAS de equilíbrio e quanto do investimento está em anúncios cujo retorno esperado fica abaixo dele
    (esperado) e em anúncios em que o limite favorável do intervalo também fica abaixo (comprovado). Responde “e se a minha margem for X?”
    sem exigir que a margem tenha sido informada."""
    ativos = g[g.inv > 0]
    out = []
    for m in margens:
        be = 1 / (m * incr)
        esp = ativos[ativos.roas_esp < be]
        prov = ativos[(ativos.roas_p90 < be) | ((ativos.vendas == 0) & (ativos.cli >= ativos.cli_prova))]
        out.append(dict(margem=m, be=be, n_esp=int(len(esp)), inv_esp=float(esp.inv.sum()), share_esp=div(esp.inv.sum(), ativos.inv.sum()),
                        rec_esp=float(esp.rec.sum()), n_prov=int(len(prov)), inv_prov=float(prov.inv.sum()), share_prov=div(prov.inv.sum(), ativos.inv.sum())))
    return out


def encolher_roas(cc: pd.DataFrame) -> pd.DataFrame:
    """ROAS esperado para o próximo período: o ROAS medido de cada campanha puxado para o da conta na proporção da sua incerteza
    (empirical Bayes normal–normal). Campanha com poucos anúncios ou intervalo largo herda mais da conta: evita perseguir ruído."""
    c = cc.copy()
    inv_tot = float(c.inv.sum())
    mu = float(c.rec.sum() / inv_tot) if inv_tot else 0.0
    x = c.roas_mid.where(c.roas_mid.notna(), c.roas).astype(float)
    s = ((c.roas_hi - c.roas_lo) / (2 * 1.2816)).astype(float)
    s = s.where(s.notna() & (s > 0), max(mu, 1.0))
    ok = (c.inv >= 50) & x.notna()
    tau2 = max(float(np.var(x[ok], ddof=1)) - float((s[ok] ** 2).mean()), (0.1 * mu) ** 2) if ok.sum() >= 3 else (0.25 * mu) ** 2
    w = tau2 / (tau2 + s ** 2)
    fut = w * x.fillna(mu) + (1 - w) * mu
    sd = np.sqrt(w) * s
    c["roas_fut"], c["fut_lo"], c["fut_hi"], c["peso_campanha"] = fut, (fut - 1.2816 * sd).clip(lower=0), fut + 1.2816 * sd, w
    c.attrs["mu"], c.attrs["tau2"] = mu, tau2
    return c
