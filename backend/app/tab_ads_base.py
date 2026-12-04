"""Ads × faturamento: gasto, ACOS, TACOS e ROAS por canal, marca e produto, cruzando todas as planilhas pela base única (ads_base.py).

O mês vem do seletor da tela (parâmetro `semana` = AAAA-MM). Sem mês escolhido, o último mês em que gasto e faturamento do Mercado
Livre fecham. Número que depende de base que falta não aparece: fica a situação (pendente ou manual) e o que fazer para fechar.
"""
from __future__ import annotations

import re

import pandas as pd

from . import ads_base as AB
from . import blocks as B
from .blocks import col, kpi
from .ctx import Ctx

COLS_IND = [col("fat", "Faturamento", "brl"), col("gasto", "Gasto em Ads", "brl"), col("rec_ads", "Receita de Ads", "brl"),
            col("acos", "ACOS", "pct"), col("tacos", "TACOS", "pct2"), col("roas", "ROAS", "x"), col("share", "% por Ads", "pct")]


def _f(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if x == x else None


def _rows(df: pd.DataFrame, keys: list[str]) -> list[dict]:
    out = []
    for r in df.to_dict("records"):
        out.append({k: (_f(r.get(k)) if k not in ("canal", "marca", "situacao", "nota", "mes", "produto", "ean", "origem", "motivo", "camp",
                                                  "fonte_fat", "fonte_gasto", "oque", "a_nome", "b_nome", "leitura", "tipo", "texto")
                        else (r.get(k) if r.get(k) is not None and r.get(k) == r.get(k) else "")) for k in keys})
    return out


def _mes(ctx: Ctx) -> str:
    m = str(getattr(ctx, "semana", None) or "")
    return m if re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", m) else AB.mes_padrao(ctx)


def build(ctx: Ctx) -> dict:
    mes = _mes(ctx)
    mt = AB.mes_txt(mes)
    q = AB.quadro(ctx, mes)
    C, M, T, ml, Pd = q["canais"], q["marcas"], q["total"], q["ml"], q["pendencias"]
    S = []

    # ---- resumo
    sem_g = T["canais_sem_gasto"]
    n_pend = len(Pd) if Pd is not None else 0
    k = [
        kpi("Faturamento", T["fat"], "brl", "todos os canais: ML pela conta, os outros pelo ERP"),
        kpi("Gasto em Ads", T["gasto"], "brl", ("sem " + " e ".join(sem_g) + ": gasto não informado") if sem_g else "todos os canais com gasto",
            tone="warn" if sem_g else None),
        kpi("TACOS", T["tacos"], "pct2", f"dos canais com gasto conhecido: {B.pc(T['cobertura'], 0)} do faturamento" if T["cobertura"] is not None else "sem gasto conhecido",
            tone="warn" if (T["cobertura"] or 0) < 0.9 else None),
        kpi("ACOS", T["acos"], "pct2", "onde há receita de Ads"),
        kpi("ROAS", T["roas"], "x", "receita de Ads ÷ gasto"),
        kpi("Pendências", n_pend, "int", "bases a exportar ou campos a informar", tone="alto" if n_pend else "ok"),
    ]
    resumo = [B.kpis(k)]
    if ml["status"] == "ok":
        aconteceu = (f"Em {mt}, o Mercado Livre recebeu {B.brl(ml['gasto'])} de Ads e vendeu {B.brl(ml['fat'])}. De cada R$ 100 vendidos, "
                     f"{B.brl(ml['tacos'] * 100, 2)} foram para Ads (TACOS {B.pc(ml['tacos'], 2)}). Os anúncios venderam {B.brl(ml['rec_ads'])}: cada R$ 1 "
                     f"de Ads trouxe {B.brl(ml['roas'], 2)} de venda (ROAS {B.n(ml['roas'], 1)}x).")
    else:
        aconteceu = f"Em {mt}, o Mercado Livre ainda não fecha: {ml['nota'] or 'falta gasto ou faturamento'}."
    if sem_g:
        fat_sem = sum(float(C[C.canal == c].fat.iloc[0] or 0) for c in sem_g if c in set(C.canal))
        importa = (f"{' e '.join(sem_g)} venderam {B.brl(fat_sem)} sem gasto de Ads informado. Por isso o TACOS geral só cobre "
                   f"{B.pc(T['cobertura'], 0)} das vendas: ele diz quanto o Ads pesa onde se sabe o gasto, não no negócio inteiro.")
    else:
        importa = "Todos os canais com venda têm gasto conhecido: o TACOS geral vale para o negócio inteiro."
    fazer = [str(t) for t in (Pd.texto.head(3) if Pd is not None and len(Pd) else [])] or ["Nada pendente neste mês."]
    resumo.append(B.explica(f"O que {mt} mostra", aconteceu, importa, fazer, tone="warn" if sem_g or ml["status"] != "ok" else "ok"))
    S.append(B.section("resumo", f"Ads × faturamento — {mt}", "Uma definição só para todas as telas: TACOS = gasto ÷ faturamento bruto, nos mesmos dias", resumo))

    # ---- por canal
    S.append(B.section("canais", "Por canal", "Mercado Livre pelos relatórios da conta; Shopee, Amazon e os outros pelo ERP e pela grade do Orçamento", [
        B.table(None, [col("canal", "Canal")] + COLS_IND + [col("situacao", "Situação", "tag"), col("nota", "Observação")],
                _rows(C, ["canal", "fat", "gasto", "rec_ads", "acos", "tacos", "roas", "share", "situacao", "nota"]), page_size=10),
        B.table("De onde vem cada número", [col("canal", "Canal"), col("fonte_fat", "Faturamento"), col("fonte_gasto", "Gasto e receita de Ads")],
                _rows(C, ["canal", "fonte_fat", "fonte_gasto"]), page_size=10),
    ]))

    # ---- marca × canal
    if len(M):
        Mx = M.copy()
        Mx["ordem"] = Mx.marca.eq("Pendente").astype(int)
        Mx = Mx.sort_values(["ordem", "marca", "fat"], ascending=[True, True, False])
        mm = q["ml_marcas"]
        nota = (f"Mercado Livre: gasto por {mm['fonte_gasto'].lower() or 'base pendente'}; faturamento por {mm['fonte_fat'].lower() or 'base pendente'}"
                + (f" ({mm['nota_fat']})" if mm["nota_fat"] else "") + ". Soma das marcas no ML usa as vendas exportadas e pode diferir do total da conta em até 3%.")
        S.append(B.section("marcas", "Por marca e canal", "Verba do mês na grade do Orçamento contra o gasto e o faturamento medidos", [
            B.table(None, [col("marca", "Marca"), col("canal", "Canal"), col("orc", "Orçamento", "brl"), col("uso", "Uso da verba", "pct")] + COLS_IND[:6]
                    + [col("situacao", "Situação", "tag")],
                    _rows(Mx, ["marca", "canal", "orc", "uso", "fat", "gasto", "rec_ads", "acos", "tacos", "roas", "situacao"]), page_size=25, note=nota),
        ]))

    # ---- série mensal
    Sx = AB.serie(ctx)
    if len(Sx):
        com_g = Sx[Sx.gasto.notna()]
        ini = com_g.mes.min() if len(com_g) else Sx.mes.max()
        Sx = Sx[Sx.mes >= ini]
        canais_g = [c for c in Sx.canal.unique() if Sx[(Sx.canal == c)].tacos.notna().any()]
        data = []
        for m, g in Sx.groupby("mes"):
            d = {"mes": AB.mes_txt(m)}
            for c in canais_g:
                v = g[g.canal == c].tacos
                d[c] = _f(v.iloc[0]) if len(v) else None
            data.append(d)
        blocos = []
        if canais_g:
            blocos.append(B.chart("TACOS por mês" if len(canais_g) > 1 else f"TACOS do {canais_g[0]} por mês", "line", data, "mes", [dict(key=c, label=c, fmt="pct") for c in canais_g], yfmt="pct", height=260,
                                  note="Só meses em que gasto e faturamento cobrem os mesmos dias. Canal sem gasto informado não aparece."))
        grade_c = [AB.ML] + [c for c in (AB.config(ctx).get("canais") or []) if c != AB.ML]
        Sx = Sx[Sx.canal.isin(grade_c)].assign(o=lambda x: x.canal.map({c: i for i, c in enumerate(grade_c)}))
        linhas = _rows(Sx.sort_values(["mes", "o"], ascending=[False, True]), ["mes", "canal", "fat", "gasto", "acos", "tacos", "situacao", "nota"])
        for r in linhas:
            r["mes"] = AB.mes_txt(r["mes"])
        blocos.append(B.table("Mês a mês", [col("mes", "Mês"), col("canal", "Canal"), COLS_IND[0], COLS_IND[1], COLS_IND[3], COLS_IND[4],
                                             col("situacao", "Situação", "tag"), col("nota", "Observação")], linhas, page_size=15,
                              note="Só canais da grade do Orçamento. Canal fora da grade (Mercado Livre 02 e outros do ERP) aparece na tabela por canal do mês."))
        S.append(B.section("serie", "Mês a mês", f"Desde {AB.mes_txt(ini)}, primeiro mês com gasto de Ads conhecido", blocos))

    # ---- produtos do ML
    P = AB.ml_produtos(ctx, mes)["P"]
    if P is not None and len(P):
        Px = P.copy()
        for c in ("gasto", "rec_ads", "fat"):
            Px[c] = pd.to_numeric(Px[c], errors="coerce")
        Px["produto"] = Px.titulo.fillna("").astype(str).str.slice(0, 55)
        ind = [AB.indicadores(_f(g), _f(r), _f(f)) for g, r, f in zip(Px.gasto, Px.rec_ads, Px.fat)]
        for c in ("acos", "tacos", "roas"):
            Px[c] = [x[c] for x in ind]
        Px = Px[(Px.gasto.fillna(0) > 0) | (Px.fat.fillna(0) > 0)].sort_values(["gasto", "fat"], ascending=False, na_position="last")
        S.append(B.section("produtos", "Produtos do Mercado Livre", "Gasto e receita de Ads do relatório de anúncios; faturamento das vendas exportadas; ordenados pelo gasto", [
            B.table(None, [col("ean", "EAN"), col("produto", "Produto"), col("marca", "Marca")] + COLS_IND[:5],
                    _rows(Px, ["ean", "produto", "marca", "fat", "gasto", "rec_ads", "acos", "tacos"]), page_size=15,
                    note="Como a marca de cada produto foi achada está em Cruzamento e conferência, no fim da tela."),
        ]))

    # ---- pendências
    if n_pend:
        S.append(B.section("pendencias", "O que falta para fechar os números", "Bases a exportar do canal e campos a informar, do que mais pesa para o que menos pesa", [
            B.table(None, [col("tipo", "Tipo", "tag"), col("texto", "O que fazer"), col("valor", "Venda sem medição", "brl"), col("ads", "Ads sem marca", "brl")],
                    _rows(Pd, ["tipo", "texto", "valor", "ads"]), page_size=15),
        ]))

    # ---- produtos sem marca
    if P is not None and len(P):
        pe = P[P.marca == "Pendente"].copy()
        pe["peso"] = pe.gasto.fillna(0) * 30 + pe.fat.fillna(0)
        pe = pe[pe.peso > 0].sort_values("peso", ascending=False)
        if len(pe):
            tot = float(pe.peso.sum())
            top = pe.head(50)
            pe["produto"] = pe.titulo.fillna("").astype(str).str.slice(0, 60)
            S.append(B.section("sem_marca", f"Produtos do ML sem marca · {len(pe)}",
                               f"Informe a marca no Cadastro de produtos (coluna Marca). Os 50 primeiros desta lista respondem por {B.pc(float(top.peso.sum()) / tot, 0)} do que está pendente", [
                B.table(None, [col("ean", "EAN"), col("produto", "Produto"), col("fat", "Faturamento", "brl"), col("gasto", "Gasto em Ads", "brl"), col("motivo", "Motivo")],
                        _rows(pe.head(200), ["ean", "produto", "fat", "gasto", "motivo"]), page_size=15),
            ]))

    # ---- como a marca foi identificada + conferência entre bases
    O = AB.origem_marcas(ctx, mes)
    blocos = []
    if len(O):
        blocos.append(B.table("Como a marca de cada produto do ML foi identificada", [
            col("origem", "Marca por"), col("produtos", "Produtos", "int"), col("fat", "Faturamento", "brl"), col("fat_pct", "% do faturamento", "pct"),
            col("gasto", "Gasto em Ads", "brl"), col("gasto_pct", "% do gasto", "pct")], _rows(O, ["origem", "produtos", "fat", "fat_pct", "gasto", "gasto_pct"]), page_size=8))
    cas = AB.casados(ctx)
    if cas.get("precisao") is not None:
        blocos.append(B.text(f"Pedido do ERP casado com a venda do ML (mesmo dia e mesmo valor, um para um): {cas['casadas']} vendas casadas. Onde dá para conferir "
                             f"pelo EAN ({cas['conferidos']} vendas), o casamento acerta {B.pc(cas['precisao'], 1)}. É assim que os kits, que no ERP saem pelos "
                             f"componentes, ganham a marca do componente.", "info"))
    cf = AB.conflitos(ctx)
    if cf:
        blocos.append(B.text(f"{len(cf)} {'produto tem' if len(cf) == 1 else 'produtos têm'} uma marca pelo fornecedor do ERP e estão em campanha de outra marca (ex.: EAN {cf[0]['ean']}, "
                             f"{cf[0]['marca']} no ERP, em campanha da {cf[0]['campanha']}). Vale a marca do ERP para gasto e faturamento. Se essa campanha é a verba da outra marca, mova o anúncio de campanha.", "warn"))
    conf = AB.conferencia(ctx, mes)
    if conf:
        blocos.append(B.table("O mesmo número por bases diferentes", [col("oque", "Número"), col("a_nome", "Base A"), col("a", "Valor A", "brl"),
                                                                       col("b_nome", "Base B"), col("b", "Valor B", "brl"), col("dif", "B contra A", "pcts")],
                              _rows(pd.DataFrame(conf), ["oque", "a_nome", "a", "b_nome", "b", "dif"]), page_size=10))
        leit = [f"{r['oque']}, {r['b_nome']} ({B.pc(r['dif'], 1, sign=True)}): {r['leitura']}." for r in conf if r.get("leitura") and r.get("dif") is not None]
        if leit:
            blocos.append(B.text(" ".join(leit), "info", "Como ler as diferenças"))
    if blocos:
        S.append(B.section("conferencia", "Cruzamento e conferência", "De onde vem a marca de cada produto e onde as bases concordam", blocos))

    t_, a_, r_ = ml.get("tacos"), ml.get("acos"), ml.get("roas")
    ex = [
        dict(termo="Faturamento", conta="venda bruta do período", leitura="Tudo o que foi vendido, antes de cancelamentos e devoluções. É o mesmo número do relatório do canal."),
        dict(termo="Gasto em Ads", conta="investimento no período", leitura="O que os anúncios patrocinados custaram nos mesmos dias do faturamento."),
        dict(termo="Receita de Ads", conta="venda atribuída aos anúncios", leitura="A venda que o canal diz que veio de um clique em anúncio. Parte dela aconteceria sem o anúncio."),
        dict(termo="TACOS", conta="gasto ÷ faturamento", leitura=(f"Quanto de cada R$ 100 vendidos vai para Ads. Em {mt}, no ML: {B.brl(t_ * 100, 2)} de cada R$ 100 ({B.pc(t_, 2)})."
                                                                   if t_ else "Quanto de cada R$ 100 vendidos vai para Ads.")),
        dict(termo="ACOS", conta="gasto ÷ receita de Ads", leitura=(f"Quanto de cada R$ 100 que os anúncios venderam foi gasto neles. Em {mt}: {B.brl(a_ * 100, 2)} ({B.pc(a_, 1)})."
                                                                    if a_ else "Quanto de cada R$ 100 que os anúncios venderam foi gasto neles.")),
        dict(termo="ROAS", conta="receita de Ads ÷ gasto", leitura=(f"Quanto cada R$ 1 de anúncio trouxe de venda. Em {mt}: {B.brl(r_, 2)} ({B.n(r_, 1)}x). É o inverso do ACOS."
                                                                    if r_ else "Quanto cada R$ 1 de anúncio trouxe de venda. É o inverso do ACOS.")),
        dict(termo="% por Ads", conta="receita de Ads ÷ faturamento", leitura="Quanto da venda total passou por um anúncio. Alto demais: a conta depende do Ads para vender."),
        dict(termo="Situação", conta="ok, parcial, manual, pendente", leitura="Parcial: a base não cobre todos os dias, e o número é só dos dias cobertos. Manual: falta um valor que só você tem. Pendente: falta exportar uma base."),
    ]
    S.append(B.section("como_ler", "Como ler", "Cada número com a conta e um exemplo com os dados do mês", [
        B.table(None, [col("termo", "Número"), col("conta", "Conta"), col("leitura", "Como ler")], ex, page_size=10),
        B.text("No Mercado Livre, o gasto vem do relatório de anúncios patrocinados quando ele cobre o mês inteiro; senão, do relatório de campanhas, "
               "com a semana repartida por dia. Shopee e Amazon entram pela grade do Orçamento. A marca de cada produto segue esta ordem: cadastro, "
               "fornecedor no ERP, marca no nome da campanha, pedido do ERP casado com a venda; sem nenhuma, Pendente.", "info", "De onde vem cada número"),
    ]))
    return dict(sections=S, extra=dict(mes=mes, meses=AB.meses(ctx)))
