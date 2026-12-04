"""Centrais de decisão: cada decisão da operação reúne, numa tela, as quatro etapas do raciocínio.

    1 Situação  o que aconteceu     2 Causa  por que aconteceu     3 Projeção  o que esperar     4 Ação  o que decidir agora

A central não calcula nada que as telas de detalhe já calculam: ela lê o resultado delas (o mesmo cache, com a mesma origem e o mesmo
intervalo em cada número) e acrescenta só o que é de leitura (a manchete de cada etapa e as tabelas-resumo). Quem quer o número por
dentro abre o detalhe pelo link da etapa. Onde o dado não existe, a etapa diz o que falta em vez de mostrar zero.
"""
from __future__ import annotations

import copy
from typing import Any

from . import blocks as B
from . import core, custos, origem
from .blocks import col

ETAPAS = [
    ("situacao", "Situação", "O que aconteceu?"),
    ("causa", "Causa", "Por que aconteceu?"),
    ("projecao", "Projeção", "O que esperar?"),
    ("acao", "Ação", "O que decidir agora?"),
]

# filhos: telas de detalhe que aparecem sob a central no menu; areas: de onde vêm as decisões da fila
CENTRAIS: dict[str, dict] = {
    "c_ads": dict(rotulo="Anúncios pagos", sub="Quanto investir em Ads e em qual campanha", filhos=["investimento", "campanhas", "semanal"], areas=["Ads"]),
    "c_preco": dict(rotulo="Preço e promoção", sub="Que preço e que desconto a margem aguenta", filhos=["precificacao", "custos", "promocoes"], areas=["Promoções", "Preço"], ids=["config:margem", "config:ml"]),
    "c_estoque": dict(rotulo="Estoque e catálogo", sub="Onde repor, recuperar ou levar para o Mercado Livre", filhos=["oportunidades", "produtos"], areas=["Produto"]),
    "c_resultado": dict(rotulo="Resultado e meta", sub="Quanto sobra depois de Ads e se a meta fecha", filhos=["resultado"], areas=["Premissas", "Dados"]),
}

FALTA = "falta informação"


# ------------------------------------------------------------------ leitura das telas de detalhe (cópias: o cache não pode ser alterado)
def _sec(p: dict, sid: str) -> dict | None:
    return next((s for s in p.get("sections", []) if s["id"] == sid), None)


def _kpis(p: dict, sid: str, *rotulos: str) -> list[dict]:
    s = _sec(p, sid)
    itens = [k for b in (s["blocks"] if s else []) if b["type"] == "kpis" for k in b["items"]]
    out = []
    for r in rotulos:
        k = next((x for x in itens if x["label"].startswith(r)), None)
        if k is not None:
            out.append(copy.deepcopy(k))
    return out


def _bloco(p: dict, sid: str, tipo: str, i: int = 0) -> dict | None:
    s = _sec(p, sid)
    bs = [b for b in (s["blocks"] if s else []) if b["type"] == tipo]
    return copy.deepcopy(bs[i]) if len(bs) > i else None


def _v(k: dict | None) -> Any:
    return None if k is None else k.get("value")


def _num(x: Any) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def _acoes(ini: dict, cfg: dict) -> list[dict]:
    areas, ids = set(cfg.get("areas", [])), tuple(cfg.get("ids", []))
    return [a for a in (ini.get("extra") or {}).get("acoes", []) if a["area"] in areas or (ids and a["id"].startswith(ids))]


def _binom_menor(k: int, n: int, p0: float) -> float:
    """P(vendas <= k | n visitas, conversão p0): quão improvável é converter tão pouco se a faixa fosse igual à conta."""
    from scipy.stats import binom
    return float(binom.cdf(k, n, min(max(p0, 1e-9), 1 - 1e-9)))


def _etapa(blocos: list[dict], manchete: str, tom: str, detalhes: list[tuple] | None = None) -> dict:
    """tom: ok (nada a fazer) · atencao (pede decisão) · falta (falta dado ou custo para concluir)"""
    return dict(blocos=blocos, manchete=manchete, tom=tom, detalhes=[dict(rotulo=r, tab=t, ancora=a) for r, t, a in (detalhes or [])])


def _acao_etapa(acoes: list[dict], detalhes: list[tuple], vazio: str = "Nenhuma decisão aberta nesta área.") -> dict:
    abertas = [a for a in acoes if a["status"] == "a fazer"]
    if not abertas:
        return _etapa([], vazio, "ok", detalhes)
    txt = f"{len(abertas)} {'decisão aberta' if len(abertas) == 1 else 'decisões abertas'}"
    maior = max((a for a in abertas if _num(a.get("valor")) and a["valor"] > 0), key=lambda a: a["valor"], default=None)
    if maior is not None:
        txt += f"; maior valor: {B.brl(maior['valor'])}, {maior['vtipo']}"
    else:
        primeira = min(abertas, key=lambda a: a.get("prio", 99))
        txt += f": {primeira['titulo']}"
    return _etapa([], txt, "atencao", detalhes)


# ------------------------------------------------------------------ 1. anúncios pagos
def _ads(api, ctx) -> tuple[dict, list[dict], list[dict]]:
    inv, ini = api.tab("investimento"), api.tab("inicio")
    X = (inv.get("extra") or {}).get("inv_dados")
    acoes = _acoes(ini, CENTRAIS["c_ads"])
    pre: list[dict] = []
    E: dict[str, dict] = {}
    if X is None:
        sem = api.tab("semanal")
        ks = _kpis(sem, "semana", "Investimento", "Receita atribuída", "ROAS", "TACOS")
        E["situacao"] = _etapa([B.kpis(ks)] if ks else [B.text("Envie o relatório de campanhas por espaço de publicidade em Dados.", "warn")],
                               "Só o relatório de campanhas está carregado: a leitura vale para a semana, não por anúncio." if ks else "Falta o relatório de campanhas.", "falta",
                               [("Ajuste semanal", "semanal", None)])
        msg = "Envie o relatório de Ads por anúncio (Mercado Ads › desempenho por anúncio) em Dados: sem ele não há causa por anúncio nem projeção."
        E["causa"] = _etapa([B.text(msg, "warn")], "Falta o relatório de Ads por anúncio.", "falta", [("Dados", "dados", None)])
        E["projecao"] = _etapa([B.text(msg, "warn")], "Falta o relatório de Ads por anúncio.", "falta", [("Dados", "dados", None)])
        E["acao"] = _acao_etapa(acoes, [("Ajuste semanal", "semanal", None)])
        return E, acoes, pre

    resumo = lambda *r: _kpis(inv, "resumo", *r)  # noqa: E731
    mu, org = X["mu_roas"], X["origens"]
    # 1 situação
    ks = resumo("Investimento em Ads", "Receita atribuída", "ROAS medido") + _kpis(ini, "hz_mes", "TACOS")
    seg_ord = ["acima", "ok", "zero_duvida", "zero", "abaixo"]
    seg = sorted([s for s in X["segmentos"] if s["seg"] in seg_ord and s["inv"] > 0], key=lambda s: seg_ord.index(s["seg"]))
    graf = B.com_origem(B.chart("Investimento por situação do anúncio", "hbar", [dict(situacao=s["nome"], inv=s["inv"]) for s in seg], "situacao",
                                [dict(key="inv", label="Investimento", fmt="brl")], height=230), org["segmentos"])
    roas = next((k for k in ks if k["label"].startswith("ROAS")), None)
    tacos = next((k for k in ks if k["label"].startswith("TACOS")), None)
    mt = f"ROAS medido {B.xx(_v(roas))}" + (f" (faixa de 80%: {B.xx(roas['intervalo'][0])} a {B.xx(roas['intervalo'][1])})" if roas and roas.get("intervalo") else "")
    mt += f" com {B.brl(X['conta']['inv'])} investidos" + (f"; TACOS {B.pc(_v(tacos))}" if tacos and _num(_v(tacos)) else "")
    be = (X.get("margem") or {}).get("be")
    lo_roas = X["conta"].get("roas_lo")
    src, falta_msg = "", "; sem margem informada não dá para dizer se esse ROAS dá lucro"
    if not _num(be) and custos.base_equilibrio(ctx):
        # a margem real nunca será conhecida: o equilíbrio da tabela de preço é a base de cálculo, desde que o ticket da conta caia na faixa dela
        rq = custos.roas_equilibrio_ticket(ctx, X["conta"].get("ticket"))
        if rq and rq["dentro"] and _num(rq["roas"]):
            be, src = rq["roas"], " da tabela de preço" + (", provisório" if rq["provisorio"] else "")
        elif rq:
            falta_msg = (f"; o ticket médio da conta ({B.brl(rq['ticket'], 2)}) fica fora da faixa de preços da tabela ({B.brl(rq['fmin'], 2)} a {B.brl(rq['fmax'], 2)}), "
                         "então a tabela não dá o equilíbrio da conta inteira: veja o equilíbrio por anúncio em Custo por código")
    if not _num(be):
        tom_s, mt = "falta", mt + falta_msg
    elif _num(lo_roas) and lo_roas < be:
        tom_s, mt = "atencao", mt + f"; o limite inferior da faixa fica abaixo do ROAS de equilíbrio{src} ({B.xx(be)})"
    else:
        tom_s, mt = "ok", mt + f"; acima do ROAS de equilíbrio{src} ({B.xx(be)})"
    E["situacao"] = _etapa([B.kpis(ks), graf], mt, tom_s, [("Onde está o dinheiro", "investimento", "inv-dinheiro"), ("Resultado das campanhas", "campanhas", None)])
    # 2 causa
    cs = [c for c in X["campanhas"] if c["inv"] > 0]
    cs.sort(key=lambda c: -c["inv"])
    tab = B.com_origem(B.table("Campanhas por investimento", [
        col("camp", "Campanha"), col("inv", "Investimento", "brl"), col("roas", "ROAS medido", "x"), col("roas_fut", "ROAS esperado", "x"),
        col("faixa", "Faixa de 80%"), col("fator", "Fator que mais pesa")],
        [dict(camp=c["camp"], inv=c["inv"], roas=c["roas"], roas_fut=c["roas_fut"], faixa=f"{B.xx(c['fut_lo'])} a {B.xx(c['fut_hi'])}",
              fator=(f"{'pior' if c['alavanca_problema'] else 'melhor'}: {c['alavanca']}" if c.get("alavanca") else None)) for c in cs[:8]],
        page_size=8, sort="inv"), org["campanhas"])
    fracos = [c for c in cs if c["share_inv"] >= 0.05 and _num(c["roas_fut"])]
    fraca = min(fracos, key=lambda c: c["roas_fut"]) if fracos else None
    ks2 = resumo("Gasto sem venda comprovada", "Receita de poucas vendas", "Receita por venda assistida")
    if fraca and _num(mu) and fraca["roas_fut"] < 0.85 * mu:
        mt = f"{fraca['camp']}: ROAS esperado {B.xx(fraca['roas_fut'])} contra {B.xx(mu)} da conta" + (f"; fator mais fraco: {fraca['alavanca']}" if fraca.get("alavanca_problema") and fraca.get("alavanca") else "")
        tom = "atencao"
    else:
        mt, tom = "Nenhuma campanha relevante está bem abaixo da média da conta", "ok"
    poucas = next((k for k in ks2 if k["label"].startswith("Receita de poucas")), None)
    if poucas and poucas.get("note"):
        mt += f". {poucas['note'][0].upper() + poucas['note'][1:]}"
    bl_c: list[dict] = [B.kpis(ks2), tab]
    det_c = [("Campanhas: o que separa cada uma da conta", "investimento", "inv-campanhas"), ("Retorno esperado por anúncio", "investimento", "inv-anuncios"),
             ("Por que o ROAS está onde está", "diagnostica", "sec-camp")]
    cus = api.tab("custos")
    if (cus.get("extra") or {}).get("custos", {}).get("tem_tabela") and _sec(cus, "controle"):
        kc = _kpis(cus, "controle", "Com veredito", "Acima do equilíbrio", "Sem venda e cliques suficientes")
        acima = next((k for k in kc if k["label"].startswith("Acima")), None)
        corte = next((k for k in kc if k["label"].startswith("Sem venda")), None)
        if kc:
            bl_c.append(B.kpis(kc))
            det_c.append(("Custo e equilíbrio por código", "custos", "sec-controle"))
            extra_t = [f"{B.brl(_v(k))} {txt}" for k, txt in ((acima, "em anúncios acima do equilíbrio da tabela"), (corte, "em anúncios sem venda com cliques suficientes")) if k and _num(_v(k)) and _v(k) > 0]
            if extra_t:
                mt += ". " + "; ".join(extra_t)[0].upper() + "; ".join(extra_t)[1:]
                tom = "atencao"
    E["causa"] = _etapa(bl_c, mt, tom, det_c)
    # 3 projeção
    ks3 = resumo("ROAS esperado", "Realocação possível")
    sug = X.get("sugestao")
    bl3: list[dict] = [B.kpis(ks3)] if ks3 else []
    if sug and sug.get("moves") and sug.get("efeito"):
        e, ep = sug["efeito"]["d_rec"], (sug.get("efeito_pess") or {}).get("d_rec") or {}
        mv = "; ".join(f"{'tirar' if m['tipo'] == 'tirar' else 'pôr'} {B.brl(abs(m['valor']))} {'de' if m['tipo'] == 'tirar' else 'em'} {m['camp']}" for m in sug["moves"])
        bl3.append(B.com_origem(B.text(f"Sugestão sem gastar mais: {mv}. Receita extra esperada {B.brl(e['p50'])} (faixa de 80%: {B.brl(e['p10'])} a {B.brl(e['p90'])})"
                                       + (f"; se o dinheiro novo render só metade, {B.brl(ep['p50'])}." if ep.get("p50") is not None else ".") + " Teste o cenário no simulador antes de mexer.", "info"), org["simulacao"]))
        mt, tom = f"Mover {B.brl(sug['valor'])} entre campanhas, sem gastar mais, rende cerca de {B.brl(e['p50'])} (faixa de 80%: {B.brl(e['p10'])} a {B.brl(e['p90'])})", "atencao"
    else:
        mt, tom = "Nenhuma realocação passou no teste: o ROAS esperado das campanhas não difere o bastante para justificar mover verba", "ok"
    el = X.get("elasticidade")
    if el and _num(el.get("b")):
        bl3.append(B.com_origem(B.text(f"Elasticidade do gasto: {B.n(el['b'], 2)} (intervalo de 90%: {B.n(el['b_lo'], 2)} a {B.n(el['b_hi'], 2)}): {'o intervalo inclui 1, então o histórico não prova retorno crescente nem decrescente.' if el['b_lo'] <= 1 <= el['b_hi'] else 'o intervalo exclui 1.'}", "info"), org["simulacao"]))
    E["projecao"] = _etapa(bl3, mt, tom, [("Simulador de verba", "investimento", "inv-simulador"), ("Publicidade nas próximas semanas", "preditiva", "sec-prev_ads")])
    E["acao"] = _acao_etapa(acoes, [("Ajuste semanal", "semanal", None), ("Plano de ação", "prescritiva", "sec-plano")])
    return E, acoes, pre


# ------------------------------------------------------------------ 2. preço e promoção
def _preco(api, ctx) -> tuple[dict, list[dict], list[dict]]:
    ini, prom, prod = api.tab("inicio"), api.tab("promocoes"), api.tab("produtos")
    acoes = _acoes(ini, CENTRAIS["c_preco"])
    margem = ctx.P.margem
    pre = [] if margem else [dict(txt="Sem margem informada, o app não calcula desconto suportado nem lucro por preço.", tab="resultado", rotulo="Informar custos")]
    P = (prod.get("extra") or {}).get("prod_dados")
    E: dict[str, dict] = {}
    # 1 situação: com margem desconhecida, “0 anúncios com espaço” enganaria: o número não foi calculado
    base = _kpis(prom, "resumo", "Anúncios no modelo", "Com preço conhecido")
    if margem:
        ks = base + _kpis(prom, "resumo", "Com espaço para desconto", "Sem espaço", "Desconto máximo médio")
        com = _v(next((k for k in ks if k["label"].startswith("Com espaço")), None))
        mt = f"{B.n(com)} anúncios têm espaço para desconto" if _num(com) else "Desconto por anúncio calculado na planilha de Promoções"
        bl = [B.kpis(ks)]
        tom = "atencao" if _num(com) and com > 0 else "ok"
    else:
        known = _v(next((k for k in base if k["label"].startswith("Com preço")), None))
        total = _v(next((k for k in base if k["label"].startswith("Anúncios no")), None))
        mt = "Sem margem não há desconto a calcular" + (f": {B.n(known)} de {B.n(total)} anúncios têm preço conhecido" if _num(known) and _num(total) else "")
        bl = [B.kpis(base), B.text("Desconto máximo, anúncios com espaço e receita com espaço não foram calculados porque falta a margem. Zero aqui não significa que nenhum anúncio aguente desconto.", "warn")]
        tom = "falta"
    E["situacao"] = _etapa(bl, mt, tom, [("Desconto por anúncio", "promocoes", "sec-tabela")])
    # 2 causa: conversão por faixa de preço
    if P and P.get("faixas"):
        fx = [f for f in P["faixas"] if f.get("n", 0) > 0]
        org_p = origem.ref(ctx, ["publicacoes"], "calculado", "vendas ÷ visitas dos anúncios de cada faixa de preço, no período do relatório de desempenho das publicações")
        graf = B.com_origem(B.chart("Conversão por faixa de preço", "bar", [dict(faixa=f["nome"], conv=f["conv"]) for f in fx], "faixa", [dict(key="conv", label="Conversão", fmt="pct")],
                                    refs=[dict(y=P["ref"], label="referência")] if _num(P.get("ref")) else [], height=240), org_p)
        tabf = B.com_origem(B.table(None, [col("faixa", "Faixa de preço"), col("n", "Anúncios", "int"), col("vis", "Visitas", "int"), col("vendas", "Vendas", "int"), col("conv", "Conversão", "pct")],
                                    [dict(faixa=f["nome"], n=f["n"], vis=f["vis"], vendas=f["vendas"], conv=f["conv"]) for f in fx], page_size=10), org_p)
        firmes = [f for f in fx if f["vis"] >= max(500, 0.02 * sum(x["vis"] for x in fx))]
        if len(firmes) >= 2:
            lo, hi = min(firmes, key=lambda f: f["conv"]), max(firmes, key=lambda f: f["conv"])
            mt = f"A conversão vai de {B.pc(lo['conv'], 2)} ({lo['nome']}) a {B.pc(hi['conv'], 2)} ({hi['nome']}); referência da conta {B.pc(P['ref'], 2)}"
        else:
            mt = "Poucas visitas por faixa de preço para comparar"
        # Selo da etapa: só "em ordem" se nenhuma faixa com visitas suficientes converte muito abaixo da conta.
        # Exige tamanho (< 70% da referência) E que a diferença não seja acaso (binomial unilateral, p < 1%).
        fracas = []
        if _num(P.get("ref")) and P["ref"] > 0:
            for f in firmes:
                n_v, k_v = int(round(f["vis"])), int(round(f["vendas"]))
                if n_v > 0 and 0 <= k_v <= n_v and f["conv"] < 0.7 * P["ref"]:
                    if _binom_menor(k_v, n_v, P["ref"]) < 0.01:
                        fracas.append(f)
        nota = None
        if fracas:
            pior = min(fracas, key=lambda f: f["conv"] / P["ref"])
            queda = 1 - pior["conv"] / P["ref"]
            mt = (f"{pior['nome']}: {B.pc(pior['conv'], 2)} de conversão, {B.pc(queda, 0)} abaixo da referência da conta ({B.pc(P['ref'], 2)}), "
                  f"com {B.n(pior['vis'])} visitas; diferença grande demais para ser acaso")
            nota = B.text("Faixa de preço não é causa isolada: anúncios caros costumam ser outro tipo de produto. Use a faixa para decidir onde investigar "
                          "preço contra concorrentes, foto e título primeiro; ela não prova que baixar o preço resolve.", "info")
        E["causa"] = _etapa([graf, tabf] + ([nota] if nota else []), mt, "atencao" if fracas else "ok", [("Funil e faixas de preço", "produtos", None)])
    else:
        E["causa"] = _etapa([B.text("Envie o relatório de desempenho das publicações em Dados para ver a conversão por faixa de preço.", "warn")], "Falta o relatório de desempenho das publicações.", "falta", [("Dados", "dados", None)])
    # 3 projeção
    if margem:
        ks = _kpis(prom, "resumo", "Receita histórica com espaço")
        txt = "O desconto só vale se o aumento de vendas cobrir a margem que ele tira: a planilha de Promoções traz o aumento necessário por anúncio."
        E["projecao"] = _etapa(([B.kpis(ks)] if ks else []) + [B.text(txt, "info")], "Aumento de vendas necessário para empatar, por anúncio, na planilha de Promoções", "ok",
                               [("Aumento de vendas para empatar", "promocoes", "sec-tabela"), ("Calculadora de preço", "precificacao", None)])
    else:
        E["projecao"] = _etapa([B.text("Sem margem informada não há projeção de desconto nem de lucro por preço. Informe custos em Resultado.", "warn")], "Sem margem não há projeção de preço", "falta",
                               [("Calculadora de preço", "precificacao", None)])
    cus = api.tab("custos")
    eqb = _bloco(cus, "equilibrio", "table")
    if eqb and eqb.get("rows"):
        eqs = [r["eq"] for r in eqb["rows"] if _num(r.get("eq"))]
        if eqs:
            E["projecao"]["blocos"].append(eqb)
            E["projecao"]["manchete"] += f"; equilíbrio de Ads por venda: {B.brl(min(eqs), 2)} a {B.brl(max(eqs), 2)} conforme a faixa de preço da tabela" + (" (provisório: usa valores padrão do ML)" if (cus.get("extra") or {}).get("custos", {}).get("modelo", {}).get("provisorio") else "")
            E["projecao"]["detalhes"].append(dict(rotulo="Custo e equilíbrio por código", tab="custos", ancora="sec-equilibrio"))
    E["acao"] = _acao_etapa(acoes, [("Calculadora de preço", "precificacao", None), ("Custo por código", "custos", None), ("Planilha para a Central de Promoções", "promocoes", "sec-como")],
                            "Nenhuma decisão de preço aberta." if margem else "Nenhuma decisão de preço aberta: ela depende de informar a margem.")
    return E, acoes, pre


# ------------------------------------------------------------------ 3. estoque e catálogo
def _estoque(api, ctx) -> tuple[dict, list[dict], list[dict]]:
    ini, opp, prod = api.tab("inicio"), api.tab("oportunidades"), api.tab("produtos")
    acoes = _acoes(ini, CENTRAIS["c_estoque"])
    E: dict[str, dict] = {}
    ks = _kpis(opp, "resumo", "Produtos no arquivo do ERP", "Sem estoque", "Para recuperar ou escalar", "Estoque em R$")
    if ks:
        sem = next((k for k in ks if k["label"].startswith("Sem estoque")), None)
        rec = next((k for k in ks if k["label"].startswith("Para recuperar")), None)
        partes = [f"{B.n(_v(k))} {txt} ({k['note']})" for k, txt in ((sem, "produtos sem estoque"), (rec, "para recuperar ou escalar no ML")) if k and _num(_v(k)) and k.get("note")]
        E["situacao"] = _etapa([B.kpis(ks)], "; ".join(partes) or "Estoque e vendas do ERP carregados", "atencao" if sem and (_v(sem) or 0) > 0 else "ok",
                               [("Estoque × Mercado Livre × Ads", "oportunidades", "sec-resumo")])
    else:
        E["situacao"] = _etapa([B.text("Envie o relatório de estoque e vendas por produto do ERP em Dados.", "warn")], "Falta o relatório de estoque e vendas do ERP.", "falta", [("Dados", "dados", None)])
    P = (prod.get("extra") or {}).get("prod_dados")
    if P and P.get("segmentos"):
        sg = [s for s in P["segmentos"] if s["n"] > 0]
        org_p = origem.ref(ctx, ["publicacoes"], "calculado", "classificação do funil de cada anúncio (visitas × conversão relativa) no período do relatório de publicações", nota="O potencial em R$ é por mês e conservador: usa o limite mais desfavorável do intervalo.")
        tabs_ = B.com_origem(B.table(None, [col("nome", "Situação do anúncio"), col("n", "Anúncios", "int"), col("vis", "Visitas", "int"), col("rec", "Receita", "brl"), col("potencial", "Potencial por mês", "brl"), col("acao", "O que fazer")],
                                     [dict(nome=s["nome"], n=s["n"], vis=s["vis"], rec=s["rec"], potencial=s["potencial"] or None, acao=s["acao"]) for s in sorted(sg, key=lambda s: -s["potencial"])], page_size=8), org_p)
        top = [s for s in sorted(sg, key=lambda s: -s["potencial"]) if s["potencial"] > 0][:2]
        mt = "; ".join(f"{s['nome']}: {B.n(s['n'])} anúncios, potencial de {B.brl(s['potencial'])} por mês" for s in top) or "Nenhum anúncio com potencial calculado"
        E["causa"] = _etapa([tabs_], mt, "atencao" if top else "ok", [("Funil dos anúncios", "produtos", None)])
    else:
        E["causa"] = _etapa([B.text("Envie o relatório de desempenho das publicações em Dados.", "warn")], "Falta o relatório de desempenho das publicações.", "falta", [("Dados", "dados", None)])
    tb = _bloco(opp, "decisoes", "table")
    if tb and tb.get("rows"):
        g: dict[str, dict] = {}
        for r in tb["rows"]:
            d = g.setdefault(r["decisao"], dict(decisao=r["decisao"], n=0, valor=0.0, mede=set()))
            d["n"] += 1
            d["valor"] += r.get("valor") or 0.0
            if r.get("vtipo"):
                d["mede"].add(r["vtipo"])
        linhas = sorted(g.values(), key=lambda d: -d["valor"])
        org_o = origem.ref(ctx, ["canais", "publicacoes_hist"], "estimado", "valor mensal de cada decisão por produto, somado por tipo de decisão; cada tipo mede uma coisa diferente (veja a última coluna), por isso não se soma entre linhas")
        t3 = B.com_origem(B.table(None, [col("decisao", "Decisão"), col("n", "Produtos", "int"), col("valor", "Valor", "brl"), col("mede", "O que o valor mede")],
                                  [dict(decisao=d["decisao"], n=d["n"], valor=d["valor"] or None, mede="; ".join(sorted(d["mede"])) or None) for d in linhas], page_size=8), org_o)
        topo = [d for d in linhas if d["valor"] > 0][:2]
        mt = "; ".join(f"{d['decisao']}: {B.brl(d['valor'])} ({'; '.join(sorted(d['mede'])) or 'valor'})" for d in topo) or "Nenhuma decisão com valor calculado"
        E["projecao"] = _etapa([t3], mt, "atencao" if topo else "ok", [("Decisões por produto", "oportunidades", "sec-decisoes")])
    else:
        E["projecao"] = _etapa([B.text("Sem o relatório de estoque e vendas do ERP não há decisões por produto.", "warn")], "Falta o relatório do ERP.", "falta", [("Dados", "dados", None)])
    E["acao"] = _acao_etapa(acoes, [("Decisões por produto", "oportunidades", "sec-decisoes"), ("Conferência do casamento ERP × ML", "oportunidades", "sec-casamento")])
    return E, acoes, []


# ------------------------------------------------------------------ 4. resultado e meta
def _resultado(api, ctx) -> tuple[dict, list[dict], list[dict]]:
    ini, diag = api.tab("inicio"), api.tab("diagnostica")
    acoes = _acoes(ini, CENTRAIS["c_resultado"])
    pre = [] if ctx.P.margem else [dict(txt="Sem custos informados, o resultado depois de Ads e o equilíbrio não são calculados.", tab="resultado", rotulo="Informar custos")]
    E: dict[str, dict] = {}
    ks = _kpis(ini, "hz_mes", "Vendas brutas", "Conversão", "Resultado após Ads", "TACOS", "Investimento em Ads")
    vendas = next((k for k in ks if k["label"].startswith("Vendas")), None)
    res = next((k for k in ks if k["label"].startswith("Resultado")), None)
    falta = res is not None and not _num(_v(res))
    mt = (f"{vendas['label']}: {B.brl(_v(vendas))}" + (f" ({B.pc(vendas['delta'], 1, True)} contra o mês anterior)" if vendas and _num(vendas.get("delta")) else "")) if vendas else "Falta o relatório de desempenho por mês"
    mt += "; resultado depois de Ads: " + ("falta informar custos" if falta else B.brl(_v(res))) if res else ""
    neg = res is not None and _num(_v(res)) and _v(res) < 0
    E["situacao"] = _etapa([B.kpis(ks)] if ks else [B.text("Envie o relatório de desempenho dos produtos mês a mês em Dados.", "warn")], mt, "falta" if (falta or not ks) else ("atencao" if neg else "ok"),
                           [("Resultado mês a mês", "resultado", None)])
    graf, tb = _bloco(diag, "decomp", "chart"), _bloco(diag, "decomp", "table")
    if graf and tb and tb.get("rows") and ctx.mes is not None and len(ctx.mes):
        o = origem.ref(ctx, ["conta_mes"], "calculado", "variação de vendas brutas repartida entre visitas, conversão e ticket sem resíduo (decomposição LMDI)")
        B.com_origem(graf, o)
        B.com_origem(tb, o)
        ult = core.mes_label(ctx.mes.k.iloc[-1])
        r = next((x for x in tb["rows"] if x["mes"] == ult), None)
        if r:
            fat = {"visitas": "visitas", "conversao": "conversão", "ticket": "ticket"}
            f = max(fat, key=lambda k: abs(r[k]))
            mt = (f"{ult}: as vendas {'subiram' if r['total'] >= 0 else 'caíram'} {B.brl(abs(r['total']))} contra o mês anterior; "
                  f"o fator de maior efeito foi {fat[f]} ({'+' if r[f] >= 0 else '−'}{B.brl(abs(r[f]))})")
        else:
            mt = "Variação da receita decomposta em visitas, conversão e ticket"
        E["causa"] = _etapa([graf, tb], mt, "atencao" if r and r["total"] < 0 else "ok", [("Diagnóstica: de onde veio a variação", "diagnostica", "sec-decomp")])
    else:
        E["causa"] = _etapa([B.text("São precisos pelo menos 3 meses no relatório de desempenho dos produtos para decompor a variação.", "warn")], "Histórico curto demais para decompor a variação.", "falta", [("Dados", "dados", None)])
    pm = (ini.get("extra") or {}).get("prev_mes")
    prev = [copy.deepcopy(b) for b in (_sec(ini, "hz_mes_prev") or {}).get("blocks", [])]
    bl3: list[dict] = []
    if pm:
        from .blocks import kpi
        bl3.append(B.kpis([kpi(f"Previsão para {pm['rotulo']}", pm["ponto"], "brl", f"faixa de 80%: {B.brl(pm['lo'])} a {B.brl(pm['hi'])}", intervalo=(pm["lo"], pm["hi"]),
                               origem=origem.ref(ctx, ["conta_mes"], "estimado", "modelo de série temporal escolhido por backtest; a faixa de 80% é a que vale"))]))
        mt = f"Previsão {pm['rotulo']}: {B.brl(pm['ponto'])}, faixa de 80% de {B.brl(pm['lo'])} a {B.brl(pm['hi'])}" + ("" if pm["supera"] else "; o teste com meses passados não achou modelo melhor que repetir o último mês")
        tom = "ok" if pm["supera"] else "atencao"   # modelo que não supera “repetir o último mês” = incerteza alta, não “em ordem”
    else:
        mt, tom = "Sem histórico suficiente para prever o próximo mês", "falta"
    E["projecao"] = _etapa(bl3 + prev, mt, tom, [("Previsão detalhada", "preditiva", "sec-prev_conta"), ("Meta e simulador de cenários", "prescritiva", None)])
    E["acao"] = _acao_etapa(acoes, [("Premissas", "premissas", None), ("Dados", "dados", None)])
    return E, acoes, pre


def resumo(acoes: list[dict]) -> list[dict]:
    """Decisões abertas por central, para a Início: o ponto de entrada de cada decisão."""
    out = []
    for cid, cfg in CENTRAIS.items():
        ab = [a for a in acoes if a["status"] == "a fazer" and (a["area"] in cfg["areas"] or (cfg.get("ids") and a["id"].startswith(tuple(cfg["ids"]))))]
        vals = [a["valor"] for a in ab if _num(a.get("valor")) and a["valor"] > 0]
        out.append(dict(id=cid, rotulo=cfg["rotulo"], sub=cfg["sub"], abertas=len(ab), maior_valor=max(vals) if vals else None,
                        vtipo=next((a["vtipo"] for a in ab if vals and a.get("valor") == max(vals)), None), urgentes=sum(1 for a in ab if a.get("prio", 9) <= 1)))
    return out


_BUILD = {"c_ads": _ads, "c_preco": _preco, "c_estoque": _estoque, "c_resultado": _resultado}


def build(api, cid: str) -> dict:
    cfg = CENTRAIS[cid]
    ctx = api.ctx()
    E, acoes, pre = _BUILD[cid](api, ctx)
    secoes, etapas = [], []
    for i, (eid, rotulo, pergunta) in enumerate(ETAPAS, 1):
        e = E[eid]
        secoes.append(B.section(f"etapa_{eid}", f"{i} · {rotulo}", pergunta, e["blocos"]))
        etapas.append(dict(id=eid, n=i, rotulo=rotulo, pergunta=pergunta, manchete=e["manchete"], tom=e["tom"], detalhes=e["detalhes"]))
    return dict(sections=secoes, extra=dict(central=dict(id=cid, rotulo=cfg["rotulo"], decisao=cfg["sub"], etapas=etapas, acoes=acoes, pre=pre, filhos=cfg["filhos"])))
