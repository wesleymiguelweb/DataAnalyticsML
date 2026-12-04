"""Cruzamento entre as bases e auditoria dos números."""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div


def _meses_inteiros(de, ate) -> list[str]:
    """Meses de calendário inteiramente dentro do período (AAAA-MM)."""
    if not de or not ate:
        return []
    ini, fim = pd.Timestamp(de), pd.Timestamp(ate)
    return [str(p) for p in pd.period_range(ini, fim, freq="M") if p.start_time >= ini and p.end_time.normalize() <= fim]


def _expand_days(W: pd.DataFrame) -> pd.DataFrame:
    """Reparte cada semana de campanha igualmente pelos seus dias (premissa: o relatório não traz o dia)."""
    rows = []
    for r in W.itertuples():
        days = pd.date_range(r.de, r.ate)
        for d in days:
            rows.append(dict(dia=d, inv=r.inv / len(days), rec=r.rec / len(days), vendas=r.vendas / len(days)))
    return pd.DataFrame(rows)


def build(ctx: Ctx) -> dict:
    S = []
    ca, mes, dia, lst = ctx.ca, ctx.mes, ctx.dia, ctx.lst
    avail = []
    S.append(B.section("chaves", "O que dá para cruzar com estes arquivos", None, [B.table(None, [
        col("par", "Cruzamento"), col("chave", "Chave"), col("qualidade", "Qualidade", "tag"), col("obs", "Observação")], [
        dict(par="Campanhas × conta (mês)", chave="Data (semana espalhada pelos dias)", qualidade="Boa", obs="Vale para meses totalmente cobertos pelo relatório de campanhas."),
        dict(par="Campanhas × conta (dia)", chave="Data", qualidade="Boa", obs="Só a semana em que os dois relatórios se sobrepõem."),
        dict(par="Anúncios × conta (mês)", chave="Período", qualidade="Boa", obs="Confere se a soma dos anúncios fecha com o total do mês."),
        dict(par="Anúncios × campanhas", chave="Marca (inferida do título/nome)", qualidade="Fraca", obs="O relatório de campanhas não traz o ID do anúncio. A marca é tirada do texto e só serve como indício."),
    ], page_size=6, note="Para cruzar por anúncio, exporte em Publicidade o relatório de desempenho por anúncio (com ID). Com ele, este quadro passa a ser exato.")]))

    # ---- campanhas × conta (mês)
    if ca is not None and mes is not None:
        W = core.campanhas(ctx.ds("campanhas").df, None, None, ctx.margem)["semanas"]  # sempre o histórico todo
        D = _expand_days(W)
        D["mes"] = D.dia.dt.strftime("%Y-%m")
        rows = []
        for mk, g in D.groupby("mes"):
            a = mes[mes.k == mk]
            if a.empty:
                continue
            dim = pd.Period(mk).days_in_month
            cov = len(g) / dim
            rec_a = float(a.rec.iloc[0])
            rows.append(dict(mes=core.mes_label(mk), cobertura=cov, conta=rec_a, ads_rec=float(g.rec.sum()), ads_inv=float(g.inv.sum()),
                             share=div(g.rec.sum(), rec_a), tacos=div(g.inv.sum(), rec_a), roas=div(g.rec.sum(), g.inv.sum()),
                             completo="Completo" if cov >= 0.999 else "Parcial"))
        full = [r for r in rows if r["completo"] == "Completo"]
        bl = [B.text("Cada semana de campanha foi repartida igualmente pelos 7 dias (o relatório não traz o dia). Só meses com cobertura de 100% servem para comparar. "
                     "Esta tabela confere o relatório de campanhas contra a conta. O TACOS oficial de cada mês, com uma regra só para todas as telas (relatório de "
                     "anúncios quando ele cobre o mês inteiro), está em Ads e orçamento › Ads × faturamento.", "info"),
              B.table("Publicidade dentro da receita total", [col("mes", "Mês"), col("completo", "Cobertura", "tag"), col("conta", "Vendas brutas da conta", "brl"), col("ads_rec", "Receita atribuída a Ads", "brl"),
                                                              col("share", "% da conta", "pct"), col("ads_inv", "Invest. (campanhas)", "brl"), col("tacos", "TACOS pelas campanhas", "pct2"), col("roas", "ROAS", "x")], rows, page_size=8)]
        if full:
            sh = np.mean([r["share"] for r in full])
            bl.append(B.text(f"Nos meses completos, a receita atribuída a Ads equivale a {B.pc(sh, 0)} das vendas brutas da conta e o investimento, a {B.pc(np.mean([r['tacos'] for r in full]), 1)}. "
                             "A atribuição do Mercado Ads inclui vendas indiretas, então esse percentual é um teto da dependência de Ads, não o efeito incremental.", "warn"))
        S.append(B.section("ads_conta", "Campanhas × conta, por mês", None, bl))

    # ---- campanhas × conta (dia / semana de sobreposição)
    if ca is not None and dia is not None:
        Wall = core.campanhas(ctx.ds("campanhas").df, None, None, 0)["semanas"]
        F = dia["full"]
        rows = []
        for w in Wall.itertuples():
            m = F[(F.k >= w.de) & (F.k <= w.ate)]
            if len(m) == 7 or (len(m) >= 5 and w.ate <= F.k.max()):
                rows.append(dict(semana=f"{core.fmt_date(w.de)} a {core.fmt_date(w.ate)}", dias=len(m), conta=float(m.rec.sum()), ads_rec=w.rec, ads_inv=w.inv,
                                 share=div(w.rec, m.rec.sum()), tacos=div(w.inv, m.rec.sum()), roas=w.roas, cpc=w.cpc))
        if rows:
            r0 = rows[-1]
            S.append(B.section("ads_dia", "Campanhas × conta, na semana em comum", None, [
                B.kpis([kpi("Vendas brutas da conta", r0["conta"], "brl", r0["semana"]), kpi("Receita atribuída a Ads", r0["ads_rec"], "brl"),
                        kpi("% da conta", r0["share"], "pct"), kpi("Investimento em Ads", r0["ads_inv"], "brl"), kpi("TACOS", r0["tacos"], "pct2")]),
                B.table(None, [col("semana", "Semana"), col("dias", "Dias na conta", "int"), col("conta", "Conta", "brl"), col("ads_rec", "Receita Ads", "brl"), col("share", "% da conta", "pct"),
                               col("ads_inv", "Invest. Ads", "brl"), col("tacos", "TACOS", "pct2")], rows, page_size=5)]))

    # ---- anúncios × conta
    if lst is not None and mes is not None:
        pm = ctx.lst_meta
        # a conta é comparada pelos meses inteiros que o período dos anúncios cobre (um mês, ou o ano inteiro no histórico)
        cob = _meses_inteiros(pm.get("de"), pm.get("ate"))
        keys = cob or [(pm.get("ate") or "")[:7]]
        a = mes[mes.k.isin(keys)]
        if not a.empty:
            t = lst["tot"]
            full_m = bool(cob) and pd.Timestamp(pm["de"]) == pd.Timestamp(cob[0] + "-01") and pd.Timestamp(pm["ate"]) == pd.Period(cob[-1]).end_time.normalize()
            rec_c, vend_c, vis_c = float(a.rec.sum()), float(a.vendas.sum()), float(a.vis.sum())
            lab_c = core.mes_label(keys[0]) if len(keys) == 1 else f"{core.mes_label(keys[0])} a {core.mes_label(keys[-1])}"
            falta = len(a) < len(keys)
            n_vend = int((lst["L"].rec > 0).sum())
            diff = t["rec"] - rec_c
            S.append(B.section("lst_conta", "Anúncios × conta", None, [
                B.table(None, [col("m", "Medida"), col("lst", "Soma dos anúncios", "dyn"), col("conta", "Relatório da conta", "dyn"), col("dif", "Diferença", "dyn")], [
                    dict(m="Vendas brutas", lst=t["rec"], conta=rec_c, dif=diff, fmt="brl"),
                    dict(m="Quantidade de vendas", lst=t["vendas"], conta=vend_c, dif=t["vendas"] - vend_c, fmt="int"),
                    dict(m="Visitas únicas", lst=t["vis"], conta=vis_c, dif=t["vis"] - vis_c, fmt="int"),
                ], page_size=5),
                B.text(f"Período dos anúncios: {core.fmt_date(pm['de'])} a {core.fmt_date(pm['ate'])}; conta: {'mês' if len(keys) == 1 else 'meses'} {lab_c}. "
                       f"{'Os períodos coincidem' if full_m else 'Os períodos não coincidem exatamente'}. "
                       + ("A conta enviada não tem todos os meses desse período: a diferença inclui o que falta. " if falta else "") +
                       f"As vendas brutas por anúncio vêm arredondadas em reais inteiros: o erro máximo de arredondamento é ± {B.brl(0.5 * n_vend)} ({n_vend} anúncios com venda). "
                       "Visitas únicas por anúncio não se somam em visitas únicas da conta, porque a mesma pessoa visita vários anúncios.", "warn")]))

    # ---- campanhas × anúncios por marca
    if ca is not None and lst is not None:
        pm = ctx.lst_meta
        Wf = core.campanhas(ctx.ds("campanhas").df, None, None, 0)["semanas"]
        wk = Wf[(Wf.de >= pm["de"]) & (Wf.ate <= pm["ate"])]
        if len(wk):
            sub = ctx.ds("campanhas").df
            sub = sub[sub.de.isin(wk.de)].copy()
            sub["marca"] = sub.camp.map(core.brand_of)
            ad = sub.groupby("marca").agg(inv=("inv", "sum"), rec=("rec", "sum"), vendas=("vendas", "sum"))
            L = lst["L"].copy()
            from . import ads_base as AB  # marca do anúncio pela regra única (EAN), a mesma de Ads × faturamento
            L["marca"] = [AB.marca_do_anuncio(ctx, "".join(ch for ch in str(i) if ch.isdigit()))[0] for i in L.id]
            lm = L.groupby("marca").agg(n=("id", "size"), vis=("vis", "sum"), vendas=("vendas", "sum"), rec=("rec", "sum"))
            rows = []
            for m in sorted(set(ad.index) | set(lm.index)):
                a_ = ad.loc[m] if m in ad.index else None
                l_ = lm.loc[m] if m in lm.index else None
                rows.append(dict(marca=m, n=int(l_.n) if l_ is not None else 0, rec_l=float(l_.rec) if l_ is not None else 0.0,
                                 conv=div(l_.vendas, l_.vis) if l_ is not None else 0.0,
                                 inv=float(a_.inv) if a_ is not None else 0.0, rec_a=float(a_.rec) if a_ is not None else 0.0,
                                 roas=div(a_.rec, a_.inv) if a_ is not None else 0.0,
                                 cob=div(a_.rec, l_.rec) if (a_ is not None and l_ is not None) else None))
            rows.sort(key=lambda r: -r["rec_l"])
            ruim = [r for r in rows if r["cob"] is not None and r["cob"] > 1]
            bl = [B.text(f"Semanas de campanha totalmente dentro do período dos anúncios: {', '.join(core.fmt_date(d) for d in wk.de)}. "
                         "A marca dos anúncios é procurada no título; a das campanhas, no nome. “Sem marca” reúne campanhas gerais e anúncios cujo título não cita a marca.", "info"),
                  B.table("Marca × publicidade", [col("marca", "Marca"), col("n", "Anúncios", "int"), col("rec_l", "Vendas brutas dos anúncios", "brl"), col("conv", "Conversão", "pct2"),
                                                  col("inv", "Invest. em Ads", "brl"), col("rec_a", "Receita atribuída", "brl"), col("roas", "ROAS", "x"), col("cob", "Receita Ads ÷ vendas do anúncio", "pct0")], rows, page_size=10)]
            if ruim:
                bl.append(B.text("Em " + ", ".join(r["marca"] for r in ruim) + " a receita atribuída a Ads é maior que as vendas dos anúncios que citam a marca no título. "
                                 "Isso não pode acontecer se o cruzamento estivesse certo: as campanhas anunciam itens cujo título não traz a marca (ou a atribuição inclui outros itens). "
                                 "Por isso este quadro é indício e não deve embasar decisão de verba por marca.", "alto", "Cruzamento por marca não fecha"))
            S.append(B.section("marca", "Campanhas × anúncios, por marca (indício)", None, bl))
    return dict(sections=S)


def audit(ctx: Ctx) -> dict:
    """Confere cada total recalculando de forma independente. Tudo que não fecha aparece em vermelho."""
    checks = []

    def add(ds, nome, esperado, obtido, tol=0.005, fmt="num2", tipo=None):
        ok = abs(esperado - obtido) <= tol
        checks.append(dict(ds=ds, check=nome, esperado=esperado, obtido=obtido, dif=obtido - esperado,
                           ok="ok" if ok else ("divergência" if tipo else "FALHOU"), fmt=fmt))

    for t, label in __import__("app.parsers", fromlist=["TYPES"]).TYPES.items():
        d = ctx.ds(t)
        if d is None:
            continue
        raw, rep = d.meta.get("raw_totals") or {}, d.meta.get("report_totals")
        nrem = d.meta.get("linhas_identicas_removidas") or 0
        rem = d.meta.get("removidas_totais") or {}
        sufixo = f" (menos {nrem} linha(s) idêntica(s) removida(s))" if nrem else ""
        if "linhas" in raw:
            esp = raw["linhas"] - (d.meta.get("duplicados") or 0) - nrem
            add(label, "Linhas lidas = linhas com dados no arquivo" + (" (menos IDs repetidos)" if d.meta.get("duplicados") else "") + sufixo, esp, len(d.df), 0, "int")
        for c, v in raw.items():
            if c == "linhas" or c not in d.df.columns:
                continue
            add(label, f"Soma de “{c}”: tabela limpa × células brutas" + sufixo, v - rem.get(c, 0), math.fsum(d.df[c]), 0.005)
        if rep:
            for c, v in rep.items():
                if c in d.df.columns:
                    add(label, f"Soma de “{c}” × linha de totais do próprio relatório", v, math.fsum(d.df[c]), 0.01)
        elif t in ("conta_mes", "conta_dia"):
            checks.append(dict(ds=label, check="Linha de totais do relatório", esperado=None, obtido=None, dif=None, ok="n/d", fmt="num2"))
        if t == "campanhas":
            dup = int(d.df.duplicated().sum())
            add(label, "Linhas idênticas em todas as colunas (duplicação por upload repetido)", 0, dup, 0, "int")
            add(label, "Receita ≥ 0 e investimento ≥ 0 (linhas negativas)", 0, int(((d.df.rec < 0) | (d.df.inv < 0)).sum()), 0, "int")
        if t == ctx.lst_fonte:
            add(label, "Anúncios repetidos após agrupar variações (IDs únicos = linhas agregadas)", d.df.id.nunique(), len(ctx.lst["L"]), 0, "int")
    from .conta_extra import audit_extra

    audit_extra(ctx, add)
    from . import custos as _custos

    _custos.audit(ctx, add)
    cp = conferencia_painel(ctx)
    if cp:
        add("Mercado Ads × relatório", f"Investimento {core.fmt_date(cp['de'])} a {core.fmt_date(cp['ate'])}: painel × relatório exportado", cp["inv_p"], cp["inv_r"],
            max(0.005, 0.05 * cp["inv_p"]), "num2", tipo="divergência")
        if cp["rec_p"] is not None:
            add("Mercado Ads × relatório", f"Receita {core.fmt_date(cp['de'])} a {core.fmt_date(cp['ate'])}: painel × relatório exportado", cp["rec_p"], cp["rec_r"],
                max(0.005, 0.05 * cp["rec_p"]), "num2", tipo="divergência")
    if ctx.mes is not None and len(ctx.mes) >= 2:
        d = core.lmdi(ctx.mes.iloc[-2], ctx.mes.iloc[-1])
        add("Conta (mês)", "Decomposição: visitas + conversão + ticket = variação da receita", d["dR"], sum(d["parts"].values()), 0.01)
    if ctx.lst is not None:
        L, t = ctx.lst["L"], ctx.lst["tot"]
        add("Anúncios", "Soma das classes ABC = receita total", t["rec"], math.fsum(L[L.abc.isin(["A", "B", "C"])].rec), 0.005)
    if ctx.ca is not None:
        ca = ctx.ca
        add("Campanhas", "Soma por campanha = total do período (investimento)", ca["tot"]["inv"], math.fsum(ca["C"].inv), 0.005)
        add("Campanhas", "Soma por semana = total do período (receita)", ca["tot"]["rec"], math.fsum(ca["semanas"].rec), 0.005)
        add("Campanhas", "Soma por espaço = total do período (receita)", ca["tot"]["rec"], math.fsum(ca["P"].rec), 0.005)
    n_fail = sum(c["ok"] == "FALHOU" for c in checks)
    n_ok = sum(c["ok"] == "ok" for c in checks)
    n_div = sum(c["ok"] == "divergência" for c in checks)
    bl = [B.kpis([kpi("Conferências feitas", n_ok + n_fail, "int"), kpi("Passaram", n_ok, "int", tone="ok"), kpi("Falharam", n_fail, "int", tone="alto" if n_fail else "ok")]),
          B.text("Todos os totais foram recalculados em passada separada, direto nas células do arquivo, e comparados com a tabela usada nas análises e, quando existe e é confiável, "
                 "com a linha de totais do próprio relatório. Diferença acima de R$ 0,005 aparece como FALHOU." if not n_fail else
                 "Há conferências que não fecharam. Não use as análises até entender a diferença.", "ok" if not n_fail else "alto"),
          *([B.text(f"{n_div} comparação(ões) entre relatórios diferentes do Mercado Livre não fecham exatamente. Isso não é erro de cálculo: os relatórios são extraídos em momentos e com regras diferentes "
                    "(ex.: anúncios excluídos não aparecem no de publicações). Use cada relatório para o que ele mede.", "warn")] if n_div else []),
          B.table("Conferências", [col("ds", "Base"), col("check", "Conferência"), col("esperado", "Esperado", "dyn"), col("obtido", "Obtido", "dyn"), col("dif", "Diferença", "dyn"), col("ok", "Resultado", "tag")],
                  checks, page_size=40)]
    S = [B.section("auditoria", "Auditoria dos números", None, bl)]
    from .entre_telas import checks as entre

    et = entre(ctx)
    if et:
        n_dif = sum(c["situacao"] == "diferente" for c in et)
        rows_et = [dict(c, a_txt=_fmt_cel(c["a"], c["fmt"]), b_txt=_fmt_cel(c["b"], c["fmt"])) for c in et]
        S.append(B.section("entre_telas", "Mesma medida entre telas", "O mesmo número, no mesmo período, em telas diferentes", [
            B.explica("O que esta conferência faz",
                      f"Compara {len(et)} medidas que aparecem em mais de uma tela: TACOS, faturamento e gasto do mês de referência, estoque e marca por EAN, "
                      f"semana de referência. " + ("Nenhuma deu diferente." if not n_dif else f"{n_dif} {'deu diferente' if n_dif == 1 else 'deram diferentes'}."),
                      "A auditoria de cima confere arquivo × tabela. Esta confere tela × tela: se a mesma medida dá dois números, alguma tela usa outra regra ou outro período.",
                      ["Linha “diferente”: a coluna Leitura diz a causa provável.", "Linha “sem dado”: uma das telas não tem a base para calcular."] if n_dif else
                      ["Nada a fazer: as telas concordam."], tone="alto" if n_dif else "ok"),
            B.table(None, [col("medida", "Medida"), col("tela_a", "Tela A"), col("a_txt", "Valor A"), col("tela_b", "Tela B"), col("b_txt", "Valor B"),
                           col("situacao", "Resultado", "tag"), col("leitura", "Leitura")], rows_et, page_size=15)]))
    cp = conferencia_painel(ctx)
    if cp:
        S.append(B.section("painel", "Relatório de campanhas × painel do Mercado Ads", f"{core.fmt_date(cp['de'])} a {core.fmt_date(cp['ate'])}", [painel_texto(cp)]))
    elif ctx.ds("campanhas") is not None:
        S.append(B.section("painel", "Relatório de campanhas × painel do Mercado Ads", None, [B.text(
            "Copie em Premissas › Conferência o investimento e a receita do painel de Publicidade para um período. O app compara com o relatório exportado e mostra se faltam campanhas "
            "(o painel inclui campanhas excluídas; o relatório pode não incluir).", "info")]))
    return dict(sections=S)


def _fmt_cel(v, fmt: str) -> str:
    if v is None:
        return "—"
    if fmt == "pct2":
        return B.pc(v, 2)
    if fmt == "brl":
        return B.brl(v)
    if fmt == "int":
        return B.n(v)
    return str(v)


def painel_texto(cp: dict) -> dict:
    falta = cp["dias_p"] - cp["dias_r"]
    t = (f"No período, o painel mostra {B.brl(cp['inv_p'])} investidos e o relatório exportado soma {B.brl(cp['inv_r'])} "
         f"({B.pc(cp['gap_inv'], 1, True)}).")
    if cp["rec_p"] is not None:
        t += f" Receita: painel {B.brl(cp['rec_p'])}, relatório {B.brl(cp['rec_r'])} ({B.pc(cp['gap_rec'], 1, True)})."
    if falta > 0:
        t += f" O relatório cobre {cp['dias_r']} dos {cp['dias_p']} dias do período (vai de {core.fmt_date(cp['cob_de'])} a {core.fmt_date(cp['cob_ate'])}); parte da diferença vem daí."
    grave = cp["gap_inv"] is not None and abs(cp["gap_inv"]) > 0.10
    if grave:
        t += (" Diferença acima de 10%: o relatório provavelmente não traz todas as campanhas (excluídas ou de outro tipo). "
              f"Com isso, o ROAS do app ({B.xx(cp['roas_r'])}) fica diferente do painel ({B.xx(cp['roas_p']) if cp['roas_p'] else 'sem receita informada'}). "
              "Exporte de novo incluindo todas as campanhas antes de decidir verba.")
    else:
        t += " Dentro de 10%: o relatório representa bem o painel."
    return B.text(t, "alto" if grave else "ok")



def conferencia_painel(ctx: Ctx) -> dict | None:
    """Compara o relatório de campanhas com os totais que o analista copiou do painel do Mercado Ads."""
    P = ctx.P
    de, ate, inv_p, rec_p = (P.values.get(k) for k in ("painel_de", "painel_ate", "painel_inv", "painel_rec"))
    d = ctx.ds("campanhas")
    if d is None or not de or not ate or inv_p is None or de > ate:
        return None
    W = d.df.groupby(["de", "ate"]).agg(inv=("inv", "sum"), rec=("rec", "sum"), vendas=("vendas", "sum")).reset_index()
    D = _expand_days(W)
    cob_de, cob_ate = D.dia.min().strftime("%Y-%m-%d"), D.dia.max().strftime("%Y-%m-%d")
    x = D[(D.dia >= pd.Timestamp(de)) & (D.dia <= pd.Timestamp(ate))]
    dias_p = (pd.Timestamp(ate) - pd.Timestamp(de)).days + 1
    dias_r = int(x.dia.nunique())
    inv_r, rec_r = float(x.inv.sum()), float(x.rec.sum())
    gap = div(inv_r - inv_p, inv_p)
    return dict(de=de, ate=ate, inv_p=float(inv_p), rec_p=float(rec_p) if rec_p is not None else None, inv_r=inv_r, rec_r=rec_r,
                gap_inv=gap, gap_rec=div(rec_r - rec_p, rec_p) if rec_p else None, dias_p=dias_p, dias_r=dias_r, cob_de=cob_de, cob_ate=cob_ate,
                roas_p=div(rec_p, inv_p) if rec_p else None, roas_r=div(rec_r, inv_r))
