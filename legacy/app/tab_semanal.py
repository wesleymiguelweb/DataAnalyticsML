"""Gestão semanal de Ads: o que mudou na semana, o que ajustar e o efeito dos ajustes já feitos."""
from __future__ import annotations

import io

import pandas as pd

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div, two_prop

PRIORIDADE = ["Pausar ou reestruturar", "Subir ROAS objetivo", "Aumentar orçamento", "Baixar ROAS objetivo", "Investigar", "Observar", "Manter", "Pouco dado",
              "Aguardar a semana fechar"]


def _agg(g: pd.DataFrame) -> dict:
    o = dict(inv=float(g.inv.sum()), rec=float(g.rec_limpa.sum()), rec_bruta=float(g.rec.sum()), vendas=float(g.vendas.sum()),
             cli=float(g.cli.sum()), imp=float(g.imp.sum()))
    o.update(roas=div(o["rec"], o["inv"]), acos=div(o["inv"], o["rec"]), ctr=div(o["cli"], o["imp"]), cvr=div(o["vendas"], o["cli"]), cpc=div(o["inv"], o["cli"]))
    return o


def _var(a: float, b: float) -> float | None:
    return a / b - 1 if b else None


def semanas(ctx: Ctx) -> list[str]:
    return sorted(ctx.ca_full["rows"].de.unique()) if ctx.ca_full is not None else []


def plano(ctx: Ctx) -> dict | None:
    ca = ctx.ca_full
    if ca is None:
        return None
    R, C = ca["rows"], ca["C"].set_index("camp")
    W = semanas(ctx)
    cheias = core.semanas_completas(R)
    # padrão: a última semana fechada (7 dias). A semana em andamento pode ser aberta, mas não gera ação nem entra na base.
    sel = ctx.semana if ctx.semana in W else (cheias[-1] if cheias else W[-1])
    anteriores = [w for w in cheias if w < sel]
    prev = anteriores[-1] if anteriores else None
    base = anteriores[-4:]
    P = ctx.P
    gmin, cmin = P.num("semanal_gasto_min", 50), P.num("semanal_cliques_min", 30)
    po, pr, uso_alto = P.pct("semanal_passo_orc_pct", .2), P.pct("semanal_passo_roas_pct", .1), P.pct("semanal_uso_alto_pct", .9)
    tacos_max = P.pct("tacos_max_pct", 0) if P.values.get("tacos_max_pct") is not None else None
    ws = R[R.de == sel]
    dias = core.days_between(sel, ws.ate.iloc[0]) + 1 if len(ws) else 7
    parcial = dias < 7
    rows = []
    for camp, g in R[R.de.isin([sel] + base)].groupby("camp"):
        gw, gb = g[g.de == sel], g[g.de.isin(base)]
        w, b = _agg(gw), _agg(gb)
        gp = R[(R.camp == camp) & (R.de == prev)] if prev else gw.iloc[0:0]
        p = _agg(gp) if len(gp) else None
        last = g.sort_values("de").iloc[-1]
        orc, obj = float(last.orc), float(last.obj)
        c = C.loc[camp] if camp in C.index else None
        be = float(c.be) if c is not None else 0.0
        m = float(c.margem) if c is not None and c.margem else 0.0
        status = str(c.status) if c is not None else ""
        uso = div(w["inv"], orc * dias) if orc else None
        nb = len(gb.de.unique())
        b_sem = dict(inv=b["inv"] / nb if nb else 0.0)
        acao, de_para, motivos, impacto, tipo_imp = "Manter", "", [], None, ""
        ok = w["inv"] >= gmin and w["cli"] >= cmin
        # verba mínima para esperar uma venda no equilíbrio: ticket da campanha ÷ ROAS de equilíbrio. Sem venda abaixo disso é cedo para cortar.
        vt = w["vendas"] + b["vendas"]
        ticket = (w["rec"] + b["rec"]) / vt if vt else None
        verba_min = (ticket / be) if (ticket and be) else None
        if ok and be and w["vendas"] == 0 and verba_min and w["inv"] < verba_min:
            ok = False
            motivos.append(f"Sem venda com {B.brl(w['inv'])} gastos, mas uma venda de {B.brl(ticket)} só paga o Ads a partir de {B.brl(verba_min)} gastos "
                           f"(ticket ÷ equilíbrio de {B.xx(be)}): ainda é cedo para cortar.")
        if w["inv"] < 1:
            if status.lower().startswith("ativ"):
                acao, motivos = "Investigar", ["Ativa e sem gasto na semana: confira anúncios ativos, estoque e se o ROAS objetivo não está alto demais."]
            else:
                acao, motivos = "Manter", ["Sem gasto na semana."]
        elif not ok:
            acao = "Pouco dado"
            motivos = motivos or [f"{B.brl(w['inv'])} e {B.n(w['cli'])} cliques na semana: abaixo do mínimo para decidir ({B.brl(gmin)} e {B.n(cmin)})."]
        else:
            ref = be if be else obj
            nome_ref = f"equilíbrio de {B.xx(be)}" if be else f"objetivo de {B.xx(obj)} (sem margem informada)"
            base_ok = b["inv"] >= gmin
            # equilíbrio otimista: com a incrementalidade no alto da faixa. Abaixo dele a campanha dá prejuízo em qualquer ponto da faixa.
            be_ot = be * P.incr / P.incr_faixa[1] if be else 0.0
            if be and w["roas"] < be and w["roas"] >= be_ot and (not base_ok or b["roas"] < be):
                acao = "Observar"
                motivos.append(f"ROAS {B.xx(w['roas'])} abaixo do {nome_ref}, mas acima de {B.xx(be_ot)}, o equilíbrio se {B.pc(P.incr_faixa[1], 0)} da venda atribuída "
                               "for nova. O prejuízo depende da incrementalidade: reavalie na próxima semana ou faça um teste de pausa.")
            elif be and w["roas"] < be and (not base_ok or b["roas"] < be):
                if w["roas"] < 0.7 * be and (not base_ok or b["roas"] < 0.7 * be):
                    acao, de_para = "Pausar ou reestruturar", f"ROAS obj. {B.xx(obj)} → {B.xx(be * 1.1)} ou pausar"
                else:
                    novo = max(obj * (1 + pr), min(be * 1.1, obj * (1 + 2 * pr))) if obj else be * 1.1
                    acao, de_para = "Subir ROAS objetivo", f"{B.xx(obj)} → {B.xx(novo)}"
                motivos.append(f"ROAS {B.xx(w['roas'])} na semana e {B.xx(b['roas'])} nas anteriores, abaixo do {nome_ref}: cada R$ 1 investido devolve {B.brl(w['roas'] * m, 2)} de margem.")
                impacto, tipo_imp = max(0.0, w["inv"] - w["rec"] * m), "perda de margem na semana"
            elif be and w["roas"] < be:
                acao = "Observar"
                motivos.append(f"ROAS {B.xx(w['roas'])} abaixo do {nome_ref} só nesta semana; nas anteriores foi {B.xx(b['roas'])}. Reavalie na próxima.")
            elif uso is not None and uso >= uso_alto and w["roas"] >= ref * (1.3 if be else 1.0) and (not base_ok or b["roas"] >= ref * (1.3 if be else 1.0)):
                tacos_sem = ctx_tacos_semana(ctx, sel)
                if tacos_max is not None and tacos_sem is not None and tacos_sem >= tacos_max:
                    acao = "Manter"
                    motivos.append(f"Limitada por orçamento e rentável, mas o TACOS da semana ({B.pc(tacos_sem, 1)}) já está no máximo definido ({B.pc(tacos_max, 1)}).")
                else:
                    acao, de_para = "Aumentar orçamento", f"{B.brl(orc, 2)} → {B.brl(orc * (1 + po), 2)} por dia"
                    motivos.append(f"Usou {B.pc(uso, 0)} da verba com ROAS {B.xx(w['roas'])}, acima do {nome_ref}: a verba é o limite.")
                    if m:
                        impacto, tipo_imp = w["inv"] * po * (w["roas"] * m - 1), "teto de margem extra por semana (ROAS constante)"
            elif uso is not None and uso < 0.6 and obj and w["roas"] >= ref * (1.5 if be else 1.2) and (not base_ok or b["roas"] >= ref * (1.5 if be else 1.2)):
                piso = be * 1.3 if be else 0
                novo = max(obj * (1 - pr), piso)
                if novo < obj * 0.99:
                    acao, de_para = "Baixar ROAS objetivo", f"{B.xx(obj)} → {B.xx(novo)}"
                    motivos.append(f"Usou só {B.pc(uso, 0)} da verba com ROAS {B.xx(w['roas'])}: o objetivo trava a entrega. Baixar o objetivo compra mais leilões."
                                   + ("" if be else " Sem margem informada: confirme que o novo objetivo ainda dá lucro."))
        # sinais de funil
        if ok and b["imp"] > 1000 and w["imp"] > 300:
            t = two_prop(w["cli"], w["imp"], b["cli"], b["imp"])
            if w["ctr"] < 0.75 * b["ctr"] and t["p"] < 0.05:
                motivos.append(f"CTR caiu {B.pc(1 - w['ctr'] / b['ctr'], 0)} (de {B.pc(b['ctr'], 2)} para {B.pc(w['ctr'], 2)}): preço contra concorrentes, foto principal e título.")
        if ok and b["cli"] >= 50:
            t = two_prop(w["vendas"], w["cli"], b["vendas"], b["cli"])
            if w["cvr"] < 0.7 * b["cvr"] and t["p"] < 0.05:
                motivos.append(f"Conversão do clique caiu de {B.pc(b['cvr'], 1)} para {B.pc(w['cvr'], 1)}: preço, frete, estoque das variações e reputação.")
        if ok and b["cpc"] and w["cpc"] > 1.3 * b["cpc"]:
            motivos.append(f"CPC subiu {B.pc(w['cpc'] / b['cpc'] - 1, 0)}: o leilão ficou mais caro.")
        funil = any(("CTR caiu" in t or "Conversão do clique caiu" in t) for t in motivos)
        if acao == "Baixar ROAS objetivo" and funil:
            acao, de_para = "Investigar", ""
            motivos.insert(0, "Antes de baixar o ROAS objetivo, resolva a queda no funil abaixo: mais leilões com anúncio que perdeu clique ou conversão só gastam mais.")
        if acao in ("Manter",) and len(motivos) and ok:
            acao = "Investigar"
        if parcial:  # semana em andamento: números de poucos dias contra médias de 7 não sustentam ajuste
            acao, de_para, impacto, tipo_imp = "Aguardar a semana fechar", "", None, ""
            motivos = [f"Semana em andamento: o relatório tem {dias} de 7 dias. Decida pela semana fechada; esta serve só para acompanhar."]
        rows.append(dict(camp=camp, acao=acao, de_para=de_para, motivo=" ".join(motivos) or "Dentro do esperado.", inv=w["inv"], inv_base=b_sem["inv"],
                         var_inv=_var(w["inv"], b_sem["inv"]), roas=w["roas"] if w["inv"] else None, roas_base=b["roas"] if b["inv"] else None,
                         roas_prev=p["roas"] if p and p["inv"] else None, be=be or None, obj=obj, uso=uso, orc=orc, cli=w["cli"], vendas=w["vendas"],
                         rec=w["rec"], ctr=w["ctr"], cvr=w["cvr"], cpc=w["cpc"], impacto=impacto, tipo_imp=tipo_imp, prio=PRIORIDADE.index(acao)))
    rows.sort(key=lambda r: (r["prio"], -r["inv"]))
    tw = _agg(ws)
    tp = _agg(R[R.de == prev]) if prev else None
    tb = _agg(R[R.de.isin(base)])
    nb = max(1, len(base))
    return dict(sel=sel, ate=ws.ate.iloc[0] if len(ws) else sel, prev=prev, base=base, rows=rows, tw=tw, tp=tp, tb=tb, nb=nb, W=W, dias=dias, parcial=parcial,
                cheias=cheias)


def ctx_tacos_semana(ctx: Ctx, de: str) -> float | None:
    """TACOS da semana (segunda a domingo) pela regra única de ads_base: só com gasto e faturamento dos 7 dias."""
    from . import ads_base as AB

    ate = (pd.Timestamp(de) + pd.Timedelta(days=6)).strftime("%Y-%m-%d")
    r = AB.ml_periodo(ctx, de, ate)
    return r["tacos"] if r["status"] == "ok" else None


def efeito_ajustes(ctx: Ctx) -> list[dict]:
    log = list(getattr(ctx.store, "ajustes", None).data if getattr(ctx.store, "ajustes", None) else [])
    ca = ctx.ca_full
    out = []
    for e in sorted(log, key=lambda e: e.get("data", ""), reverse=True):
        r = dict(id=e.get("id"), data=core.fmt_date(e.get("data")), camp=e.get("camp"), acao=e.get("acao"), detalhe=e.get("detalhe", ""), nota=e.get("nota", ""))
        if ca is None or not e.get("camp") or not e.get("data"):
            out.append(dict(r, status="sem dados"))
            continue
        g = ca["rows"][ca["rows"].camp == e["camp"]]
        wk = sorted(g.de.unique())
        antes = [w for w in wk if w < e["data"]][-2:]
        depois = [w for w in wk if w >= e["data"]][:2]
        a, d = _agg(g[g.de.isin(antes)]), _agg(g[g.de.isin(depois)])
        r.update(inv_antes=a["inv"] / max(1, len(antes)), inv_depois=d["inv"] / max(1, len(depois)) if depois else None,
                 roas_antes=a["roas"] if a["inv"] else None, roas_depois=d["roas"] if d["inv"] else None,
                 vendas_antes=a["vendas"] / max(1, len(antes)), vendas_depois=d["vendas"] / max(1, len(depois)) if depois else None,
                 status="aguardando dados" if not depois else ("1 semana medida" if len(depois) == 1 else "2 semanas medidas"))
        out.append(r)
    return out


ROTINA = [
    ("Segunda", "Exporte o relatório de campanhas por espaço da semana anterior e o desempenho dos produtos dia a dia. Envie aqui com “Somar ao histórico”."),
    ("Segunda", "Leia os KPIs da semana contra a média das 4 anteriores. Queda de investimento com ROAS estável indica leilão mais caro; queda de ROAS com investimento estável indica conversão."),
    ("Segunda", "Aplique só os ajustes de “Pausar”, “Subir ROAS objetivo” e “Aumentar orçamento”. Um ajuste por campanha por semana, no passo definido nas Premissas."),
    ("Segunda", "Registre cada ajuste no diário abaixo. Sem registro não há como medir se funcionou."),
    ("Quinta", "Confira o diário: ajustes com 2 semanas medidas mostram se o ROAS e as vendas responderam. Desfaça o que piorou."),
    ("Mensal", "Revise as Premissas (margem por marca, incrementalidade) e a Central de Promoções antes das datas comerciais."),
]


def build(ctx: Ctx) -> dict:
    pl = plano(ctx)
    if pl is None:
        return dict(sections=[B.section("vazio", "Sem campanhas", None, [B.text("Envie o relatório de campanhas por espaço de publicidade para usar a rotina semanal.", "warn")])], extra={})
    tw, tp, tb, nb = pl["tw"], pl["tp"], pl["tb"], pl["nb"]
    if pl["parcial"]:  # somas da base trazidas para o mesmo número de dias da semana em andamento
        f = pl["dias"] / 7
        tb = dict(tb, inv=tb["inv"] * f, rec=tb["rec"] * f, vendas=tb["vendas"] * f)
    base_lbl = (f"média das {nb} semanas fechadas anteriores" + (f", nos mesmos {pl['dias']} dias" if pl["parcial"] else "")) if pl["base"] else "sem semanas anteriores"
    tacos = ctx_tacos_semana(ctx, pl["sel"])
    k = [kpi("Investimento", tw["inv"], "brl", f"{base_lbl}: {B.brl(tb['inv'] / nb)}", _var(tw["inv"], tb["inv"] / nb)),
         kpi("Receita atribuída (sem atípico)", tw["rec"], "brl", f"{base_lbl}: {B.brl(tb['rec'] / nb)}", _var(tw["rec"], tb["rec"] / nb)),
         kpi("ROAS", tw["roas"], "x", f"{base_lbl}: {B.xx(tb['roas'])}" + (f" · semana anterior: {B.xx(tp['roas'])}" if tp else ""), _var(tw["roas"], tb["roas"])),
         kpi("Vendas por Ads", tw["vendas"], "int", f"{base_lbl}: {B.n(tb['vendas'] / nb)}", _var(tw["vendas"], tb["vendas"] / nb)),
         kpi("CPC", tw["cpc"], "brl", f"{base_lbl}: {B.brl(tb['cpc'], 2)}", _var(tw["cpc"], tb["cpc"])),
         kpi("Conversão do clique", tw["cvr"], "pct2", f"{base_lbl}: {B.pc(tb['cvr'], 2)}", _var(tw["cvr"], tb["cvr"]))]
    if tacos is not None:
        tm = ctx.P.values.get("tacos_max_pct")
        k.append(kpi("TACOS da semana", tacos, "pct2", f"máximo definido: {B.pc(tm / 100, 1)}" if tm is not None else "Ads ÷ vendas brutas da conta", tone="alto" if tm is not None and tacos * 100 > tm else None))
    rows = pl["rows"]
    cont = {a: sum(r["acao"] == a for r in rows) for a in PRIORIDADE}
    prem = []
    if not ctx.margem and not ctx.P.marcas:
        prem.append("Sem margem informada: as regras usam o ROAS objetivo de cada campanha como referência, e não o ponto de equilíbrio. Informe a margem na aba Premissas.")
    if ctx.P.fonte.get("incrementalidade_pct") == "padrão":
        lo, hi = ctx.P.incr_faixa
        prem.append(f"Incrementalidade no padrão de {B.pc(ctx.P.incr, 0)} (faixa de {B.pc(lo, 0)} a {B.pc(hi, 0)}), sem teste de pausa. “Subir ROAS objetivo” e “Pausar” só "
                    f"aparecem quando a campanha dá prejuízo mesmo com {B.pc(hi, 0)} de venda nova; abaixo do equilíbrio só no valor central, a campanha fica em “Observar”.")
    from .tab_cruzamento import conferencia_painel, painel_texto

    cp = conferencia_painel(ctx)
    extra_bl = [painel_texto(cp)] if cp and cp["gap_inv"] is not None and abs(cp["gap_inv"]) > 0.10 else []
    if pl["parcial"]:
        prem.insert(0, f"Semana em andamento: o relatório tem {pl['dias']} de 7 dias. A comparação é feita nos mesmos {pl['dias']} dias e nenhuma campanha recebe ajuste. "
                       f"A última semana fechada é a de {core.fmt_date(pl['cheias'][-1]) if pl['cheias'] else '—'}.")
    titulo_sem = f"Semana de {core.fmt_date(pl['sel'])} a {core.fmt_date(pl['ate'])}" + (f" (em andamento, {pl['dias']} de 7 dias)" if pl["parcial"] else "")
    S = [B.section("semana", titulo_sem, f"Comparada com a {base_lbl}", [B.kpis(k)] + extra_bl + [B.text(t, "warn") for t in prem]),
         B.section("ajustes", "Ajustes recomendados", "Uma ação por campanha, no passo definido nas Premissas", [
             B.kpis([kpi(a, cont[a], "int", tone="alto" if a in PRIORIDADE[:2] and cont[a] else ("ok" if a in PRIORIDADE[2:4] and cont[a] else None))
                     for a in PRIORIDADE[:6] if cont[a]] or [kpi("Ajustes", 0, "int", "nenhum ajuste necessário")]),
             B.table("Plano da semana", [col("camp", "Campanha"), col("acao", "Ação", "tag"), col("de_para", "De → para"), col("motivo", "Por quê"), col("inv", "Invest. semana", "brl"),
                                         col("var_inv", "vs média", "pcts"), col("roas", "ROAS", "x"), col("roas_base", "ROAS anteriores", "x"), col("be", "Equilíbrio", "x"),
                                         col("obj", "ROAS obj.", "x"), col("uso", "Uso verba", "pct0"), col("impacto", "Valor (R$)", "brl")], rows, page_size=20,
                     note="Regras: abaixo do equilíbrio na semana e nas anteriores → subir objetivo (ou pausar se abaixo de 70% do equilíbrio); verba no limite e ROAS 30% acima do equilíbrio → mais orçamento; "
                          "verba sobrando e ROAS 50% acima do equilíbrio → baixar objetivo. Valor: perda de margem da semana, ou teto de margem extra se o ROAS se mantiver."),
         ])]
    R = ctx.ca_full["rows"]
    last8 = pl["W"][max(0, pl["W"].index(pl["sel"]) - 7):pl["W"].index(pl["sel"]) + 1]
    g = R[R.de.isin(last8)].groupby(["camp", "de"]).agg(inv=("inv", "sum"), rec=("rec_limpa", "sum")).reset_index()
    camps = g.groupby("camp").inv.sum().sort_values(ascending=False)
    camps = camps[camps > 20].index.tolist()
    if camps:
        piv_r = g.assign(roas=g.rec / g.inv.where(g.inv > 0)).pivot(index="camp", columns="de", values="roas").reindex(index=camps, columns=last8)
        piv_i = g.pivot(index="camp", columns="de", values="inv").reindex(index=camps, columns=last8)
        labs = [core.fmt_date(w) for w in last8]
        S.append(B.section("historico", "Últimas 8 semanas por campanha", None, [
            B.heatmap("ROAS sem pedido atípico", camps, labs, piv_r.where(pd.notna(piv_r), None).values.tolist(), fmt="x",
                      note="Leia na horizontal: a tendência da campanha importa mais que uma semana isolada."),
            B.heatmap("Investimento", camps, labs, piv_i.where(pd.notna(piv_i), None).values.tolist(), fmt="brl")]))
    S.append(B.section("rotina", "Rotina semanal", None, [B.table(None, [col("quando", "Quando", "tag"), col("passo", "Passo")], [dict(quando=a, passo=b) for a, b in ROTINA], page_size=10)]))
    log = efeito_ajustes(ctx)
    S.append(B.section("diario", "Diário de ajustes", "Registre o que mudou para medir o efeito nas semanas seguintes", [
        B.table(None, [col("data", "Data"), col("camp", "Campanha"), col("acao", "Ajuste", "tag"), col("detalhe", "Detalhe"), col("roas_antes", "ROAS antes", "x"), col("roas_depois", "ROAS depois", "x"),
                       col("inv_antes", "Invest./sem antes", "brl"), col("inv_depois", "Invest./sem depois", "brl"), col("vendas_antes", "Vendas/sem antes", "num2"), col("vendas_depois", "Vendas/sem depois", "num2"),
                       col("status", "Medição", "tag")], log, page_size=15,
                note="Antes: até 2 semanas anteriores à data. Depois: até 2 semanas a partir da data. Mudanças de mercado (datas comerciais) também mexem nesses números.")
        if log else B.text("Nenhum ajuste registrado ainda. Use o formulário abaixo para registrar.", "info")]))
    extra = dict(semanas=[dict(de=w, label=f"{core.fmt_date(w)}" + ("" if w in pl["cheias"] else " (em andamento)")) for w in pl["W"]], semana=pl["sel"],
                 campanhas=sorted(ctx.ca_full["C"].camp.tolist()), ajustes=log)
    return dict(sections=S, extra=extra)


def export_xlsx(ctx: Ctx) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    pl = plano(ctx)
    wb = Workbook()
    ws = wb.active
    ws.title = "Plano da semana"
    ws.append([f"Semana de {core.fmt_date(pl['sel'])} a {core.fmt_date(pl['ate'])}"])
    ws["A1"].font = Font(bold=True, size=12)
    ws.append([])
    head = ["Campanha", "Ação", "De → para", "Por quê", "Investimento na semana", "ROAS", "ROAS anteriores", "ROAS de equilíbrio", "ROAS objetivo", "Uso da verba", "Valor (R$)"]
    ws.append(head)
    for c in ws[3]:
        c.font = Font(bold=True)
    for r in pl["rows"]:
        ws.append([r["camp"], r["acao"], r["de_para"], r["motivo"], round(r["inv"], 2), r["roas"], r["roas_base"], r["be"], r["obj"], r["uso"],
                   round(r["impacto"], 2) if r["impacto"] is not None else None])
    for col_, w in zip("ABCDEFGHIJK", [26, 22, 26, 90, 14, 10, 12, 12, 12, 10, 12]):
        ws.column_dimensions[col_].width = w
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()
