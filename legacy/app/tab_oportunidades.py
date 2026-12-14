"""Oportunidades por produto: estoque (ERP) × desempenho e atribuição no Mercado Livre × Ads da marca.

Pergunta que a aba responde: em quais produtos com estoque vale acelerar, recuperar ou levar ao ML,
e em quais é melhor frear (sem estoque) ou girar (estoque parado)."""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import blocks as B
from . import core
from .blocks import col, kpi
from .casamento import casar, grupos_erp
from .ctx import Ctx
from .stats import div

F = 30.4
ORDEM = ["Repor estoque", "Recuperar no ML", "Escalar no ML", "Levar ao ML", "Girar estoque", "Estoque curto", "Manter"]


def _anuncios(ctx: Ctx) -> tuple[pd.DataFrame, dict]:
    h = ctx.ds("publicacoes_hist") or ctx.ds("publicacoes")
    r = ctx.ds("publicacoes")
    agg = dict(titulo=("titulo", "first"), cores_var=("variacao", lambda x: " ".join(set(x))), status=("status", "first"),
               vis=("vis", "sum"), vendas=("vendas", "sum"), uni=("uni", "sum"), rec=("rec", "sum"))
    L = h.df.groupby("id").agg(**agg).reset_index()
    info = dict(dias_h=core.days_between(h.meta["de"], h.meta["ate"]) + 1 if h.meta.get("de") and h.meta.get("ate") else None, tem_recente=False)
    if r is not None and r is not h and r.meta.get("de") and h.meta.get("de") and h.meta["de"] <= r.meta["de"] and h.meta["ate"] >= r.meta["ate"]:
        R = r.df.groupby("id").agg(vis_r=("vis", "sum"), vendas_r=("vendas", "sum"), rec_r=("rec", "sum"), status_r=("status", "first"))
        L = L.merge(R, on="id", how="left").fillna({"vis_r": 0, "vendas_r": 0, "rec_r": 0})
        L["status"] = L.status_r.where(L.status_r.notna(), L.status)
        dr = core.days_between(r.meta["de"], r.meta["ate"]) + 1
        dp = info["dias_h"] - dr
        info.update(tem_recente=dp >= 30, dias_r=dr, dias_p=dp, rec_de=r.meta["de"], rec_ate=r.meta["ate"])
        if info["tem_recente"]:
            L["ml_agora"] = L.rec_r / dr * F
            L["ml_antes"] = (L.rec - L.rec_r).clip(lower=0) / dp * F
            L["vis_agora"] = L.vis_r / dr * F
            L["vis_antes"] = (L.vis - L.vis_r).clip(lower=0) / dp * F
    if not info["tem_recente"]:
        d = info["dias_h"] or 30
        L["ml_agora"] = L["ml_antes"] = L.rec / d * F
        L["vis_agora"] = L["vis_antes"] = L.vis / d * F
    L["ativo"] = L.status.str.lower().str.startswith("ativ")
    return L, info


def _ads_marca(ctx: Ctx) -> dict:
    ca = ctx.ca_full
    if ca is None:
        return {}
    R = ca["rows"]
    w = sorted(R.de.unique())[-4:]
    g = R[R.de.isin(w)].assign(marca=lambda d: d.camp.map(core.brand_of))
    out = {}
    C = ca["C"].set_index("camp")
    for m, x in g.groupby("marca"):
        inv, rec = float(x.inv.sum()), float(x.rec_limpa.sum())
        camps = x.groupby("camp").inv.sum().sort_values(ascending=False)
        top = camps.index[0] if len(camps) else None
        be = float(C.loc[top, "be"]) if top in C.index else 0.0
        out[m] = dict(inv=inv, rec=rec, roas=div(rec, inv), be=be, camp=top, obj=float(C.loc[top, "obj"]) if top in C.index else None)
    return out


JANELA_PEDIDOS = 90  # dias de vendas da base de pedidos usados para velocidade, cobertura e participação do ML


def _grupos_pedidos(ctx: Ctx) -> tuple[pd.DataFrame, dict] | None:
    """Uma linha por EAN da base de pedidos: estoque (foto da exportação), vendas dos últimos 90 dias em todos os canais e só no
    ML, preço médio e marca pela regra única. Substitui o relatório antigo de mais vendidos (38 produtos casados por título)."""
    pe = ctx.ds("pedidos")
    if pe is None or pe.df is None or pe.df.empty:
        return None
    from . import ads_base as AB

    d = pe.df[pe.df.ean != ""]
    ref = pe.meta.get("estoque_em") or pe.meta.get("ate")
    ini = (pd.Timestamp(ref) - pd.Timedelta(days=JANELA_PEDIDOS - 1)).strftime("%Y-%m-%d")
    snap = d.drop_duplicates("ean", keep="last").set_index("ean")
    j = d[d.data.notna() & (d.data >= ini) & (d.data <= ref)]
    ml = j.canal.str.upper().str.contains("MERCADO LIVRE|MELI", regex=True)
    v = j.groupby("ean").agg(qtde=("qtde", "sum"), total=("total", "sum"))
    vml = j[ml].groupby("ean").qtde.sum()
    eans = sorted(set(v.index) | set(snap.index[snap.est_total.fillna(0) > 0]))
    M = AB.marcas(ctx)
    rows = []
    for e in eans:
        sn = snap.loc[e]
        est = float(sn.est_total or 0.0)
        mk = (M.get(e) or {}).get("marca", "Pendente")
        rows.append(dict(chave=e, ean=e, descricao=str(sn.descricao or e), marca_erp=str(sn.seller or ""), codigos=str(sn.codigo or ""), n_codigos=1,
                         estoque=max(0.0, est), estoque_neg=est < 0, qtde=float(v.qtde.get(e, 0.0)), total=float(v.total.get(e, 0.0)),
                         erp_ml_uni=float(vml.get(e, 0.0)), marca=mk))
    G = pd.DataFrame(rows)
    G["preco"] = G.total / G.qtde.where(G.qtde > 0)
    return G, dict(ref=ref, ini=ini)


def _casar_ean(ctx: Ctx, G: pd.DataFrame, L: pd.DataFrame) -> pd.DataFrame:
    """Anúncio → produto pelo EAN do anúncio (exato). Sem EAN: fica fora, sem adivinhar pelo título."""
    from . import ads_base as AB

    a2e = AB.anuncio_ean(ctx)
    pos = {e: i for i, e in enumerate(G.ean)}
    ids = L.id.astype(str)
    g = [pos.get(a2e.get("".join(ch for ch in i if ch.isdigit()), ""), None) for i in ids]
    M = pd.DataFrame(dict(id=L.id, g=g))
    M["conf"] = ["exata" if x is not None else "sem EAN no ERP" for x in g]
    M["metodo"] = ["EAN do anúncio" if x is not None else "" for x in g]
    M["nota"], M["alt"] = 1.0, None
    return M.merge(L, on="id")


def analisar(ctx: Ctx) -> dict | None:
    cn = ctx.ds("canais")
    if ctx.ds("publicacoes_hist") is None and ctx.ds("publicacoes") is None:
        return None
    gp = _grupos_pedidos(ctx)
    if gp is None and cn is None:
        return None
    P = ctx.P
    L, info = _anuncios(ctx)
    if gp is not None:  # fonte única de estoque: a base de pedidos, casada pelo EAN
        G, pinfo = gp
        M = _casar_ean(ctx, G, L)
        per_erp = float(JANELA_PEDIDOS)
        per_fonte = f"base de pedidos: vendas de {core.fmt_date(pinfo['ini'])} a {core.fmt_date(pinfo['ref'])}, estoque de {core.fmt_date(pinfo['ref'])}"
        info["fonte"] = "pedidos"
    else:
        G = grupos_erp(cn.df)
        manual = {r["id"]: r["codigo"] for r in (ctx.ds("custos").df.to_dict("records") if ctx.ds("custos") is not None else []) if r.get("codigo")}
        manual.update(getattr(ctx.store, "vinculos", None).data if getattr(ctx.store, "vinculos", None) else {})
        M = casar(G, L, manual).merge(L, on="id")
        per_erp = P.num("canais_periodo_dias") if P.values.get("canais_periodo_dias") else (info["dias_h"] or 334)
        per_fonte = "informado" if P.values.get("canais_periodo_dias") else "padrão: período do relatório longo de publicações"
        info["fonte"] = "canais"
    ok = M[M.g.notna()].copy()
    ok["g"] = ok.g.astype(int)
    inclui_ml = P.values.get("canais_inclui_ml", "sim") == "sim"
    cmin, calerta, cexc = P.num("cobertura_min_dias", 30), P.num("cobertura_alerta_dias", 15), P.num("cobertura_excesso_dias", 120)
    conv_ref = div(L.vendas.sum(), L.vis.sum())
    ads = _ads_marca(ctx)
    a = ok.groupby("g").agg(n=("id", "size"), ativos=("ativo", "sum"), ml_rec=("rec", "sum"), ml_uni=("uni", "sum"), ml_vis=("vis", "sum"), ml_vendas=("vendas", "sum"),
                            ml_agora=("ml_agora", "sum"), ml_antes=("ml_antes", "sum"), vis_agora=("vis_agora", "sum"), vis_antes=("vis_antes", "sum"),
                            conf=("conf", lambda x: "exata" if (x == "exata").all() else ("alta" if (x.isin(["exata", "alta"])).mean() >= 0.5 else "média")),
                            ids=("id", lambda x: list(x)))
    D = G.join(a, how="left")
    for c in ("n", "ativos", "ml_rec", "ml_uni", "ml_vis", "ml_vendas", "ml_agora", "ml_antes", "vis_agora", "vis_antes"):
        D[c] = D[c].fillna(0.0)
    D["vel_dia"] = D.qtde / per_erp
    D["erp_mes"] = D.total / per_erp * F
    D["cobertura"] = np.where(D.vel_dia > 0, D.estoque / D.vel_dia.where(D.vel_dia > 0, 1), np.inf)
    D["estoque_rs"] = D.estoque * D.preco.fillna(0)
    if info.get("fonte") == "pedidos":  # ML e total da mesma base e da mesma janela de 90 dias
        D["share_ml"] = np.where(D.qtde > 0, D.erp_ml_uni / D.qtde.where(D.qtde > 0, 1), np.nan)
        D["inconsistente"] = False
    else:
        D["share_ml"] = np.where(D.qtde > 0, D.ml_uni / D.qtde if inclui_ml else D.ml_uni / (D.ml_uni + D.qtde), np.nan)
        D["inconsistente"] = inclui_ml & (D.ml_uni > D.qtde * 1.05)
    D["conv_ml"] = D.ml_vendas / D.ml_vis.where(D.ml_vis > 0)
    D["dado_ml"] = np.where((D.ml_vis >= 300) & (D.ml_vendas >= 15), "boa", np.where(D.ml_vis >= 100, "parcial", "fraca"))
    D["ads"] = D.marca.map(lambda m: ads.get(m))
    D["atrib"] = [("boa" if dm == "boa" and ad and ad["inv"] >= 100 else ("só ML" if dm == "boa" else ("parcial" if dm == "parcial" else "fraca"))) for dm, ad in zip(D.dado_ml, D.ads)]
    boas = D[(D.dado_ml == "boa") & D.share_ml.notna() & ~D.inconsistente]
    share_ref = float(min(0.6, boas.share_ml.median())) if len(boas) >= 3 else None
    rows = []
    for i, r in D.iterrows():
        ad = r.ads or {}
        ads_txt = ""
        if ad.get("camp"):
            luc = ad["be"] and ad["roas"] >= ad["be"]
            ads_txt = f" Ads da marca nas últimas 4 semanas: ROAS {B.xx(ad['roas'])}" + (f" (equilíbrio {B.xx(ad['be'])})" if ad["be"] else "") + f", campanha principal {ad['camp']}."
            if not luc and ad["be"]:
                ads_txt += " A campanha da marca está abaixo do equilíbrio: acelere por preço e vitrine antes de pôr mais verba."
        dec, porque, acao, valor, vtipo = "Manter", "", "", None, ""
        if r.estoque <= 0:
            dec, valor, vtipo = "Repor estoque", r.erp_mes, "receita mensal em risco (ERP)"
            porque = f"Sem estoque e vende {B.n(r.vel_dia * F)} unidades por mês somando os canais."
            acao = "Repor com prioridade. Até chegar: pausar Ads e promoções dos anúncios deste produto para não pagar por clique sem entrega."
        elif r.cobertura < calerta:
            dec = "Estoque curto"
            porque = f"Estoque cobre {B.n(r.cobertura)} dias no ritmo atual (limite de alerta: {B.n(calerta)})."
            acao = "Não acelerar: sem promoção e sem aumentar Ads. Repor antes da próxima data comercial."
        elif r.n == 0 and float(getattr(r, "erp_ml_uni", 0.0) or 0.0) > 0:
            porque = (f"Sem anúncio com este EAN, mas o ERP registra {B.n(r.erp_ml_uni)} unidades vendidas no Mercado Livre em {B.n(per_erp)} dias: "
                      "sai em kit ou em anúncio com outro código.")
            acao = "Nada a criar. Se quiser medir este produto no ML, informe o EAN do anúncio no Cadastro de produtos."
        elif r.n == 0:
            dec = "Levar ao ML"
            porque = f"Vende {B.brl(r.erp_mes)} por mês nos canais e não tem anúncio casado no Mercado Livre."
            if share_ref is not None:
                valor, vtipo = r.erp_mes * share_ref, f"teto: ML com a participação típica ({B.pc(share_ref, 0)})"
            acao = "Conferir se o anúncio existe com outro título (vincule abaixo). Se não existir, criar anúncio e incluir na campanha da marca."
        elif info["tem_recente"] and r.ml_antes >= 1000 and r.ml_agora < 0.6 * r.ml_antes and r.cobertura >= cmin:
            dec, valor, vtipo = "Recuperar no ML", r.ml_antes - r.ml_agora, "ritmo mensal perdido no ML"
            if r.ativos == 0:
                causa = "os anúncios casados estão inativos"
            elif r.vis_antes and r.vis_agora < 0.6 * r.vis_antes:
                causa = f"as visitas caíram de {B.n(r.vis_antes)} para {B.n(r.vis_agora)} por mês"
            else:
                causa = "a conversão caiu com as visitas estáveis"
            porque = f"No ML caiu de {B.brl(r.ml_antes)} para {B.brl(r.ml_agora)} por mês: {causa}. Há estoque para {B.n(min(r.cobertura, 999))} dias."
            acao = ("Reativar os anúncios. " if r.ativos == 0 else "Checar posição no catálogo e preço contra concorrentes; " +
                    "incluir os anúncios na campanha da marca com ROAS objetivo próximo do equilíbrio.") + ads_txt
        elif r.cobertura >= cmin and r.dado_ml == "boa" and r.conv_ml >= conv_ref and share_ref is not None and r.share_ml < share_ref:
            dec, valor, vtipo = "Escalar no ML", (share_ref - r.share_ml) * r.erp_mes, f"teto: ML com a participação típica ({B.pc(share_ref, 0)})"
            porque = (f"Converte {B.pc(r.conv_ml, 2)} no ML (conta: {B.pc(conv_ref, 2)}) e o ML tem só {B.pc(r.share_ml, 0)} das vendas do produto. "
                      f"Estoque para {B.n(min(r.cobertura, 999))} dias.")
            acao = "Mais tráfego: incluir em Ads com ROAS objetivo perto do equilíbrio e usar o desconto suportado da aba Promoções em datas de pico." + ads_txt
        elif r.cobertura > cexc:
            dec, valor, vtipo = "Girar estoque", r.estoque_rs, "capital parado em estoque"
            porque = f"Estoque para {B.n(min(r.cobertura, 9999))} dias no ritmo atual."
            acao = "Promoção dentro do desconto suportado (aba Promoções) e Ads nos anúncios do produto." + ads_txt
        else:
            porque = f"Estoque para {B.n(min(r.cobertura, 999))} dias; ML estável."
        if r.inconsistente:
            porque += " Atenção: o ML vende mais que o ERP neste produto; confira o casamento ou o período do ERP."
        if r.estoque_neg:
            porque += " O ERP tem estoque negativo em algum código (cadastro inconsistente)."
        rows.append(dict(i=int(i), chave=r.chave, produto=r.descricao, codigos=r.codigos, marca=r.marca, decisao=dec, porque=porque, acao=acao, valor=valor, vtipo=vtipo,
                         estoque=r.estoque, cobertura=None if not np.isfinite(r.cobertura) else float(r.cobertura), erp_mes=r.erp_mes, ml_agora=r.ml_agora, ml_antes=r.ml_antes,
                         share_ml=None if pd.isna(r.share_ml) else float(r.share_ml), conv_ml=None if pd.isna(r.conv_ml) else float(r.conv_ml), anuncios=int(r.n),
                         atrib=r.atrib, conf=r.conf if r.n else "—", prio=ORDEM.index(dec)))
    rows.sort(key=lambda x: (x["prio"], -(x["valor"] or 0)))
    pend = M[M.conf == "sugestão"].sort_values("rec", ascending=False)
    pend = pend[pend.rec > 0].head(40)
    pendentes = [dict(id=x.id, titulo=x.titulo, rec=float(x.rec), sug=G.codigos[int(x.alt)].split(", ")[0] if pd.notna(x.alt) else None,
                      sug_desc=G.descricao[int(x.alt)] if pd.notna(x.alt) else None, nota=float(x.nota)) for x in pend.itertuples()]
    return dict(rows=rows, D=D, M=M, G=G, info=info, per_erp=per_erp, per_fonte=per_fonte, inclui_ml=inclui_ml, share_ref=share_ref, conv_ref=conv_ref,
                pendentes=pendentes, casados=ok)


def build(ctx: Ctx) -> dict:
    A = analisar(ctx)
    if A is None:
        return dict(sections=[B.section("vazio", "Faltam dados", None, [B.text(
            "Envie o relatório de estoque e vendas por produto do ERP (ex.: “mais vendidos” com Código, Descrição, Estoque, Qtde e Total) e o desempenho das publicações do ML.", "warn")])], extra={})
    rows, D = A["rows"], A["D"]
    cnt = {k: sum(r["decisao"] == k for r in rows) for k in ORDEM}
    S = []
    k = [kpi("Produtos no arquivo do ERP", len(D), "int", f"{int((D.n > 0).sum())} com anúncio no ML" + (" pelo EAN" if A["info"].get("fonte") == "pedidos" else " casado")),
         kpi("Receita mensal desses produtos (todos os canais)", float(D.erp_mes.sum()), "brl", f"período do ERP: {B.n(A['per_erp'])} dias ({A['per_fonte']})"),
         kpi("Parcela do ML nas unidades", div(D[D.n > 0].ml_uni.sum(), D[D.n > 0].qtde.sum()), "pct", "nos produtos casados"),
         kpi("Sem estoque", cnt["Repor estoque"], "int", f"produtos do ERP que venderam em algum canal: {B.brl(sum(r['valor'] or 0 for r in rows if r['decisao'] == 'Repor estoque'))} por mês em risco",
             tone="alto" if cnt["Repor estoque"] else None),
         kpi("Para recuperar ou escalar no ML", cnt["Recuperar no ML"] + cnt["Escalar no ML"], "int",
             f"{B.brl(sum(r['valor'] or 0 for r in rows if r['decisao'] in ('Recuperar no ML', 'Escalar no ML')))} por mês em jogo", tone="ok" if cnt["Recuperar no ML"] + cnt["Escalar no ML"] else None),
         kpi("Estoque em R$ (preço de venda)", float(D.estoque_rs.sum()), "brl")]
    avisos = []
    if A["info"].get("fonte") == "pedidos":
        avisos.append(B.explica("De onde vem o estoque",
                                f"Estoque e vendas saem da base de pedidos do ERP ({A['per_fonte']}). Cada anúncio do ML liga ao produto pelo EAN; "
                                f"{int((D.n > 0).sum())} dos {len(D)} produtos com estoque ou venda têm anúncio no ML.",
                                "É a mesma fonte de Situação do estoque e do Início: as contagens de sem estoque e de cobertura batem entre as telas.",
                                ["Exporte a base de pedidos no dia da análise: o estoque é a posição da hora.",
                                 "Anúncio sem EAN, ou com EAN que o ERP não tem (kit, revenda), fica fora desta conta: informe o EAN no Cadastro de produtos."]))
    else:
        if A["per_fonte"] != "informado":
            avisos.append(B.text(f"O relatório do ERP não traz o período. Usei {B.n(A['per_erp'])} dias (o do relatório longo de publicações). Envie a base de pedidos do ERP: "
                                 "ela traz as datas e o estoque de todos os produtos.", "warn"))
        avisos.append(B.text("Os códigos do ERP não existem no ML (lá o SKU é EAN). O casamento é por título, cor e quantidade, e só entram nas contas casamentos de confiança alta ou média. "
                             "Confirme os pendentes abaixo para fechar os produtos que ficaram de fora.", "warn"))
    S.append(B.section("resumo", "Estoque × Mercado Livre × Ads", "Onde acelerar, recuperar, levar ao ML ou frear", [B.kpis(k)] + avisos))
    S.append(B.section("decisoes", "Decisões por produto", "Ordenado por urgência e valor", [
        B.kpis([kpi(d, cnt[d], "int", tone="alto" if d in ("Repor estoque", "Estoque curto") and cnt[d] else ("ok" if d in ("Recuperar no ML", "Escalar no ML", "Levar ao ML") and cnt[d] else None)) for d in ORDEM if cnt[d]]),
        B.table(None, [col("produto", "Produto"), col("marca", "Marca"), col("decisao", "Decisão", "tag"), col("porque", "Por quê"), col("acao", "O que fazer"), col("valor", "Valor (R$/mês)", "brl"),
                       col("vtipo", "Tipo de valor"), col("estoque", "Estoque", "int"), col("cobertura", "Cobertura (dias)", "int"), col("erp_mes", "Todos os canais R$/mês", "brl"),
                       col("ml_agora", "ML agora R$/mês", "brl"), col("ml_antes", "ML antes R$/mês", "brl"), col("share_ml", "Parcela ML", "pct0"), col("conv_ml", "Conversão ML", "pct2"),
                       col("anuncios", "Anúncios", "int"), col("atrib", "Atribuição", "tag"), col("codigos", "Códigos ERP")], rows, page_size=15,
                note="Cobertura = estoque ÷ vendas diárias de todos os canais. Atribuição boa = 300+ visitas e 15+ vendas no ML e campanha da marca com gasto nas últimas 4 semanas. "
                     "Valores de “teto” são limite superior para priorizar, não previsão.")]))
    ok = A["casados"].copy()
    ok["produto"] = ok.g.map(lambda j: A["G"].descricao[j])
    ok = ok.sort_values(["produto", "rec"], ascending=[True, False])
    S.append(B.section("casamento", "Conferência do casamento ERP × ML", f"{len(ok)} anúncios casados", [
        B.table(None, [col("produto", "Produto no ERP"), col("titulo", "Anúncio no ML"), col("id", "ID"), col("conf", "Confiança", "tag"), col("metodo", "Método"), col("rec", "Receita ML no período", "brl")],
                ok.to_dict("records"), page_size=15, sort="rec", note="Se um anúncio está no produto errado, recuse-o na lista de pendentes ou informe o código certo no arquivo de custos (coluna Código no ERP).")]))
    return dict(sections=S, extra=dict(pendentes=A["pendentes"], produtos=[dict(codigo=c.split(", ")[0], desc=d, codigos=c) for c, d in zip(A["G"].codigos, A["G"].descricao)],
                                       vinculos=getattr(ctx.store, "vinculos").data if getattr(ctx.store, "vinculos", None) else {}))
