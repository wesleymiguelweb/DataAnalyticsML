"""Início: como a conta está, o que decidir agora e se os dados estão em dia."""
from __future__ import annotations

import pandas as pd

from . import central, custos, blocks as B
from . import core, origem
from .blocks import col, kpi
from .ctx import Ctx
from .clock import hoje
from .stats import div

# em que rotina cada decisão se resolve: o que é do dia (estoque, relatório do dia), da semana (Ads) ou do mês (preço, promoção, cadastro)
HORIZONTE = {"Escalar Ads": "semana", "Reduzir Ads": "semana", "Frente": "mes", "Custos": "mes", "Oferta": "dia", "Verba": "semana", "Dados": "semana", "Repor estoque": "dia", "Queda": "semana", "Pausar ou reestruturar": "semana", "Subir ROAS objetivo": "semana", "Aumentar orçamento": "semana", "Baixar ROAS objetivo": "semana",
             "Investigar": "semana", "Realocar verba": "semana", "Recuperar no ML": "semana", "Escalar no ML": "mes", "Levar ao ML": "mes", "Promoções": "mes", "Vincular": "mes", "config": "mes"}
PRIO = {"Reduzir Ads": 2, "Escalar Ads": 4, "Frente": 5, "Custos": 3, "Oferta": 2, "Verba": 3, "Realocar verba": 3, "config": 0, "Repor estoque": 1, "Pausar ou reestruturar": 2, "Subir ROAS objetivo": 2, "Recuperar no ML": 3, "Aumentar orçamento": 4, "Escalar no ML": 4,
        "Baixar ROAS objetivo": 5, "Investigar": 6, "Levar ao ML": 6, "Queda": 3, "Promoções": 7, "Vincular": 8, "Dados": 0}


def acoes(ctx: Ctx, completo: bool = False) -> list[dict]:
    """Decisões em aberto. completo=True junta as do Plano de ação (plano.extras): Lucro por produto, Base de custos, frentes medidas e avisos.
    O Início usa a lista curta, que sai rápido; a tela Plano de ação usa a completa. A situação de cada ação é a mesma nas duas."""
    it = []
    P = ctx.P
    if P.margem is None and not P.marcas and ctx.ds("custos") is None:
        base = custos.base_equilibrio(ctx)
        if base is None:
            it.append(dict(id="config:margem", area="Premissas", tipo="config", titulo="Definir a margem de contribuição",
                           porque="Sem margem não há ROAS de equilíbrio, prejuízo por campanha nem desconto suportado.", valor=None, vtipo="", link="premissas"))
        elif base["provisorio"]:
            # a margem real nunca será conhecida: com a tabela de preço o equilíbrio de Ads já existe, e o que falta são os custos do ML
            it.append(dict(id="config:ml", area="Premissas", tipo="config", titulo="Informar os custos do Mercado Livre para tirar o “provisório” do equilíbrio",
                           porque="O equilíbrio de Ads já sai da tabela de preço, mas ainda usa valores padrão em: " + ", ".join(base["provisorio"]) + ".", valor=None, vtipo="", link="premissas"))
    from .tab_dados import status

    for f in status(ctx):
        if f["status"] == "desatualizado" and f["tipo"] in ("campanhas", "conta_dia", "canais"):
            it.append(dict(id=f"dados:{f['tipo']}:{f['periodo']}", area="Dados", tipo="Dados", titulo=f"Atualizar: {f['relatorio']}",
                           porque=f"O último dado é de {f['idade']} dias atrás; a rotina pede atualização {f['freq'].lower()}.", valor=None, vtipo="", link="dados"))
    from .tab_cruzamento import conferencia_painel

    cp = conferencia_painel(ctx)
    if cp and cp["gap_inv"] is not None and abs(cp["gap_inv"]) > 0.10:
        it.append(dict(id=f"dados:painel:{cp['de']}:{cp['ate']}", area="Dados", tipo="Dados", titulo="Relatório de campanhas incompleto frente ao painel do Mercado Ads",
                       porque=f"O painel mostra {B.brl(cp['inv_p'])} investidos e o relatório soma {B.brl(cp['inv_r'])} ({B.pc(cp['gap_inv'], 0, True)}). "
                              "ROAS e regras de Ads ficam distorcidos até exportar de novo com todas as campanhas.", valor=None, vtipo="", link="auditoria"))
    elif ctx.ds("campanhas") is not None and not cp:
        it.append(dict(id="config:painel", area="Premissas", tipo="config", titulo="Conferir o relatório de Ads com o painel do Mercado Ads",
                       porque="Copie investimento e receita de um período do painel em Premissas › Conferência. Sem isso não dá para saber se o relatório traz todas as campanhas.",
                       valor=None, vtipo="", link="premissas"))
    if ctx.ds("canais") is not None or ctx.ds("pedidos") is not None:  # estoque: base de pedidos; sem ela, o relatório antigo
        from .tab_oportunidades import analisar

        A = analisar(ctx)
        if A:
            por = {}
            for r in A["rows"]:
                por.setdefault(r["decisao"], []).append(r)
            for dec, n in (("Repor estoque", 3), ("Recuperar no ML", 3), ("Escalar no ML", 2), ("Levar ao ML", 2)):
                for r in por.get(dec, [])[:n]:
                    it.append(dict(id=f"op:{r['chave']}:{dec}", area="Produto", tipo=dec, titulo=f"{dec}: {r['produto']}", porque=r["porque"] + " " + r["acao"],
                                   valor=r["valor"], vtipo=r["vtipo"], link="oportunidades"))
            pend = [p for p in A["pendentes"] if p["rec"] >= 5000]
            if pend:
                it.append(dict(id="vinc:pendentes", area="Produto", tipo="Vincular", titulo=f"Confirmar {len(pend)} anúncio(s) relevantes sem produto do ERP",
                               porque=f"Somam {B.brl(sum(p['rec'] for p in pend))} de receita no ML e ficam fora da análise de estoque até serem vinculados. Maior: {pend[0]['titulo']}.",
                               valor=None, vtipo="", link="oportunidades"))
    else:
        from .conta_extra import queda_plano

        for r in queda_plano(ctx)[:3]:
            it.append(dict(id=f"queda:{r['frente'][:40]}", area="Anúncios", tipo="Queda", titulo=r["frente"], porque=r["acao"], valor=r["impacto"], vtipo="ritmo mensal perdido", link="diagnostica"))
    if ctx.ca_full is not None:
        from .tab_semanal import plano

        pl = plano(ctx)
        for r in pl["rows"]:
            if r["acao"] in ("Pausar ou reestruturar", "Subir ROAS objetivo", "Aumentar orçamento", "Baixar ROAS objetivo", "Investigar"):
                it.append(dict(id=f"ads:{r['camp']}:{pl['sel']}:{r['acao']}", area="Ads", tipo=r["acao"], titulo=f"{r['acao']}: {r['camp']}" + (f" ({r['de_para']})" if r["de_para"] else ""),
                               porque=r["motivo"], valor=r["impacto"], vtipo=r["tipo_imp"], link="semanal"))
    if ctx.ds("ads_anuncio") is not None:
        from . import tab_investimento

        X = tab_investimento.dados(ctx)
        sg = X["sugestao"] if X else None
        if sg and sg.get("moves"):
            e = sg["efeito"]["d_rec"]
            quem = "; ".join(f"{'tirar' if m['tipo'] == 'tirar' else 'pôr'} {B.brl(abs(m['valor']))} {'de' if m['tipo'] == 'tirar' else 'em'} {m['camp']}" for m in sg["moves"])
            it.append(dict(id=f"inv:realoc:{X['janela']['de']}:{X['janela']['ate']}:{round(sg['valor'])}", area="Ads", tipo="Realocar verba",
                           titulo=f"Realocar {B.brl(sg['valor'])} entre campanhas, sem aumentar o gasto",
                           porque=f"{quem}. Receita extra esperada {B.brl(e['p50'])} (intervalo de 80%: {B.brl(e['p10'])} a {B.brl(e['p90'])}); no cenário pessimista, {B.brl(sg['efeito_pess']['d_rec']['p50'])}. "
                                  "Cada campanha tem de ser conferida no simulador antes de mexer.",
                           valor=e["p50"], vtipo="receita extra esperada (mediana), sem gastar mais", link="investimento"))
    if P.margem is not None or P.marcas or ctx.ds("custos") is not None:
        from .tab_promocoes import tabela

        T = tabela(ctx)["T"]
        n = int((T.motivo == "ok").sum())
        if n:
            it.append(dict(id=f"promo:{P.values.get('promo_margem_min_pct')}:{len(T)}", area="Promoções", tipo="Promoções", titulo=f"Enviar o desconto suportado de {n} anúncios à Central de Promoções",
                           porque="A planilha limita a sua contribuição em cada promoção ao que a margem aguenta. Refaça quando mudar preço, custo ou piso de margem.", valor=None, vtipo="", link="promocoes"))
    from . import plano

    if completo:
        vistos = {a["id"] for a in it}
        it += [a for a in plano.extras(ctx) if a["id"] not in vistos]
    st = ctx.store.acoes.data if getattr(ctx.store, "acoes", None) else {}
    for a in it:
        a["prio"] = 1 if a.pop("urgente", False) else PRIO.get(a["tipo"], 9)
        a["hz"] = "dia" if a["id"].startswith("dados:conta_dia") else ("semana" if a["id"].startswith("dados:campanhas") or a["id"].startswith("dados:painel") else HORIZONTE.get(a["tipo"], "mes"))
    plano.situacao(it, st)
    ordem = {"em andamento": 0, "a fazer": 1, "feito": 2, "ignorado": 3}
    it.sort(key=lambda a: (ordem.get(a["status"], 1), not a["atrasada"], a["prio"], -(a["valor"] or 0)))
    return it


def build(ctx: Ctx) -> dict:
    from . import painel

    k = []
    M = ctx.mes
    if M is not None and len(M):
        last = M.iloc[-1]
        prev = M.iloc[-2] if len(M) >= 2 else None
        k.append(kpi(f"Vendas brutas {core.mes_label(last.k)}", float(last.rec), "brl", f"{core.mes_label(prev.k)}: {B.brl(prev.rec)}" if prev is not None else None,
                     div(last.rec - prev.rec, prev.rec) if prev is not None else None))
        k.append(kpi("Conversão do mês", float(last.conv), "pct2", f"{core.mes_label(prev.k)}: {B.pc(prev.conv, 2)}" if prev is not None else None, div(last.conv - prev.conv, prev.conv) if prev is not None else None))
    if ctx.ritmo:
        r = ctx.ritmo
        k.append(kpi("Venda por dia, últimos dias", r["r1"], "brl", f"resto do mês: {B.brl(r['r0'])}", div(r["r1"] - r["r0"], r["r0"])))
    meta = ctx.P.values.get("meta_receita_mes")
    if meta and M is not None:
        k.append(kpi("Distância da meta mensal", float(meta - M.rec.iloc[-1]), "brl", f"meta {B.brl(meta)}", tone="alto" if M.rec.iloc[-1] < meta else "ok"))
    if ctx.ca_full is not None:
        roas = ctx.ca4["tot"]["roas_limpo"]
        be = ctx.ca_full["be"]
        k.append(kpi("ROAS de Ads, 4 semanas", roas, "x", f"equilíbrio {B.xx(be)}" if be else "sem margem: sem equilíbrio", tone=("ok" if roas >= be else "alto") if be else None))
    if ctx.P.medidas.get("tacos") is not None:
        k.append(kpi("TACOS medido", ctx.P.medidas["tacos"], "pct2", "Ads ÷ vendas brutas da conta"))
    A = acoes(ctx)
    fazer = [a for a in A if a["status"] == "a fazer"]
    if M is not None and len(M):
        k[0]["spark"] = [float(x) for x in M.rec]
    S = [B.section("conta", "Como está a conta", None, [B.kpis(k)] if k else [B.text("Envie o desempenho dos produtos por mês para ver a conta.", "warn")])]
    for hz in ("dia", "semana", "mes"):
        try:
            S += painel.build(ctx, hz)
        except Exception as e:  # um relatório com formato inesperado não derruba o painel inteiro
            S.append(B.section(f"hz_{hz}_erro", painel.HORIZONTES[hz], None, [B.text(f"Não foi possível montar esta visão: {e}", "warn")]))
    S.append(B.section("fila", "Decisões em aberto", f"{len(fazer)} a fazer, ordenadas por urgência e valor. A lista completa, com Lucro por produto, "
                       "Base de custos e as frentes medidas, fica em Painel › Plano de ação", []))
    from .tab_dados import status

    fontes = status(ctx)
    ruins = [f for f in fontes if f["status"] in ("desatualizado", "falta", "exemplo")]
    S.append(B.section("dados", "Saúde dos dados", None, [
        B.table(None, [col("relatorio", "Relatório"), col("status", "Situação", "tag"), col("periodo", "Período"), col("idade", "Dias desde o fim", "int"), col("habilita", "Habilita")],
                fontes, page_size=12, note=("Relatórios com “exemplo” ainda são os arquivos que vieram com o app." if any(f["status"] == "exemplo" for f in fontes) else None))
    ] if ruins else [B.text("Todos os relatórios estão em dia.", "ok")]))
    from .tab_semanal import semanas as _semanas

    W = _semanas(ctx)
    sel = ctx.semana if ctx.semana in W else (W[-1] if W else None)
    return dict(sections=S, extra=dict(acoes=A, semanas=[dict(de=w, label=core.fmt_date(w)) for w in W], semana=sel, prev_mes=ctx.__dict__.get("_prev_mes"), centrais=central.resumo(A)))


def instrumentos(ctx: Ctx, acoes_lista: list[dict] | None = None) -> list[dict]:
    """Painel fixo do cockpit: os números que o administrador olha antes de qualquer decisão."""
    out = []
    M = ctx.mes
    if M is not None and len(M):
        last, prev = M.iloc[-1], (M.iloc[-2] if len(M) >= 2 else None)
        d = div(last.rec - prev.rec, prev.rec) if prev is not None else None
        meta = ctx.P.values.get("meta_receita_mes")
        nota = f"{core.mes_label(prev.k)} {B.brl(prev.rec)}" if prev is not None else None
        if meta:
            nota = f"meta {B.brl(meta)}: " + ("batida" if last.rec >= meta else f"faltam {B.brl(meta - last.rec)}")
        out.append(kpi(f"Vendas {core.mes_label(last.k)}", float(last.rec), "brl", nota, d,
                       tone=("ok" if d and d > 0 else "alto") if d is not None else None, spark=[float(x) for x in M.rec], link="descritiva"))
    if ctx.dia is not None and ctx.ritmo:
        D = ctx.ds("conta_dia").df
        r = ctx.ritmo
        d = div(r["r1"] - r["r0"], r["r0"])
        out.append(kpi(f"Venda por dia, últimos {r['dias']}", r["r1"], "brl", f"resto do mês {B.brl(r['r0'])}", d, tone="ok" if d >= 0 else "alto", spark=[float(x) for x in D.rec], link="descritiva"))
    if M is not None and len(M) and "conv" in M:
        cv = M.conv.astype(float)
        d = div(cv.iloc[-1] - cv.iloc[-2], cv.iloc[-2]) if len(M) >= 2 else None
        out.append(kpi("Conversão do mês", float(cv.iloc[-1]), "pct2", f"{core.mes_label(M.k.iloc[-2])} {B.pc(cv.iloc[-2], 2)}" if len(M) >= 2 else None, d,
                       tone=("ok" if d >= 0 else "alto") if d is not None else None, spark=[float(x) for x in cv], link="diagnostica"))
    if ctx.ca_full is not None:
        W = ctx.ca_full["semanas"]
        W = W[~W.parcial] if "parcial" in W else W
        roas_w = [div(a - b, c) for a, b, c in zip(W.rec, W.rec_atip, W.inv)]
        roas = ctx.ca4["tot"]["roas_limpo"]
        be = ctx.ca_full["be"]
        out.append(kpi("ROAS 4 semanas", roas, "x", f"equilíbrio {B.xx(be)}" if be else "sem margem definida", tone=("ok" if roas >= be else "alto") if be else "warn",
                       spark=roas_w, link="semanal"))
    from .tab_cruzamento import conferencia_painel

    try:
        cp = conferencia_painel(ctx)
    except Exception:
        cp = None
    gap = cp["gap_inv"] if cp and cp.get("gap_inv") is not None and abs(cp["gap_inv"]) > 0.05 else None
    if gap is not None and out and out[-1]["label"] == "ROAS 4 semanas":
        out[-1]["note"] = f"relatório {B.pc(abs(gap), 0)} {'abaixo' if gap < 0 else 'acima'} do painel"
        out[-1]["tone"] = "warn"
        out[-1]["link"] = "cruzamento"
    t = ctx.P.medidas.get("tacos")
    if t is not None:
        tm = ctx.P.values.get("tacos_max_pct")
        per = ctx.P.medidas.get("tacos_meses") or "meses completos"
        nota = f"{per} · máx. {B.pc(tm / 100, 1)}" if tm is not None else f"Ads ÷ vendas brutas, {per}"
        tom = ("alto" if t * 100 > tm else "ok") if tm is not None else None
        if gap is not None:
            nota, tom = f"Ads {B.pc(abs(gap), 0)} {'abaixo' if gap < 0 else 'acima'} do painel", "warn"
        out.append(kpi("TACOS", t, "pct2", nota, tone=tom, link="ads_base"))
    if acoes_lista is not None:
        aberto = [a for a in acoes_lista if a["status"] == "a fazer"]
        urg = [a for a in aberto if a["prio"] <= 2]
        risco = sum((a["valor"] or 0) for a in aberto if a["tipo"] == "Repor estoque")
        nota = f"{len(urg)} urgentes" + (f"; {B.brl(risco)}/mês parados sem estoque" if risco else "")
        out.append(kpi("Decisões abertas", len(aberto), "int", nota, tone="alto" if urg else ("ok" if not aberto else None), link="inicio"))
    from .tab_resultado import dados as resultado

    try:
        R = resultado(ctx)
    except Exception:
        R = None
    if R:
        a_ = R["atual"]
        if a_["completo"] and a_["rap"] is not None:
            out.append(kpi(f"Resultado após Ads {a_['mes']}", a_["rap"], "brl", f"margem {B.pc(a_['mc_pct'], 1)} antes de Ads",
                           tone="ok" if a_["rap"] > 0 else "alto", spark=[m["rap"] for m in R["meses"] if m["rap"] is not None] or None, link="resultado"))
        elif a_["completo"]:
            out.append(kpi("Margem antes de Ads", a_["mc_pct"], "pct", "sem Ads no mês", tone="ok" if a_["mc"] > 0 else "alto", link="resultado"))
        else:
            be_ = custos.base_equilibrio(ctx)
            if be_:
                out.append(kpi("Resultado após Ads", "sem margem real", "text", "Ads medido pelo equilíbrio da tabela de preço" + (" (provisório)" if be_["provisorio"] else ""), link="custos",
                               origem=origem.ref(ctx, ["tabela_preco", "premissas"], "calculado", "sem a margem real, o equilíbrio de Ads vem da tabela de preço")))
            else:
                out.append(kpi("Resultado após Ads", "falta custo", "text", "informe os custos de venda", tone="warn", link="resultado"))
    from .tab_dados import status

    f = status(ctx)
    com = [x for x in f if x["status"] != "falta" and x["idade"] is not None]
    atras = [x for x in f if x["status"] == "desatualizado"]
    exemplo = [x for x in f if x["status"] == "exemplo"]
    velho = max(com, key=lambda x: x["idade"]) if com else None
    partes = []
    if atras:
        partes.append(f"{len(atras)} atrasado{'s' if len(atras) > 1 else ''}")
    if exemplo:
        partes.append(f"{len(exemplo)} vieram com o app")
    if not partes:
        partes.append("todos em dia")
    valor = f"até {core.fmt_date(str(hoje() - pd.Timedelta(days=velho['idade'])))}" if velho else "sem relatórios"
    out.append(kpi("Dados mais antigos", valor, "text", "; ".join(partes), tone="alto" if atras else ("warn" if exemplo or not com else "ok"), link="dados"))
    from . import origem as O

    pm = O.periodo_mes(ctx, M.k.iloc[-1]) if M is not None and len(M) else None
    ORI = {"Vendas": lambda: O.ref(ctx, ["conta_mes"], "medido", periodo=pm),
           "Venda por dia": lambda: O.ref(ctx, ["conta_dia", "conta_mes"], "calculado", "dias do relatório diário contra o resto do mês (relatório mensal menos os dias medidos)",
                                          periodo=(ctx.ritmo["de"], ctx.ritmo["ate"]) if ctx.ritmo else None),
           "Conversão": lambda: O.ref(ctx, ["conta_mes"], "calculado", "vendas ÷ visitas únicas", periodo=pm),
           "ROAS": lambda: O.ref(ctx, ["campanhas"], "calculado", "receita ÷ investimento das 4 últimas semanas, sem pedidos atípicos", periodo=(ctx.ca4["de"], ctx.ca4["rows"].ate.max()) if ctx.ca4 else None),
           "TACOS": lambda: O.ref(ctx, ["campanhas", "conta_mes"], "calculado", "investimento em Ads ÷ vendas brutas, nos meses em que gasto e vendas cobrem o mês inteiro (regra única: Ads × faturamento)",
                                      periodo=(ctx.P.medidas["tacos_de"], ctx.P.medidas["tacos_ate"]) if ctx.P.medidas.get("tacos_de") else None),
           "Decisões": lambda: O.ref(ctx, ["premissas"], "calculado", "regras do app sobre os relatórios enviados; cada decisão traz o motivo"),
           "Margem": lambda: O.ref(ctx, ["conta_mes", "premissas"], "calculado", "vendas − custos de venda (custos são premissas)", periodo=pm),
           "Resultado": lambda: O.ref(ctx, ["conta_mes", "premissas"], "calculado", "vendas − custos de venda − Ads (custos são premissas)", periodo=pm),
           "Dados": lambda: O.ref(ctx, ["premissas"], "calculado", "data do fim de cada relatório contra a frequência recomendada")}
    for k in out:
        f = next((v for p, v in ORI.items() if k["label"].startswith(p)), None)
        if f and k.get("origem") is None:
            try:
                k["origem"] = f()
            except Exception:
                k["origem"] = None
    curtos = {"Venda por dia": "Venda por dia", "Conversão": "Conversão", "ROAS": "ROAS 4 sem.", "TACOS": "TACOS", "Decisões": "Decisões", "Margem": "Margem", "Resultado": "Resultado", "Dados": "Dados"}
    for k in out:
        k["curto"] = next((v for p, v in curtos.items() if k["label"].startswith(p)), k["label"])
        if k["label"] == "TACOS" and ctx.P.medidas.get("tacos_de"):
            from . import ads_base as AB  # o topo diz de que meses é o TACOS: o mesmo número das outras telas para esses meses
            a, z = AB.mes_txt(ctx.P.medidas["tacos_de"][:7]).split("/")[0], AB.mes_txt(ctx.P.medidas["tacos_ate"][:7]).split("/")[0]
            k["curto"] = f"TACOS {a}–{z}" if a != z else f"TACOS {a}"
    return out
