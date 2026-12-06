"""Controle do período: a tela para o dia a dia. Você escolhe o período no topo e ela mostra:

1. quais bases cobrem o período (e se cobrem todos os dias);
2. o resultado do período, com os lançamentos que você informou (tarifas, fretes, Full, Ads, impostos, custo);
3. o ritmo do mês: gasto de Ads e vendas até a data, pró-rata, projeção de fechamento e meta;
4. alertas com a regra que disparou;
5. campanhas do período com ROAS contra o equilíbrio e a ação sugerida;
6. uma conferência entre o lançamento e o relatório de campanhas.

Todo número traz a origem. Campo que falta aparece como “—” e o cálculo que depende dele não chuta valor."""
from __future__ import annotations

from datetime import date

import pandas as pd

from . import blocks as B
from . import controle_calc as CC
from . import core
from . import lancamentos as LC
from . import origem as O
from .blocks import col, kpi
from .ctx import Ctx

BASES = [("conta_dia", "Produtos por dia"), ("conta_mes", "Produtos por mês"), ("campanhas", "Campanhas por semana"),
         ("publicacoes", "Publicações, 30 dias"), ("publicacoes_hist", "Publicações, ano")]
MESES = ["", "janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]
ORIG_LANC = {"informado": "você informou", "premissa": "premissa (Premissas)", "falta": "falta informar"}


def _periodo(ctx: Ctx) -> tuple[str | None, str | None]:
    de, ate = ctx.de, ctx.ate
    if not (de and ate):
        m = ctx.lst_meta or {}
        de = de or m.get("de")
        ate = ate or m.get("ate")
    if not (de and ate):
        return None, None
    return str(de)[:10], str(ate)[:10]


def _nome_mes(d: date) -> str:
    return f"{MESES[d.month]} de {d.year}"


def _bases(ctx: Ctx, de: str, ate: str) -> list[dict]:
    P0, P1 = pd.Timestamp(de), pd.Timestamp(ate)
    total = (P1 - P0).days + 1
    rows = []
    for t, rotulo in BASES:
        d = ctx.ds(t)
        if d is None:
            rows.append(dict(base=rotulo, periodo="—", cobre="—", situacao="não enviado"))
            continue
        b0, b1 = d.meta.get("de"), d.meta.get("ate")
        if not b0 or not b1:
            rows.append(dict(base=rotulo, periodo="sem data no arquivo", cobre="—", situacao="verificar o arquivo"))
            continue
        s0, s1 = str(b0)[:10], str(b1)[:10]
        B0, B1 = pd.Timestamp(s0), pd.Timestamp(s1)
        cob = max(0, (min(P1, B1) - max(P0, B0)).days + 1)
        if cob == 0:
            sit = "fora do período"
        elif cob < total:
            sit = "parcial"
        else:
            sit = "completo"
        if d.meta.get("parcial") and cob:
            sit += " (dados cortados no fim do arquivo)"
        rows.append(dict(base=rotulo, periodo=f"{core.fmt_date(s0)} a {core.fmt_date(s1)}", cobre=f"{cob} de {total} dias", situacao=sit))
    return rows


def _janela(df: pd.DataFrame | None, de: str, ate: str):
    """Semanas do relatório de campanhas: as inteiras dentro do recorte e as que cruzam a borda (ficam de fora, e são contadas)."""
    if df is None or not len(df):
        return None, None
    d = df.assign(inv=pd.to_numeric(df.inv, errors="coerce").fillna(0.0), rec=pd.to_numeric(df.rec, errors="coerce").fillna(0.0),
                  cli=pd.to_numeric(df.cli, errors="coerce").fillna(0.0))
    d0, d1 = d["de"].astype(str).str[:10], d["ate"].astype(str).str[:10]
    cruza = (d1 >= de) & (d0 <= ate)
    dentro = cruza & (d0 >= de) & (d1 <= ate)
    return d[dentro], d[cruza & ~dentro]


def _total_dias(de: str, ate: str) -> int:
    return (pd.Timestamp(ate) - pd.Timestamp(de)).days + 1


def _dias_conta(ctx: Ctx, de: str, ate: str) -> tuple[float | None, int, int]:
    """Receita da conta diária no recorte: (soma, dias com dado, dias do recorte). O último dia parcial já fica de fora."""
    total = _total_dias(de, ate)
    dia = ctx.dia
    if not dia:
        return None, 0, total
    full = dia["full"]
    k = full.k.astype(str).str[:10]
    m = full[(k >= de) & (k <= ate)]
    if not len(m):
        return None, 0, total
    return float(m.rec.sum()), int(m.k.astype(str).str[:10].nunique()), total


def _dias_ads(inteiras: pd.DataFrame | None, de: str, ate: str) -> tuple[float | None, int, int]:
    """Gasto de Ads das semanas inteiras no recorte: (soma, dias cobertos pelas semanas, dias do recorte)."""
    total = _total_dias(de, ate)
    if inteiras is None or not len(inteiras):
        return None, 0, total
    cobertos: set[str] = set()
    for r in inteiras[["de", "ate"]].itertuples(index=False):
        for d in pd.date_range(str(r.de)[:10], str(r.ate)[:10]):
            s = d.strftime("%Y-%m-%d")
            if de <= s <= ate:
                cobertos.add(s)
    return float(inteiras.inv.sum()), len(cobertos), total


def _fmt(v: float | None) -> str:
    return "—" if v is None else B.brl(v)


def _x(v: float) -> str:
    return f"{v:.2f}".replace(".", ",") + "x"


def build(ctx: Ctx) -> dict:
    de, ate = _periodo(ctx)
    if not de:
        return dict(sections=[B.section("sem", "Sem período", None, [B.text("Envie um relatório com datas para escolher o período.", "warn")])], extra={})

    V = ctx.P.values
    pm_imp, pm_custo = V.get("imposto_pct"), V.get("custo_produto_pct")
    pm_min, pm_tacos = V.get("margem_minima_pct"), V.get("tacos_max_pct")
    folga = V.get("controle_folga_pct") if V.get("controle_folga_pct") is not None else 10.0
    gasto_min = V.get("semanal_gasto_min") or 50.0
    orc, meta = V.get("orcamento_ads_mes"), V.get("meta_receita_mes")

    periodo_txt = f"{core.fmt_date(de)} a {core.fmt_date(ate)}"
    lanc = LC.achar(ctx.store.lancamentos.data, de, ate)
    res = CC.resultado(lanc, pm_imp, pm_custo, pm_min) if lanc else None
    teto = CC.teto_tacos(res["margem_pre_ads"], pm_min) if res else None
    eq = None
    if res:
        eq = res["roas_eq_produto"] if res["roas_eq_produto"] is not None else res["roas_eq"]

    camp_df = ctx.ds("campanhas").df if ctx.ds("campanhas") is not None else None
    inteiras, de_fora = _janela(camp_df, de, ate)
    origem_lanc = O.ref(ctx, ["lancamentos"], "premissa", "lucro = vendas − tarifas − fretes − Full − devoluções − outras − impostos − Ads − custo dos produtos", periodo=(de, ate))
    origem_conta = O.ref(ctx, ["conta_dia"], "medido", "soma da receita dos dias do período, sem o último dia se estiver parcial", periodo=(de, ate))
    origem_ads = O.ref(ctx, ["campanhas"], "medido", "soma do investimento das semanas inteiras dentro do período", periodo=(de, ate))

    sections = []

    # 1. bases
    sections.append(B.section("bases", "Bases do período", f"Período escolhido: {periodo_txt}", [
        B.table("Cobertura por base", [col("base", "Base"), col("periodo", "Período da base"), col("cobre", "Dias cobertos"), col("situacao", "Situação")],
                _bases(ctx, de, ate), page_size=10),
    ]))

    # 2. resultado
    if res:
        tacos = res["tacos"]
        acima_teto = tacos is not None and teto is not None and tacos > teto
        kp = [
            kpi("Lucro após Ads", res["lucro"], "brl", note="depois do custo dos produtos" if res["custo_src"] != "falta" else "falta o custo dos produtos",
                tone="alto" if res["lucro"] is not None and res["lucro"] < 0 else None, origem=origem_lanc),
            kpi("Margem após Ads", res["pct_lucro"], "pct", note="lucro ÷ vendas", origem=origem_lanc),
            kpi("TACOS do período", tacos, "pct", note=f"teto pela margem: {teto * 100:.1f}%".replace(".", ",") if teto is not None else "defina a margem mínima em Premissas",
                tone="alto" if acima_teto else None, origem=origem_lanc),
            kpi("ROAS de equilíbrio", eq, "x", note="com custo dos produtos" if res["roas_eq_produto"] is not None else "sem custo dos produtos: é o piso, não a meta", origem=origem_lanc),
            kpi("ROAS alvo (com margem mínima)", res["roas_alvo"], "x",
                note=f"deixa {str(pm_min).replace('.', ',')}% de margem depois do Ads" if res["roas_alvo"] is not None else
                ("defina a margem mínima em Premissas" if pm_min is None else
                 "falta o custo dos produtos" if res["custo_src"] == "falta" else "a margem mínima não cabe com este custo: não anunciar"),
                origem=origem_lanc),
            kpi("ROAS atribuído a Ads", res["roas_atribuido"], "x", note="pelo painel do Mercado Ads", origem=origem_lanc),
        ]
        linhas = [
            dict(item="Vendas concluídas", valor=res["vendas"], pct=1.0 if res["vendas"] else None, origem=ORIG_LANC["informado"]),
            dict(item="(−) Tarifas do Mercado Livre", valor=lanc["tarifas"], pct=CC._div(lanc["tarifas"], res["vendas"]), origem=ORIG_LANC["informado"]),
            dict(item="(−) Fretes pagos por você", valor=lanc["fretes"], pct=CC._div(lanc["fretes"], res["vendas"]), origem=ORIG_LANC["informado"]),
            dict(item="(−) Full, devoluções e outras", valor=res["taxas"] - lanc["tarifas"] - lanc["fretes"],
                 pct=CC._div(res["taxas"] - lanc["tarifas"] - lanc["fretes"], res["vendas"]), origem=ORIG_LANC["informado"]),
            dict(item="(−) Impostos", valor=res["imposto"], pct=res["pct_imposto"], origem=ORIG_LANC[res["imposto_src"]] if res["imposto_src"] != "falta" else ORIG_LANC["falta"]),
            dict(item="= Contribuição antes do Ads e do produto", valor=res["contribuicao"], pct=res["pct_contribuicao"], origem="calculado"),
            dict(item="(−) Investimento em Ads", valor=res["ads"], pct=CC._div(res["ads"], res["vendas"]), origem=ORIG_LANC["informado"]),
            dict(item="= Resultado antes do custo dos produtos", valor=res["apos_ads"], pct=res["pct_apos_ads"], origem="calculado"),
            dict(item="(−) Custo dos produtos vendidos", valor=res["custo"], pct=res["pct_custo"],
                 origem=ORIG_LANC[res["custo_src"]] if res["custo_src"] != "falta" else ORIG_LANC["falta"]),
            dict(item="= Lucro após Ads", valor=res["lucro"], pct=res["pct_lucro"], origem="calculado"),
        ]
        sec_res = [
            B.kpis(kp),
            B.table("Como o lucro se forma", [col("item", "Item"), col("valor", "Valor", "brl"), col("pct", "% da venda", "pct"), col("origem", "Origem")],
                    linhas, page_size=12),
        ]
        if res["imposto_src"] == "premissa":
            sec_res.append(B.text(f"Impostos calculados pela alíquota de {str(pm_imp).replace('.', ',')}% das Premissas sobre as vendas. Se o valor real for outro, informe-o no lançamento.", "info"))
    else:
        from . import ads_base as AB  # regra única: gasto e vendas nos mesmos dias, mesma fonte das outras telas

        r = AB.ml_periodo(ctx, de, ate)
        completo = r["status"] == "ok"
        # base que não cobre o período inteiro não vira número: mostrar a soma parcial faria o TACOS parecer certo
        sec_res = [
            B.text(f"Ainda não há lançamento para {periodo_txt}. Sem tarifas, fretes e impostos informados, o lucro do período não é calculado. "
                   "Cadastre o período em “Lançamentos do período” logo abaixo.", "warn"),
            B.kpis([
                kpi("Vendas do período (medido)", r["fat"] if completo else None, "brl",
                    note=f"{(r['fonte_fat'] or '').lower()} · {r['de']:%d/%m} a {r['ate']:%d/%m}" if completo else (r["nota"] or "falta base de vendas do período"),
                    tone=None if completo else "warn", origem=origem_conta),
                kpi("Ads do período (medido)", r["gasto"] if completo else None, "brl",
                    note=(r["fonte_gasto"] or "").lower() if completo else (r["nota"] or "falta relatório de Ads do período"), tone=None if completo else "warn", origem=origem_ads),
                kpi("TACOS do período", r["tacos"] if completo else None, "pct",
                    note="Ads ÷ vendas brutas, mesmos dias" if completo else "precisa das duas bases completas", origem=origem_ads),
            ]),
        ]
    sections.append(B.section("resultado", "Resultado do período", periodo_txt, sec_res))

    # 3. ritmo do mês
    fim = date.fromisoformat(ate)
    mes_ini = fim.replace(day=1).isoformat()
    m_ads, _ = _janela(camp_df, mes_ini, ate)
    g_mes, dg, tg = _dias_ads(m_ads, mes_ini, ate)
    v_mes, dvm, tvm = _dias_conta(ctx, mes_ini, ate)
    # projeção só com o mês inteiro até a data coberto pelas duas bases; senão, o número some em vez de ser chutado
    gasto_mes = g_mes if dg == tg else None
    acum_mes = v_mes if dvm == tvm else None
    rm = CC.ritmo_mes(fim, orc, gasto_mes, folga)
    rv = CC.ritmo_vendas(fim, meta, acum_mes)
    st_txt = {"acima": "acima do ritmo", "abaixo": "abaixo do ritmo", "no ritmo": "no ritmo", None: "sem orçamento ou sem dados"}[rm["status"]]
    nota_ads = "semanas inteiras do mês" if dg == tg else f"cobertura {dg} de {tg} dias: sem projeção"
    nota_vnd = "produtos por dia" if dvm == tvm else f"cobertura {dvm} de {tvm} dias: sem projeção"
    sections.append(B.section("mes", f"Ritmo de {_nome_mes(fim)} até {core.fmt_date(ate)}", f"{rm['dias']} de {rm['dias_mes']} dias do mês", [
        B.kpis([
            kpi("Orçamento de Ads do mês", orc, "brl", note="definido em Premissas" if orc is not None else "não definido em Premissas", origem=O.ref(ctx, ["premissas"], "premissa")),
            kpi("Gasto de Ads até a data", gasto_mes, "brl", note=nota_ads, tone=None if dg == tg else "warn", origem=origem_ads),
            kpi("Pró-rata do orçamento", rm["pro_rata"], "brl", note=st_txt, tone="warn" if rm["status"] == "acima" else None, origem=origem_ads),
            kpi("Projeção de fechamento de Ads", rm["projecao"], "brl", note=("sobra" if (rm["estouro"] or 0) <= 0 else "estoura") + " o orçamento" if rm["estouro"] is not None else "—",
                tone="warn" if rm["estouro"] is not None and rm["estouro"] > 0 else None, origem=origem_ads),
            kpi("Vendas do mês até a data", acum_mes, "brl", note=nota_vnd, tone=None if dvm == tvm else "warn", origem=origem_conta),
            kpi("Meta de vendas do mês", meta, "brl", note="definida em Premissas" if meta is not None else "não definida em Premissas", origem=O.ref(ctx, ["premissas"], "premissa")),
            kpi("Projeção de vendas do mês", rv["projecao"], "brl", note=f"{rv['atingimento_projetado'] * 100:.0f}% da meta".replace(".", ",") if rv["atingimento_projetado"] is not None else "—",
                tone="warn" if rv["atingimento_projetado"] is not None and rv["atingimento_projetado"] < 1 else None, origem=origem_conta),
        ]),
    ]))

    # 4. alertas
    alertas: list[dict] = []
    if res:
        if res["imposto_src"] == "falta":
            alertas.append(B.text("Sem impostos: informe a alíquota em Premissas ou o valor pago no lançamento. O lucro não é calculado sem isso.", "warn"))
        if res["custo_src"] == "falta":
            alertas.append(B.text("Sem custo dos produtos: o lucro ainda não é calculado. Informe o custo % em Premissas ou o valor no lançamento.", "warn"))
        if res["tacos"] is not None and teto is not None and res["tacos"] > teto:
            alertas.append(B.text(f"TACOS de {res['tacos'] * 100:.1f}% acima do teto de {teto * 100:.1f}% (margem antes do Ads − margem mínima).".replace(".", ","), "alto"))
        if pm_tacos is not None and res["tacos"] is not None and res["tacos"] > pm_tacos / 100:
            alertas.append(B.text(f"TACOS acima do máximo aceito em Premissas ({str(pm_tacos).replace('.', ',')}%).", "alto"))
        if res["lucro"] is not None and res["lucro"] < 0:
            alertas.append(B.text("Lucro após Ads negativo: o Ads está consumindo mais do que a margem do período.", "alto"))
    if rm["status"] == "acima":
        alertas.append(B.text(f"Gasto de Ads acima do ritmo: {_fmt(gasto_mes)} contra pró-rata de {_fmt(rm['pro_rata'])}, com folga de {folga:g}%.".replace(".", ","), "warn"))
    if rm["estouro"] is not None and rm["estouro"] > 0:
        alertas.append(B.text(f"Projeção de fechamento de Ads ultrapassa o orçamento em {_fmt(rm['estouro'])}.", "warn"))
    if rv["projecao"] is not None and rv["meta"] is not None and rv["projecao"] < rv["meta"]:
        alertas.append(B.text(f"Projeção de vendas do mês ({_fmt(rv['projecao'])}) abaixo da meta ({_fmt(rv['meta'])}).", "warn"))
    if eq is not None and inteiras is not None and len(inteiras):
        g = inteiras.groupby("camp", as_index=False).agg(inv=("inv", "sum"), rec=("rec", "sum"))
        perdendo = g[(g.inv >= gasto_min) & (g.rec / g.inv.where(g.inv > 0) < eq)]
        if len(perdendo):
            alertas.append(B.text(f"{len(perdendo)} campanha(s) abaixo do equilíbrio de {_x(eq)}, somando {_fmt(float(perdendo.inv.sum()))} de gasto no período.", "warn"))
    if not alertas:
        alertas.append(B.text("Nenhum alerta com os dados e premissas atuais.", "ok"))
    sections.append(B.section("alertas", "Alertas", "cada alerta diz qual regra disparou", alertas))

    # 5. campanhas
    camp_rows: list[dict] = []
    camp_blocks: list[dict] = []
    if inteiras is not None and len(inteiras):
        g = inteiras.groupby("camp", as_index=False).agg(inv=("inv", "sum"), rec=("rec", "sum"))
        for r in g.itertuples():
            camp_rows.append(dict(camp=r.camp, inv=float(r.inv), rec=float(r.rec), roas=CC._div(float(r.rec), float(r.inv)), eq=eq,
                                  acao=CC.acao_campanha(float(r.inv), float(r.rec), eq, gasto_min)))
        camp_rows.sort(key=lambda x: -x["inv"])
        _, da_c, ta_c = _dias_ads(inteiras, de, ate)
        nota = (f"Cobertura: {da_c} de {ta_c} dias. {len(de_fora) if de_fora is not None else 0} semana(s) que cruzam a borda do período ficaram de fora. "
                "Equilíbrio = o do período inteiro, não o de cada produto.")
        camp_blocks.append(B.table("Campanhas do período", [col("camp", "Campanha"), col("inv", "Gasto", "brl"), col("rec", "Receita atribuída", "brl"),
                                                             col("roas", "ROAS", "x"), col("eq", "Equilíbrio", "x"), col("acao", "Ação sugerida")],
                                   camp_rows, note=nota, page_size=15, sort="inv"))
        soma = float(inteiras.inv.sum())
        if res:
            dif = res["ads"] - soma
            pct_dif = CC._div(abs(dif), res["ads"]) or 0.0
            if pct_dif > 0.01:
                camp_blocks.append(B.text(f"Conferência: o lançamento informa {_fmt(res['ads'])} de Ads e as campanhas inteiras somam {_fmt(soma)}. "
                                          f"A diferença de {_fmt(dif)} é de semanas que cruzam a borda do período ou de dados fora do relatório.", "warn"))
            else:
                camp_blocks.append(B.text(f"Conferência: campanhas inteiras batem com o lançamento de Ads (diferença de {pct_dif * 100:.1f}%).".replace(".", ","), "ok"))
    else:
        camp_blocks.append(B.text("Sem semanas inteiras de campanhas neste período. Envie o relatório de campanhas que cubra as datas escolhidas.", "warn"))
    sections.append(B.section("campanhas", "Campanhas do período", "gasto, receita atribuída e ação sugerida", camp_blocks))

    # 6. notas
    sections.append(B.section("origem", "De onde vêm os números", None, [B.text(
        "Medido: lido direto de um relatório. Informado: valor que você cadastrou no lançamento. Premissa: valor que você definiu em Premissas. "
        "Calculado: conta feita sobre os anteriores. Campo que falta aparece como “—” e nada é estimado no lugar dele.", "info")]))

    return dict(sections=sections, extra={})
