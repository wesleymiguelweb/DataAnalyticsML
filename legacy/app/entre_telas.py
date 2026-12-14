"""Auditoria entre telas: a mesma medida, no mesmo período, tem de dar o mesmo número em qualquer tela.

A Auditoria de leitura confere arquivo × tabela. Esta confere tela × tela: TACOS, faturamento e gasto do mês de referência, TACOS
dos meses completos, estoque por EAN, marca por EAN e a semana de referência. Diferença vira linha "diferente" com a leitura do
que pode ter causado; igual vira "ok". Tolerância: 0,01 ponto percentual em taxas, R$ 1 em valores.
"""
from __future__ import annotations

from typing import Any, Callable

import pandas as pd

from . import ads_base as AB
from . import periodos as PE
from .ctx import Ctx


def _tenta(fn: Callable[[], Any]) -> Any:
    try:
        return fn()
    except Exception:  # noqa: BLE001 — uma tela sem dados não derruba a auditoria: a linha fica "sem dado"
        return None


def checks(ctx: Ctx) -> list[dict]:
    out: list[dict] = []
    mes = PE.mes_referencia(ctx)
    mt = AB.mes_txt(mes)

    def comp(medida, tela_a, a, tela_b, b, fmt, tol, leitura=""):
        if a is None or b is None:
            out.append(dict(medida=medida, tela_a=tela_a, a=a, tela_b=tela_b, b=b, fmt=fmt, situacao="sem dado", leitura=leitura or "uma das telas não tem o número"))
            return
        if fmt == "text":
            out.append(dict(medida=medida, tela_a=tela_a, a=a, tela_b=tela_b, b=b, fmt=fmt, situacao="ok" if a == b else "diferente", leitura="" if a == b else leitura))
            return
        ok = abs(float(a) - float(b)) <= tol
        out.append(dict(medida=medida, tela_a=tela_a, a=float(a), tela_b=tela_b, b=float(b), fmt=fmt, situacao="ok" if ok else "diferente",
                        leitura="" if ok else leitura))

    ml = AB.ml_mes(ctx, mes)
    base = "Ads × faturamento"
    # TACOS do mês nas telas que mostram o mês
    from .tab_campanhas import _aporte_mensal
    ap = {r["k"]: r for r in (_tenta(lambda: _aporte_mensal(ctx)) or [])}
    comp(f"TACOS de {mt}", base, ml.get("tacos"), "Painel e Campanhas", (ap.get(mes) or {}).get("tacos"), "pct2", 0.0001,
         "o Painel e as Campanhas devem usar a mesma regra (ads_base); diferença indica fonte de gasto diferente no mês")
    from . import tab_sku
    sk = _tenta(lambda: tab_sku.dados(ctx))
    pub = ctx.ds("publicacoes")
    if sk and pub is not None:
        comp("TACOS do período das publicações", base, AB.tacos_ml(ctx, pub.meta.get("de"), pub.meta.get("ate")),
             "Lucro por produto", sk["tot"].get("tacos"), "pct2", 0.0001, "o Lucro por produto caiu na conta local (gasto ÷ publicações) por falta de base da conta")
    cm = AB.ml_meses_completos(ctx)
    comp("TACOS dos meses completos", base, cm.get("tacos"), "Início (topo)", (ctx.P.medidas or {}).get("tacos"), "pct2", 0.0001,
         "o topo do Início deve ser a média dos meses em que gasto e faturamento fecham")
    # faturamento e gasto do mês
    M = ctx.mes
    fat_conta = float(M[M.k == mes].rec.iloc[0]) if M is not None and mes in set(M.k) else None
    comp(f"Faturamento de {mt} (Mercado Livre)", base, ml.get("fat"), "Painel (mês a mês)", fat_conta, "brl", 1.0,
         "o faturamento do mês deve vir do relatório de desempenho por mês quando ele cobre o mês inteiro")
    from . import tab_orcamento as TO
    am = _tenta(lambda: TO.ads_ml_por_marca(ctx, TO.salvo(ctx)))
    A = ctx.ds("ads_anuncio")
    if am is not None and A is not None and AB._igual(AB._ts(A.meta.get("de")), AB._ts(A.meta.get("ate")), *AB.mes_limites(mes)):
        comp(f"Gasto de Ads de {mt} (Mercado Livre)", base, ml.get("gasto"), "Orçamento por marca", sum(am["por_marca"].values()), "brl", 1.0,
             "a soma das marcas tem de fechar com o total: anúncio sem marca entra como Pendente, não some")
    # estoque e marca por EAN
    if sk:
        Aa = sk["A"]
        from .tab_oportunidades import _grupos_pedidos
        gp = _tenta(lambda: _grupos_pedidos(ctx))
        if gp is not None:
            G = gp[0].set_index("ean")
            x = Aa[Aa.ean.isin(G.index) & Aa.estoque.notna()]
            dif = int((x.estoque.astype(float) - G.loc[x.ean].estoque.values).abs().gt(0.5).sum()) if len(x) else 0
            comp("Estoque por EAN (comparados × iguais)", "Situação do estoque", float(len(x)), "Estoque e canais", float(len(x) - dif), "int", 0.5,
                 f"{dif} EAN(s) com estoque diferente: as duas telas deveriam ler a mesma foto da base de pedidos")
        MB = AB.marcas(ctx)
        dif = int(sum(1 for e, m in zip(Aa.ean, Aa.marca) if (MB.get(e) or {}).get("marca", "Pendente") != m))
        comp("Marca por EAN (comparados × iguais)", base, float(len(Aa)), "Lucro por produto", float(len(Aa) - dif), "int", 0.5,
             f"{dif} produto(s) com marca diferente: o Lucro por produto deveria usar a mesma regra de marca")
    # semana de referência
    sref = PE.semana_referencia(ctx)
    if sref and sref.get("de"):
        from .tab_semanal import plano
        pl = _tenta(lambda: plano(ctx))
        fmt_d = lambda d: pd.Timestamp(d).strftime("%d/%m/%Y")  # noqa: E731
        comp("Semana de referência", "Guia (semana fechada)", fmt_d(sref["de"]), "Ajuste semanal",
             fmt_d(pl["sel"]) if pl else None, "text", 0, "o Ajuste semanal deve abrir na última semana fechada")
    return out
