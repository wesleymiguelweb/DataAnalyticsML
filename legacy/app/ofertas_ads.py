"""Ofertas do Mercado Ads: campanha sugerida com bônus, por tempo limitado. O app avalia, monta o plano com datas, acompanha e avisa.

Sem API: o app não vê a campanha ao vivo. Ele lê o que você registra (anúncios, ROAS sugerido, orçamento, bônus, término) e os
relatórios que você já envia:
    anúncios patrocinados → de que campanha cada anúncio sai, quanto ele gastou e vendeu, quais gastaram sem vender
    campanhas (semanal)   → quanto o ROAS real fica do objetivo na sua conta; acompanhamento da campanha nova pelo nome
    vendas do ML          → quanto sobra de cada R$ vendido da marca, para o ROAS de empate
    grade do Orçamento    → verba da marca no mês

As contas, em palavras:
    ROAS de empate   = 1 ÷ (sobra da marca − custo do produto). Ex.: sobram R$ 55 de cada R$ 100 e o produto custa R$ 45:
                       restam R$ 10 para o anúncio; gastar R$ 10 para vender R$ 100 é ROAS 10x, o empate.
    Objetivo × real  = ROAS real ÷ ROAS objetivo de cada campanha da conta, nas últimas 4 semanas do relatório. A mediana diz
                       quanto do objetivo vira resultado. Objetivo para chegar no alvo = alvo ÷ essa mediana.
"""
from __future__ import annotations

import math
import re
import uuid
from datetime import date, timedelta
from typing import Any

import pandas as pd

from . import ads_base as AB
from . import blocks as B
from .blocks import col, kpi
from .clock import hoje
from .ctx import Ctx
from .stats import div

STATUS = {"avaliando": "Avaliando", "ativa": "Ativa", "encerrada": "Encerrada", "recusada": "Recusada"}
REGRAS = {"pode": "Posso mudar o ROAS e manter o bônus", "nao_pode": "Mudar o ROAS faz perder o bônus", "nao_sei": "Ainda não li as condições"}
MIN_GASTO_RAZAO = 100.0  # campanha com menos gasto que isso nas 4 semanas não entra na razão objetivo × real
DIAS_APRENDIZADO = 3


# ------------------------------------------------------------------ dados salvos
def _num(v: Any, nome: str, minimo: float = 0.0, obrigatorio: bool = False) -> float | None:
    if v is None or (isinstance(v, str) and v.strip() == ""):
        if obrigatorio:
            raise ValueError(f"{nome}: obrigatório")
        return None
    if isinstance(v, str):
        v = v.strip().replace("R$", "").replace("x", "").replace("%", "").strip()
        v = v.replace(".", "").replace(",", ".") if "," in v else v
    try:
        x = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"{nome}: “{v}” não é número") from None
    if not math.isfinite(x) or x < minimo:
        raise ValueError(f"{nome}: precisa ser maior ou igual a {minimo:g}")
    return x


def _data(v: Any, nome: str) -> str:
    s = str(v or "").strip()[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        raise ValueError(f"{nome}: data no formato AAAA-MM-DD")
    pd.Timestamp(s)
    return s


def normaliza_oferta(o: dict) -> dict:
    nome = str(o.get("nome") or "").strip()
    if not nome:
        raise ValueError("Dê um nome à oferta (ex.: “Sugerida Polaroid, bônus R$ 177”)")
    anuncios = []
    for a in o.get("anuncios") or []:
        d = re.sub(r"\D", "", str(a))
        if d and d not in anuncios:
            anuncios.append(d)
    ini, fim = _data(o.get("inicio") or hoje().isoformat(), f"{nome}: início"), _data(o.get("fim"), f"{nome}: término")
    if fim < ini:
        raise ValueError(f"{nome}: o término vem antes do início")
    status = o.get("status") or "avaliando"
    regra = o.get("bonus_regra") or "nao_sei"
    if status not in STATUS or regra not in REGRAS:
        raise ValueError(f"{nome}: situação ou regra do bônus inválida")
    custo = _num(o.get("custo_pct"), f"{nome}: custo do produto (%)")
    if custo is not None and custo >= 100:
        raise ValueError(f"{nome}: custo do produto é % do preço, abaixo de 100")
    origem = {str(k): str(v) for k, v in (o.get("origem") or {}).items() if re.sub(r"\D", "", str(k)) in anuncios}
    return dict(id=str(o.get("id") or uuid.uuid4().hex[:10]), nome=nome, nome_ml=str(o.get("nome_ml") or "").strip(), marca=str(o.get("marca") or "").strip(),
                anuncios=anuncios, origem=origem, inicio=ini, fim=fim,
                roas_sugerido=_num(o.get("roas_sugerido"), f"{nome}: ROAS sugerido", 0.1, True),
                orcamento_dia=_num(o.get("orcamento_dia"), f"{nome}: orçamento diário", 0.0, True),
                bonus=_num(o.get("bonus"), f"{nome}: bônus", 0.0) or 0.0,
                roas_alvo=_num(o.get("roas_alvo"), f"{nome}: ROAS real que você quer", 0.1, True),
                roas_usado=_num(o.get("roas_usado"), f"{nome}: ROAS objetivo que você colocou", 0.1),
                custo_pct=custo, bonus_regra=regra, status=status, devolvido=bool(o.get("devolvido")))


def normaliza(body: dict) -> dict:
    return dict(ofertas=[normaliza_oferta(o) for o in (body or {}).get("ofertas") or []])


def salvas(ctx) -> list[dict]:
    return list((getattr(ctx, "ofertas", None) or {}).get("ofertas") or [])


# ------------------------------------------------------------------ anúncios e campanhas da conta
def campanhas_atuais(ctx) -> pd.DataFrame:
    """Última situação de cada campanha no relatório semanal: status, orçamento, ROAS objetivo; e o real das últimas 4 semanas."""
    def f():
        ca = ctx.ds("campanhas")
        if ca is None or ca.df is None or ca.df.empty:
            return pd.DataFrame(columns=["camp", "status", "orc", "obj", "inv", "rec", "real", "razao"])
        df = ca.df.copy()
        for c in ("status", "orc", "obj"):
            if c not in df:
                df[c] = None
        ult = df.sort_values("ate").groupby("camp").agg(status=("status", "last"), orc=("orc", "last"), obj=("obj", "last"), ate=("ate", "last"))
        fim = pd.Timestamp(df.ate.max())
        rec = df[pd.to_datetime(df.de) >= fim - pd.Timedelta(days=27)].groupby("camp").agg(inv=("inv", "sum"), rec=("rec", "sum"))
        out = ult.join(rec, how="left").reset_index()
        out["real"] = [div(r, i) if i else None for r, i in zip(out.rec, out.inv)]
        out["razao"] = [div(r, o) if (r is not None and o and o == o and o > 0) else None for r, o in zip(out.real, pd.to_numeric(out.obj, errors="coerce"))]
        return out
    return AB._memo(ctx, "of_camp", f)


def razao_objetivo(ctx) -> dict:
    """Quanto do ROAS objetivo vira ROAS real na sua conta: mediana e faixa (25% a 75%) das campanhas com gasto relevante."""
    C = campanhas_atuais(ctx)
    # só campanhas ativas: numa pausada, o objetivo que ficou no relatório pode não ser o que valeu no período
    ok = C[(C.inv.fillna(0) >= MIN_GASTO_RAZAO) & C.razao.notna() & C.status.fillna("").astype(str).str.lower().str.startswith("ativ")]
    if len(ok) < 3:
        return dict(med=1.0, lo=1.0, hi=1.0, n=len(ok), C=ok, suficiente=False)
    r = ok.razao.astype(float)
    return dict(med=float(r.median()), lo=float(r.quantile(0.25)), hi=float(r.quantile(0.75)), n=len(ok), C=ok.sort_values("obj"), suficiente=True)


def anuncios(ctx) -> pd.DataFrame:
    """Todos os anúncios que o app conhece: os do relatório de Ads (com campanha, gasto e venda) e os das publicações (sem Ads)."""
    def f():
        rows: dict[str, dict] = {}
        aa = ctx.ds("ads_anuncio")
        C = campanhas_atuais(ctx).set_index("camp") if len(campanhas_atuais(ctx)) else None
        if aa is not None and aa.df is not None and not aa.df.empty:
            df = aa.df.copy()
            for c, v in (("camp", ""), ("titulo", ""), ("vendas", 0.0), ("rec", 0.0)):
                if c not in df:
                    df[c] = v
            por_camp = df.groupby(["idn", "camp"]).inv.sum().reset_index().sort_values("inv").drop_duplicates("idn", keep="last").set_index("idn").camp
            g = df.groupby("idn").agg(titulo=("titulo", "first"), gasto=("inv", "sum"), rec=("rec", "sum"), vendas=("vendas", "sum")).reset_index()
            for r in g.itertuples(index=False):
                camp = str(por_camp.get(r.idn, ""))
                rows[r.idn] = dict(idn=r.idn, titulo=str(r.titulo or ""), campanha=camp, gasto=float(r.gasto), rec=float(r.rec), vendas=float(r.vendas))
        pub = ctx.ds("publicacoes")
        if pub is not None and pub.df is not None and not pub.df.empty:
            from . import cadastro as CD
            from .tab_sku import _prepara
            P0 = _prepara(pub.df, CD.ean_dos_anuncios(getattr(ctx, "cadastro", None) or {}))
            for r in P0.groupby("idn").agg(titulo=("titulo", "first")).reset_index().itertuples(index=False):
                rows.setdefault(r.idn, dict(idn=r.idn, titulo=str(r.titulo or ""), campanha="", gasto=0.0, rec=0.0, vendas=0.0))
        A = pd.DataFrame(list(rows.values()), columns=["idn", "titulo", "campanha", "gasto", "rec", "vendas"])
        if not len(A):
            return A.assign(marca="", roas=None, obj=None, status_camp="")
        A["marca"] = [AB.marca_do_anuncio(ctx, i)[0] for i in A.idn]
        A["roas"] = [div(r, g) if g else None for r, g in zip(A.rec, A.gasto)]
        A["obj"] = [float(C.at[c, "obj"]) if (C is not None and c in C.index and pd.notna(C.at[c, "obj"])) else None for c in A.campanha]
        A["status_camp"] = [str(C.at[c, "status"] or "") if (C is not None and c in C.index and pd.notna(C.at[c, "status"])) else "" for c in A.campanha]
        return A.sort_values("gasto", ascending=False).reset_index(drop=True)
    return AB._memo(ctx, "of_anuncios", f)


def _sobra_marca(ctx, marca: str) -> dict | None:
    """Sobra de cada R$ vendido da marca no ML (antes do produto e do Ads) e k = efetiva ÷ bruta, das vendas exportadas."""
    from . import tab_orcamento as TO
    d = TO.salvo(ctx)
    try:
        eco = TO.economia_ml(ctx, d, TO.ads_ml_por_marca(ctx, d))
    except Exception:  # noqa: BLE001 — sem vendas suficientes: o empate fica sem número, a tela diz o motivo
        return None
    if eco is None or eco["E"].empty or marca not in set(eco["E"].marca):
        return None
    r = eco["E"].set_index("marca").loc[marca]
    return dict(sobra=float(r.sobra), k=float(r.efetiva / r.receita) if r.receita else 1.0, de=eco.get("de"), ate=eco.get("ate"))


# ------------------------------------------------------------------ avaliação de uma oferta
def _q(n: int, um: str, varios: str) -> str:
    return f"{n} {um if n == 1 else varios}"


def _d(s: str) -> date:
    return pd.Timestamp(s).date()


def _dt(d: date | str) -> str:
    d = _d(d) if isinstance(d, str) else d
    return d.strftime("%d/%m")


def acompanhamento(ctx, o: dict) -> dict | None:
    """A campanha da oferta no relatório semanal, pelo nome que ela tem no Mercado Ads."""
    if not o.get("nome_ml"):
        return None
    ca = ctx.ds("campanhas")
    if ca is None or ca.df is None or ca.df.empty:
        return None
    alvo = AB._txt(o["nome_ml"])
    x = ca.df[[AB._txt(c) == alvo for c in ca.df.camp]]
    if not len(x):
        return dict(achou=False)
    inv, rec = float(x.inv.sum()), float(x.rec.sum())
    de, ate = str(x.de.min())[:10], str(x.ate.max())[:10]
    return dict(achou=True, inv=inv, rec=rec, real=div(rec, inv) if inv else None, de=de, ate=ate,
                dias=(pd.Timestamp(ate) - pd.Timestamp(max(de, o["inicio"]))).days + 1)


def avaliar(ctx, o: dict) -> dict:
    A = anuncios(ctx).set_index("idn") if len(anuncios(ctx)) else pd.DataFrame()
    sel = [dict(A.loc[i].to_dict(), idn=i) if i in A.index else dict(idn=i, titulo="(não está nos relatórios enviados)", campanha="", gasto=0.0, rec=0.0,
                                                                     vendas=0.0, marca="", roas=None, obj=None, status_camp="") for i in o["anuncios"]]
    S = pd.DataFrame(sel)
    for i in o["anuncios"]:  # campanha de onde o anúncio sai: a registrada ao salvar vale sobre o relatório de hoje
        if o["origem"].get(i):
            S.loc[S.idn == i, "campanha"] = o["origem"][i]
    gasto = float(S.gasto.sum()) if len(S) else 0.0
    rec = float(S.rec.sum()) if len(S) else 0.0
    roas_atual = div(rec, gasto) if gasto else None
    sem_venda = S[(S.gasto > 0) & (S.vendas <= 0)].sort_values("gasto", ascending=False) if len(S) else S
    R = razao_objetivo(ctx)
    obj_rec = max(1, math.ceil(o["roas_alvo"] / R["med"])) if R["med"] else math.ceil(o["roas_alvo"])
    real_sug = o["roas_sugerido"] * R["med"]
    faixa_sug = (o["roas_sugerido"] * R["lo"], o["roas_sugerido"] * R["hi"])
    ini, fim = _d(o["inicio"]), _d(o["fim"])
    dias = (fim - ini).days + 1
    gasto_max = o["orcamento_dia"] * dias
    marca = o.get("marca") or (S.marca.mode().iloc[0] if len(S) and S.marca.notna().any() and (S.marca != "").any() else "")
    sob = _sobra_marca(ctx, marca) if marca else None
    from . import tab_orcamento as TO
    custo = o.get("custo_pct")
    if custo is None and marca:
        custo = (TO.salvo(ctx).get("custo_pct") or {}).get(marca)
    margem_ads = (sob["sobra"] - custo / 100 * sob["k"]) if (sob and custo is not None) else None
    empate = (1 / margem_ads) if margem_ads and margem_ads > 0 else None
    # verba da marca no ML no mês do término contra o ritmo do último mês fechado
    mes = fim.strftime("%Y-%m")
    verba = (AB.grade(ctx, mes, "orcamento").get(marca) or {}).get(AB.ML) if marca else None
    mp = AB.mes_padrao(ctx)
    R_m = AB.ml_marcas(ctx, mp)["R"] if marca else None
    gasto_ritmo = None
    if R_m is not None and len(R_m) and marca in set(R_m.marca):
        g0 = R_m.set_index("marca").at[marca, "gasto"]
        gasto_ritmo = float(g0) if pd.notna(g0) else None
    # decisão
    regra = o["bonus_regra"]
    abaixo_empate_sug = empate is not None and real_sug < empate
    perde_vs_atual = roas_atual is not None and real_sug < 0.8 * roas_atual
    alvo_abaixo_empate = empate is not None and o["roas_alvo"] < empate
    if regra == "nao_pode":
        if abaixo_empate_sug:
            veredito, tom = "Recusar", "alto"
        elif perde_vs_atual:
            veredito, tom = "Recusar, a não ser que o objetivo seja volume", "warn"
        else:
            veredito, tom = "Aceitar como está", "ok"
    elif regra == "pode":
        veredito, tom = (f"Aceitar e mudar o ROAS objetivo para {obj_rec}x", "warn" if alvo_abaixo_empate else "ok")
    else:
        veredito, tom = "Ler as condições do bônus antes de decidir", "warn"
    origem = S.groupby(S.campanha.replace("", "sem campanha")).idn.count().sort_values(ascending=False) if len(S) else pd.Series(dtype=int)
    return dict(o=o, S=S, gasto=gasto, rec=rec, roas_atual=roas_atual, sem_venda=sem_venda, R=R, obj_rec=obj_rec, real_sug=real_sug, faixa_sug=faixa_sug,
                dias=dias, gasto_max=gasto_max, bonus_pct=div(o["bonus"], gasto_max) if gasto_max else None, marca=marca, sob=sob, custo=custo,
                margem_ads=margem_ads, empate=empate, verba=verba, mes=mes, mes_ritmo=mp, gasto_ritmo=gasto_ritmo, veredito=veredito, tom=tom,
                abaixo_empate_sug=abaixo_empate_sug, perde_vs_atual=perde_vs_atual, alvo_abaixo_empate=alvo_abaixo_empate, origem=origem,
                acomp=acompanhamento(ctx, o))


def passos(ctx, av: dict) -> list[dict]:
    """O plano com datas. Feito/hoje/próximo pela data de hoje; a devolução fica feita quando você marca."""
    o = av["o"]
    ini, fim, h = _d(o["inicio"]), _d(o["fim"]), hoje()
    obj = o.get("roas_usado") or av["obj_rec"]
    destinos = ", ".join(f"{_q(int(n), 'anúncio', 'anúncios')} para {c}" for c, n in av["origem"].items()) or "os anúncios para as campanhas de antes"
    ps = []
    if o["bonus_regra"] == "nao_sei":
        ps.append((ini, "Ler as condições do bônus", "Abra o link de condições no aviso do Mercado Ads. A pergunta que decide: mudar o ROAS objetivo "
                                                     "ou tirar anúncios faz perder o bônus? Depois, marque a resposta nesta oferta."))
    if o["bonus_regra"] == "pode":
        ps.append((ini, f"Ativar e mudar o ROAS objetivo para {obj:g}x",
                   f"Na sua conta, o ROAS real fica em média {B.pc(av['R']['med'], 0)} do objetivo. Objetivo de {obj:g}x tende a dar perto de "
                   f"{B.n(obj * av['R']['med'], 1)}x real, o seu alvo de {o['roas_alvo']:g}x. Mantenha o orçamento de {B.brl(o['orcamento_dia'])}/dia: com "
                   f"objetivo alto, ele não vira gasto."))
    elif o["bonus_regra"] == "nao_pode" and not av["veredito"].startswith("Recusar"):
        ps.append((ini, f"Ativar como está ({o['roas_sugerido']:g}x)", "Mudar o objetivo faz perder o bônus. Acompanhe o ROAS real a partir do 3º dia."))
    if len(av["sem_venda"]):
        ps.append((ini, f"Tirar {_q(len(av['sem_venda']), 'anúncio que gastou', 'anúncios que gastaram')} sem vender",
                   "Estão na lista “Anúncios que gastaram sem vender”. Tire só se isso não fizer perder o bônus."))
    ps.append((ini + timedelta(days=DIAS_APRENDIZADO), "Conferir o ROAS real",
               f"Exporte o relatório de campanhas da semana e envie em Dados. O app procura a campanha pelo nome “{o['nome_ml'] or 'informe o nome no Mercado Ads'}”. "
               f"Abaixo de {B.n(o['roas_alvo'] * 0.8, 1)}x, suba o objetivo em 3 pontos; acima de {B.n(o['roas_alvo'] * 1.2, 1)}x gastando pouco, desça 3."))
    ps.append((fim, "Último dia da oferta", "O bônus vale até hoje. Não estenda a campanha sem refazer a conta."))
    ps.append((fim + timedelta(days=1), "Devolver os anúncios às campanhas de antes",
               f"Mova {destinos}. Campanha pausada não roda: se a de origem estiver pausada, use a ativa da mesma marca. "
               "Depois, marque “anúncios devolvidos” nesta oferta."))
    out = []
    for d, oque, como in sorted(ps, key=lambda x: x[0]):
        if oque.startswith("Devolver") and o.get("devolvido"):
            sit = "feito"
        elif d < h:
            sit = "passou"
        elif d == h:
            sit = "hoje"
        else:
            sit = "próximo"
        out.append(dict(data=_dt(d), quando=d.isoformat(), oque=oque, como=como, situacao=sit))
    return out


# ------------------------------------------------------------------ avisos (popup)
def _aviso(aid, nivel, titulo, aconteceu, importa, fazer, link="ofertas_ads", quando=None) -> dict:
    return dict(id=aid, nivel=nivel, titulo=titulo, aconteceu=aconteceu, importa=importa, fazer=fazer if isinstance(fazer, list) else [fazer],
                link=link, quando=quando or hoje().isoformat())


def avisos(ctx) -> list[dict]:
    """O que pede ação agora: ofertas que terminam ou terminaram, ROAS real abaixo do alvo, marca gastando acima da verba,
    relatório de campanhas velho para acompanhar. Nível: critico | atencao | info."""
    h = hoje()
    out: list[dict] = []
    for o in salvas(ctx):
        if o["status"] not in ("avaliando", "ativa"):
            continue
        av = avaliar(ctx, o)
        fim, ini = _d(o["fim"]), _d(o["inicio"])
        faltam = (fim - h).days
        destinos = "; ".join(f"{_q(int(n), 'anúncio', 'anúncios')} para {c}" for c, n in av["origem"].items()) or "os anúncios para as campanhas de antes"
        if o["status"] == "avaliando" and faltam >= 0:
            out.append(_aviso(f"oferta-{o['id']}-decidir", "critico" if faltam <= 2 else "atencao", f"Decida a oferta “{o['nome']}”",
                              f"A oferta está registrada e ainda não foi decidida. O bônus de {B.brl(o['bonus'])} vale até {_dt(fim)} "
                              f"({'hoje' if faltam == 0 else 'faltam ' + _q(faltam, 'dia', 'dias')}).",
                              f"Recomendação do app: {av['veredito'].lower()}. Esperar reduz os dias de campanha e o valor do bônus em relação ao gasto.",
                              ["Abra a oferta em Ofertas do Mercado Ads e leia o plano.", "Ao decidir, mude a situação para Ativa ou Recusada."]))
        if o["status"] == "ativa":
            if 0 <= faltam <= 2:
                out.append(_aviso(f"oferta-{o['id']}-fim", "atencao", f"“{o['nome']}” termina {'hoje' if faltam == 0 else 'em ' + _q(faltam, 'dia', 'dias')}",
                                  f"A campanha da oferta termina em {_dt(fim)}. Os {len(o['anuncios'])} anúncios saíram das campanhas de antes quando ela foi ativada.",
                                  "Quando a campanha acaba, os anúncios param de aparecer como patrocinados até voltarem para outra campanha. "
                                  "Cada dia parado é venda por Ads que deixa de acontecer.",
                                  [f"Em {_dt(fim + timedelta(days=1))}, mova {destinos}.", "Se a campanha de origem estiver pausada, use a ativa da mesma marca.",
                                   "Depois, marque “anúncios devolvidos” na oferta."]))
            if faltam < 0 and not o.get("devolvido"):
                out.append(_aviso(f"oferta-{o['id']}-devolver", "critico", f"Devolva os anúncios de “{o['nome']}”",
                                  f"A oferta terminou em {_dt(fim)}, há {_q(-faltam, 'dia', 'dias')}, e os anúncios ainda não foram marcados como devolvidos.",
                                  "Anúncio em campanha encerrada não aparece como patrocinado. Os que mais vendiam por Ads estão parados.",
                                  [f"Mova {destinos}.", "Marque “anúncios devolvidos” na oferta para este aviso sair."]))
            ac = av["acomp"]
            if (h - ini).days >= DIAS_APRENDIZADO and faltam >= 0:
                if ac is None or not ac.get("achou"):
                    out.append(_aviso(f"oferta-{o['id']}-relatorio-{h.isoformat()}", "info", f"Sem dados de “{o['nome']}” ainda",
                                      "O app não achou a campanha no relatório de campanhas enviado"
                                      + ("" if o.get("nome_ml") else ", porque o nome dela no Mercado Ads não foi informado") + ".",
                                      "Sem o relatório, não dá para saber se o ROAS real está no alvo antes de a oferta acabar.",
                                      ["Exporte o relatório de campanhas da semana e envie em Dados.",
                                       "Confira se o nome da campanha na oferta é igual ao do Mercado Ads."]))
                elif ac["real"] is not None and ac["real"] < 0.8 * o["roas_alvo"]:
                    atual = o.get("roas_usado") or av["obj_rec"]
                    out.append(_aviso(f"oferta-{o['id']}-roas-{ac['ate']}", "atencao", f"ROAS real abaixo do alvo em “{o['nome']}”",
                                      f"De {_dt(ac['de'])} a {_dt(ac['ate'])}, a campanha gastou {B.brl(ac['inv'])} e vendeu {B.brl(ac['rec'])}: ROAS real "
                                      f"{B.n(ac['real'], 1)}x, contra o alvo de {o['roas_alvo']:g}x.",
                                      "Abaixo do alvo, cada R$ de anúncio traz menos venda do que você decidiu aceitar"
                                      + (f"; abaixo de {B.n(av['empate'], 1)}x, o anúncio dá prejuízo." if av["empate"] else "."),
                                      [f"Suba o ROAS objetivo de {atual:g}x para {atual + 3:g}x no Mercado Ads e registre na oferta.",
                                       "Confira de novo com o relatório da próxima semana."]))
    # verba da marca no ML: ritmo do último mês fechado contra a verba do mês atual
    mes = h.strftime("%Y-%m")
    orc = AB.grade(ctx, mes, "orcamento")
    mp = AB.mes_padrao(ctx)
    if orc and mp != mes:
        Rm = AB.ml_marcas(ctx, mp)["R"]
        if len(Rm):
            dias_mes = pd.Period(mes, "M").days_in_month
            dias_mp = pd.Period(mp, "M").days_in_month
            for r in Rm.itertuples(index=False):
                v = (orc.get(r.marca) or {}).get(AB.ML)
                if not v or r.gasto is None or pd.isna(r.gasto):
                    continue
                previsto = float(r.gasto) / dias_mp * dias_mes
                if previsto > 1.2 * float(v):
                    out.append(_aviso(f"verba-{r.marca}-{mes}", "atencao", f"{r.marca} no ritmo de {AB.mes_txt(mp)} passa da verba",
                                      f"Em {AB.mes_txt(mp)}, {r.marca} gastou {B.brl(r.gasto)} de Ads no Mercado Livre. No mesmo ritmo, {AB.mes_txt(mes)} "
                                      f"fecharia em {B.brl(previsto)}, {B.n(previsto / float(v), 1)} vezes a verba de {B.brl(v)}.",
                                      "Verba é o quanto você decidiu investir na marca. Passar dela sem decidir tira dinheiro de outra marca ou do lucro.",
                                      ["Decida qual número vale: a verba ou o ritmo.",
                                       "Se for a verba, suba o ROAS objetivo das campanhas da marca ou baixe o orçamento diário delas.",
                                       "Se for o ritmo, atualize a verba na grade do Orçamento."], link="orcamento"))
    # relatório de campanhas velho: sem ele não há acompanhamento semanal
    ca = ctx.ds("campanhas")
    if ca is not None and ca.df is not None and not ca.df.empty:
        ate = pd.Timestamp(ca.df.ate.max()).date()
        if (h - ate).days > 9:
            out.append(_aviso(f"campanhas-velho-{ate.isoformat()}", "info", "Relatório de campanhas desatualizado",
                              f"O relatório de campanhas mais recente vai até {_dt(ate)}, há {(h - ate).days} dias.",
                              "O ajuste semanal, o TACOS da semana e o acompanhamento das ofertas usam esse relatório.",
                              ["Exporte o relatório de campanhas com as semanas fechadas e envie em Dados."], link="dados"))
    # bases que não fecham o mês de referência
    from . import periodos as PE
    pr = PE.prontidao(ctx)
    if not pr["pronto"]:
        graves = [l for l in pr["bloqueia"] if l["situacao"] in ("não cobre", "não enviada", "sem período")]
        out.append(_aviso(f"prontidao-{pr['mes']}-{'-'.join(sorted(l['tipo'] for l in pr['bloqueia']))}", "atencao" if graves else "info",
                          f"Dados de {pr['mes_nome']} ainda não fecham",
                          (f"1 base obrigatória não cobre {pr['mes_nome']} por inteiro: " if len(pr["bloqueia"]) == 1 else
                           f"{len(pr['bloqueia'])} bases obrigatórias não cobrem {pr['mes_nome']} por inteiro: ")
                          + "; ".join(f"{l['base']} ({l['situacao']})" for l in pr["bloqueia"]) + ".",
                          "As telas usam só os dias que cada base tem e avisam ao lado do número. Até as bases cobrirem o mês, as comparações do mês ficam incompletas.",
                          [f"{l['base']}: {l['acao']}" for l in pr["bloqueia"]][:3], link="guia"))
    ordem = {"critico": 0, "atencao": 1, "info": 2}
    return sorted(out, key=lambda a: ordem[a["nivel"]])


# ------------------------------------------------------------------ tela
def tela(ctx) -> dict:
    """Dados do formulário: ofertas salvas, anúncios para escolher, marcas e a razão objetivo × real da conta."""
    A = anuncios(ctx)
    R = razao_objetivo(ctx)
    return dict(ofertas=salvas(ctx), anuncios=A[["idn", "titulo", "campanha", "marca", "gasto", "rec", "vendas", "roas", "obj", "status_camp"]].to_dict("records"),
                marcas=[m["nome"] for m in AB.config(ctx).get("marcas", [])], razao=dict(med=R["med"], lo=R["lo"], hi=R["hi"], n=R["n"]), hoje=hoje().isoformat())


def _secao_oferta(ctx, o: dict) -> dict:
    av = avaliar(ctx, o)
    R, S = av["R"], av["S"]
    blocos = []
    # 1. veredito, com o porquê
    porque = []
    if av["roas_atual"] is not None:
        porque.append(f"Estes {len(o['anuncios'])} anúncios já fizeram {B.n(av['roas_atual'], 1)}x de ROAS real no último relatório de Ads "
                      f"({B.brl(av['gasto'])} de gasto, {B.brl(av['rec'])} de venda).")
    porque.append(f"Com o objetivo sugerido de {o['roas_sugerido']:g}x, a sua conta costuma entregar perto de {B.n(av['real_sug'], 1)}x real "
                  f"(entre {B.n(av['faixa_sug'][0], 1)}x e {B.n(av['faixa_sug'][1], 1)}x).")
    if av["empate"]:
        porque.append(f"O anúncio empata em {B.n(av['empate'], 1)}x: abaixo disso, cada venda por anúncio dá prejuízo.")
    porque.append(f"O bônus de {B.brl(o['bonus'])} é {B.pc(av['bonus_pct'], 0)} do gasto máximo de {B.brl(av['gasto_max'])} "
                  f"({B.brl(o['orcamento_dia'])}/dia × {av['dias']} dias).")
    fazer = [p["oque"] + (f" ({p['data']})" if p["situacao"] in ("hoje", "próximo") else "") for p in passos(ctx, av) if p["situacao"] in ("hoje", "próximo")][:4]
    blocos.append(B.explica(f"Recomendação: {av['veredito']}",
                            f"Oferta do Mercado Ads para {len(o['anuncios'])} anúncios{(' de ' + av['marca']) if av['marca'] else ''}: ROAS objetivo "
                            f"{o['roas_sugerido']:g}x, {B.brl(o['orcamento_dia'])}/dia, de {_dt(o['inicio'])} a {_dt(o['fim'])}, bônus de {B.brl(o['bonus'])}. "
                            f"Regra do bônus: {REGRAS[o['bonus_regra']].lower()}.",
                            " ".join(porque), fazer or ["Nada a fazer agora."], tone=av["tom"]))
    k = [kpi("ROAS real dos anúncios hoje", av["roas_atual"], "x", "último relatório de anúncios patrocinados"),
         kpi("ROAS real esperado com o sugerido", av["real_sug"], "x", f"{o['roas_sugerido']:g}x × {B.pc(R['med'], 0)} (média da sua conta)",
             tone="alto" if av["abaixo_empate_sug"] else ("warn" if av["perde_vs_atual"] else None)),
         kpi("ROAS objetivo para o seu alvo", av["obj_rec"], "x", f"para chegar perto de {o['roas_alvo']:g}x real"),
         kpi("ROAS de empate", av["empate"], "x", "1 ÷ (sobra − custo do produto)" if av["empate"] else "informe o custo do produto da marca",
             tone="warn" if av["alvo_abaixo_empate"] else None),
         kpi("Gasto máximo", av["gasto_max"], "brl", f"{av['dias']} dias × {B.brl(o['orcamento_dia'])}"),
         kpi("Bônus sobre o gasto máximo", av["bonus_pct"], "pct", B.brl(o["bonus"]))]
    blocos.append(B.kpis(k))
    # 2. objetivo × real
    if R["suficiente"]:
        rows = [dict(camp=r.camp, obj=r.obj, real=r.real, razao=r.razao, inv=r.inv) for r in R["C"].itertuples(index=False)]
        blocos.append(B.explica("Por que o objetivo não é o resultado",
                                f"Nas suas {R['n']} campanhas com mais de {B.brl(MIN_GASTO_RAZAO)} de gasto nas últimas 4 semanas do relatório, o ROAS real ficou, "
                                f"no meio da lista, em {B.pc(R['med'], 0)} do objetivo (metade delas entre {B.pc(R['lo'], 0)} e {B.pc(R['hi'], 0)}).",
                                f"O ROAS objetivo é o que o Mercado Ads tenta alcançar ao decidir o lance, não uma garantia. Pedir {o['roas_alvo']:g}x no objetivo "
                                f"tende a dar perto de {B.n(o['roas_alvo'] * R['med'], 1)}x real na sua conta.",
                                [f"Para ter {o['roas_alvo']:g}x real, comece com objetivo de {av['obj_rec']}x e ajuste depois de {DIAS_APRENDIZADO} dias pelo resultado."],
                                tone="info"))
        blocos.append(B.table("Objetivo × real nas suas campanhas", [col("camp", "Campanha"), col("obj", "ROAS objetivo", "x"), col("real", "ROAS real", "x"),
                                                                      col("razao", "Real ÷ objetivo", "pct"), col("inv", "Gasto (4 semanas)", "brl")], rows, page_size=10))
    else:
        blocos.append(B.text(f"Só {R['n']} campanha(s) com gasto suficiente no relatório de campanhas: o app usa o objetivo igual ao real até ter histórico.", "warn"))
    # 3. empate
    if av["sob"]:
        so = av["sob"]["sobra"]
        if av["custo"] is not None:
            ex = (f"De cada R$ 100 vendidos de {av['marca']} no ML, sobram {B.brl(so * 100)} depois de tarifa, frete, cancelamentos e imposto. "
                  f"O produto custa {B.n(av['custo'], 0)}% do preço, então restam {B.brl(av['margem_ads'] * 100)} para pagar o anúncio. Gastar esse valor para vender "
                  f"R$ 100 é ROAS {B.n(av['empate'], 1)}x: o empate.")
            fz = [f"ROAS real acima de {B.n(av['empate'], 1)}x dá lucro; abaixo, prejuízo.",
                  "Se o custo informado for de outra linha da marca, informe o custo deste produto na oferta."]
        else:
            tab = "; ".join(f"custo {c}% → {B.n(1 / (so - c / 100 * av['sob']['k']), 1)}x" for c in (35, 40, 45, 50) if so - c / 100 * av["sob"]["k"] > 0)
            ex = (f"De cada R$ 100 vendidos de {av['marca']} no ML, sobram {B.brl(so * 100)} depois de tarifa, frete, cancelamentos e imposto. "
                  f"Sem o custo do produto, o empate depende dele: {tab}.")
            fz = ["Informe o custo do produto (% do preço) nesta oferta ou na grade do Orçamento."]
        blocos.append(B.explica("Até onde o anúncio se paga", ex,
                                "Sem o empate, um ROAS “bom” pode estar dando prejuízo. É ele que diz se o alvo que você escolheu faz sentido.", fz,
                                tone="warn" if av["alvo_abaixo_empate"] else "info"))
    # 4. verba
    if av["verba"] is not None or av["gasto_ritmo"] is not None:
        partes = []
        if av["gasto_ritmo"] is not None:
            partes.append(f"Em {AB.mes_txt(av['mes_ritmo'])}, {av['marca']} gastou {B.brl(av['gasto_ritmo'])} de Ads no Mercado Livre.")
        if av["verba"] is not None:
            partes.append(f"A verba de {AB.mes_txt(av['mes'])} na grade do Orçamento é {B.brl(av['verba'])}.")
        partes.append(f"A oferta pode somar até {B.brl(av['gasto_max'])}, parte no lugar do gasto que esses anúncios já tinham.")
        acima = av["verba"] is not None and av["gasto_ritmo"] is not None and av["gasto_ritmo"] > av["verba"]
        blocos.append(B.explica("Cabe na verba da marca?", " ".join(partes),
                                "A verba é a decisão de quanto investir na marca. Uma oferta com bônus pequeno não deveria mudar essa decisão sem você ver.",
                                ["Decida se a oferta entra na verba ou se a verba sobe." if acima else "Acompanhe o gasto da oferta junto com o da marca."],
                                tone="warn" if acima else "info"))
    # 5. anúncios
    if len(S):
        Sx = S.assign(titulo=S.titulo.astype(str).str.slice(0, 60))
        blocos.append(B.table(f"Os {len(S)} anúncios e para onde cada um volta", [col("idn", "Anúncio"), col("titulo", "Produto"), col("campanha", "Volta para"),
                                                                                  col("obj", "Objetivo de lá", "x"), col("gasto", "Gasto", "brl"),
                                                                                  col("rec", "Venda por Ads", "brl"), col("roas", "ROAS", "x")],
                              Sx[["idn", "titulo", "campanha", "obj", "gasto", "rec", "roas"]].to_dict("records"), page_size=10,
                              note="Campanha de origem registrada quando a oferta foi salva, pelo relatório de anúncios daquele momento."))
    if len(av["sem_venda"]):
        sv = av["sem_venda"].assign(titulo=av["sem_venda"].titulo.astype(str).str.slice(0, 60))
        blocos.append(B.table("Anúncios que gastaram sem vender", [col("idn", "Anúncio"), col("titulo", "Produto"), col("gasto", "Gasto", "brl")],
                              sv[["idn", "titulo", "gasto"]].to_dict("records"), page_size=8,
                              note="No último relatório de anúncios. Tirar da oferta economiza o gasto, se não fizer perder o bônus."))
    # 6. plano
    blocos.append(B.table("Plano com datas", [col("data", "Quando"), col("oque", "O que fazer"), col("como", "Como e por quê"), col("situacao", "Situação", "tag")],
                          passos(ctx, av), page_size=10))
    # 7. acompanhamento
    ac = av["acomp"]
    if ac and ac.get("achou"):
        tom = "ok" if (ac["real"] or 0) >= o["roas_alvo"] else ("warn" if (ac["real"] or 0) >= 0.8 * o["roas_alvo"] else "alto")
        blocos.append(B.explica("Como a campanha está indo",
                                f"De {_dt(ac['de'])} a {_dt(ac['ate'])}: {B.brl(ac['inv'])} de gasto, {B.brl(ac['rec'])} de venda por Ads, ROAS real "
                                f"{B.n(ac['real'], 1) if ac['real'] else '—'}x contra o alvo de {o['roas_alvo']:g}x.",
                                "O relatório é semanal: o número muda a cada envio.",
                                ["Dentro do alvo: não mexa." if tom == "ok" else "Abaixo do alvo: suba o ROAS objetivo em 3 pontos e registre o novo valor na oferta."],
                                tone=tom))
    titulo = f"{o['nome']} · {STATUS[o['status']]}"
    return B.section(f"oferta-{o['id']}", titulo, f"{_dt(o['inicio'])} a {_dt(o['fim'])} · {len(o['anuncios'])} anúncios", blocos)


def build(ctx: Ctx) -> dict:
    S = []
    ofs = salvas(ctx)
    av = avisos(ctx)
    if av:
        S.append(B.section("avisos", "Avisos", "O mesmo que aparece em popup ao abrir o app", [
            B.explica(a["titulo"], a["aconteceu"], a["importa"], a["fazer"], tone={"critico": "alto", "atencao": "warn", "info": "info"}[a["nivel"]]) for a in av]))
    ativas = [o for o in ofs if o["status"] in ("avaliando", "ativa")]
    outras = [o for o in ofs if o["status"] not in ("avaliando", "ativa")]
    for o in ativas + outras:
        S.append(_secao_oferta(ctx, o))
    if not ofs:
        S.append(B.section("vazio", "Nenhuma oferta registrada", None, [B.explica(
            "Como usar",
            "O Mercado Ads às vezes oferece uma campanha pronta, com anúncios escolhidos, ROAS objetivo, orçamento e um bônus por tempo limitado.",
            "A oferta tira os anúncios das campanhas onde estão e roda com o ROAS que o Mercado Ads escolheu. O bônus costuma ser pequeno perto do gasto. "
            "Sem conta, dá para trocar um ROAS bom por um pior sem perceber.",
            ["Clique em “Nova oferta” acima e copie os dados do aviso: anúncios, ROAS, orçamento diário, bônus e término.",
             "Diga o ROAS real que você quer e se o bônus permite mudar o ROAS.",
             "O app diz se vale, com qual objetivo, monta o plano com datas e avisa em popup quando for a hora de agir."], tone="info")]))
    return dict(sections=S, extra={})
