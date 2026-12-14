"""Período de referência do app: o último mês fechado e a última semana fechada que as bases cobrem por inteiro.

Por que existe: cada planilha chega com um período (publicações de 31/10 a 30/11, campanhas até 26/11, produtos dia a dia de 15 a
30/11, vendas de 03/10 a 03/12...). Somar ou comparar números de janelas diferentes dá conversão, ROAS e TACOS errados. Aqui fica
uma referência só, e cada base é medida contra ela.

    Mês de referência    o último mês de calendário já encerrado que o faturamento da conta cobre (Desempenho dos produtos por mês).
    Semana de referência a última semana de segunda a domingo que o relatório de campanhas traz com os 7 dias.
    Semana em andamento  semana com menos de 7 dias no relatório: aparece nas telas, mas fica fora de comparações, previsões e alarmes.

Cada base recebe uma situação contra a referência: cobre, cobre em parte (quantos dias faltam e quais), não cobre, foto (base que é
uma posição numa data, como o estoque) ou não enviada. A ação diz exatamente o que exportar e de que dia a que dia.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pandas as pd

from .clock import hoje

# tipo, nome da planilha, para que serve, como deve cobrir: mes | semana | foto | historico; obrigatória para operar
BASES: list[tuple[str, str, str, str, bool]] = [
    ("conta_mes", "Desempenho dos produtos, por mês", "faturamento, visitas e conversão do mês; denominador do TACOS", "historico", True),
    ("conta_dia", "Desempenho dos produtos, por dia", "ritmo do mês e TACOS da semana", "mes", False),
    ("publicacoes", "Desempenho das publicações", "lucro por produto, curva ABC, estoque × ML", "mes", True),
    ("ads_anuncio", "Anúncios patrocinados", "gasto, ACOS e TACOS por produto e por marca", "mes", True),
    ("vendas_ml", "Vendas do Mercado Livre", "tarifa, frete, cancelamento e faturamento por marca", "mes", True),
    ("vendas_pub", "Vendas por publicidade", "orgânico × assistido", "mes", False),
    ("campanhas", "Campanhas por semana", "ajuste semanal e TACOS da semana", "semana", True),
    ("pedidos", "Pedidos do ERP", "estoque de todos os canais e vendas de Shopee e Amazon", "foto", True),
    ("publicacoes_hist", "Publicações do ano", "previsibilidade e histórico por anúncio", "historico", False),
    ("negocio", "Evolução do negócio", "compradores novos e recorrentes", "historico", False),
]
# bases que trazem o total da janela (não dá para cortar por dia): precisam do mês exato; as outras são cortadas pela data de cada linha
AGREGADAS = {"publicacoes", "ads_anuncio", "vendas_pub"}
NOMES_MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]


def _d(x: Any) -> date | None:
    if x is None or (isinstance(x, float) and x != x) or str(x).strip() == "":
        return None
    return pd.Timestamp(str(x)[:10]).date()


def _dt(d: date | None) -> str:
    return d.strftime("%d/%m") if d else "—"


def mes_limites(mes: str) -> tuple[date, date]:
    p = pd.Period(mes, "M")
    return p.start_time.date(), p.end_time.date()


def mes_nome(mes: str) -> str:
    p = pd.Period(mes, "M")
    return f"{NOMES_MES[p.month - 1]} de {p.year}"


def semana_completa(de: Any, ate: Any) -> bool:
    """Semana com os 7 dias no relatório (segunda a domingo)."""
    a, b = _d(de), _d(ate)
    return a is not None and b is not None and (b - a).days + 1 >= 7


def mes_referencia(ctx) -> str:
    """Último mês encerrado que o faturamento da conta cobre; sem essa base, o último mês encerrado antes de hoje."""
    def f():
        atual = hoje().strftime("%Y-%m")
        cm = ctx.ds("conta_mes")
        if cm is not None and cm.df is not None and len(cm.df):
            ate = _d(cm.meta.get("ate"))
            ks = sorted(k for k in cm.df.k.astype(str) if k < atual and (ate is None or mes_limites(k)[1] <= ate))
            if ks:
                return ks[-1]
        return (pd.Period(atual, "M") - 1).strftime("%Y-%m")
    return _memo(ctx, "mes_ref", f)


def semanas_relatorio(ctx) -> pd.DataFrame:
    """Semanas do relatório de campanhas: início, fim, dias e se está completa."""
    ca = ctx.ds("campanhas")
    if ca is None or ca.df is None or ca.df.empty:
        return pd.DataFrame(columns=["de", "ate", "dias", "completa"])
    w = ca.df.groupby("de").ate.max().reset_index()
    w["dias"] = [(_d(b) - _d(a)).days + 1 for a, b in zip(w.de, w.ate)]
    w["completa"] = w.dias >= 7
    return w.sort_values("de").reset_index(drop=True)


def semana_referencia(ctx) -> dict | None:
    """Última semana completa do relatório de campanhas, e a semana em andamento depois dela, se houver."""
    W = semanas_relatorio(ctx)
    if not len(W):
        return None
    c = W[W.completa]
    ref = c.iloc[-1] if len(c) else None
    andamento = W.iloc[-1] if not bool(W.iloc[-1].completa) else None
    return dict(de=str(ref.de) if ref is not None else None, ate=str(ref.ate) if ref is not None else None,
                andamento=dict(de=str(andamento.de), ate=str(andamento.ate), dias=int(andamento.dias)) if andamento is not None else None)


def _memo(ctx, key, fn):
    m = ctx.__dict__.setdefault("_per_memo", {})
    if key not in m:
        m[key] = fn()
    return m[key]


def cobertura(ctx) -> list[dict]:
    """Cada base contra o período de referência: situação, dias que faltam e o que exportar."""
    mes = mes_referencia(ctx)
    m0, m1 = mes_limites(mes)
    sref = semana_referencia(ctx)
    h = hoje()
    out = []
    for t, nome, papel, modo, obrig in BASES:
        d = ctx.ds(t)
        org = ((getattr(getattr(ctx, "store", None), "origin", {}) or {}).get(t) or {}).get("origem")
        if d is None:
            out.append(dict(tipo=t, base=nome, papel=papel, obrig=obrig, de=None, ate=None, situacao="não enviada", faltam=None,
                            acao=f"Exporte {nome}" + (f" de {_dt(m0)} a {_dt(m1)}" if modo == "mes" else "") + ".", exemplo=False))
            continue
        de, ate = _d(d.meta.get("de")), _d(d.meta.get("ate") or d.meta.get("estoque_em"))
        sit, faltam, acao = "cobre", 0, ""
        if modo == "mes":
            if de is None or ate is None:
                sit, acao = "sem período", "Exporte de novo: o arquivo não traz as datas."
            else:
                ini_ok, fim_ok = de <= m0 + timedelta(days=1), ate >= m1 - timedelta(days=1)
                dias_falta = max(0, (min(de, m1 + timedelta(days=1)) - m0).days) + max(0, (m1 - max(ate, m0 - timedelta(days=1))).days)
                if ate < m0 or de > m1:
                    sit, faltam = "não cobre", (m1 - m0).days + 1
                    acao = f"Exporte de {_dt(m0)} a {_dt(m1)}: a base enviada é de {_dt(de)} a {_dt(ate)}."
                elif t in AGREGADAS and de == m0 and ate == m1:
                    sit = "cobre"
                elif t in AGREGADAS and ini_ok and fim_ok and de >= m0 - timedelta(days=1) and ate <= m1 + timedelta(days=1):
                    sit = "cobre (1 dia de diferença)"  # total da janela: 1 dia a mais ou a menos muda pouco e o app aceita
                elif t in AGREGADAS and de <= m0 and ate >= m1:
                    sit = "cobre a mais"
                    acao = f"A base traz o total de {_dt(de)} a {_dt(ate)} e não dá para cortar por dia. Exporte exatamente de {_dt(m0)} a {_dt(m1)}."
                elif de <= m0 and ate >= m1:
                    sit = "cobre"  # base por linha: o app corta pela data
                elif ini_ok and fim_ok:
                    sit = "cobre (1 dia de diferença)"
                else:
                    sit, faltam = "cobre em parte", dias_falta
                    falta_txt = []
                    if not ini_ok:
                        falta_txt.append(f"de {_dt(m0)} a {_dt(de - timedelta(days=1))}")
                    if not fim_ok:
                        falta_txt.append(f"de {_dt(ate + timedelta(days=1))} a {_dt(m1)}")
                    acao = f"Faltam {' e '.join(falta_txt)}. Exporte de {_dt(m0)} a {_dt(m1)}, do dia 1º ao último dia."
        elif modo == "semana":
            W = semanas_relatorio(ctx)
            ate_ok = ate is not None and ate >= m1 - timedelta(days=1)
            if sref and sref.get("andamento"):
                a = sref["andamento"]
                acao = (f"A semana de {_dt(_d(a['de']))} tem só {a['dias']} dias no relatório e fica fora das comparações. "
                        f"Exporte de novo depois de {_dt(_d(a['de']) + timedelta(days=6))} para fechá-la.")
            if not ate_ok:
                sit, faltam = "cobre em parte", (m1 - ate).days if ate else None
                acao = (acao + " " if acao else "") + f"Para fechar {mes_nome(mes)}, o relatório precisa ir até {_dt(m1)} (hoje vai até {_dt(ate)})."
            elif len(W) and not bool(W.completa.iloc[-1]):
                sit = "cobre (última semana em andamento)"
        elif modo == "foto":
            idade = (h - ate).days if ate else None
            sit = f"foto de {_dt(ate)}"
            if idade is not None and idade > 7:
                sit, acao = "foto velha", f"O estoque é de {_dt(ate)}, há {idade} dias. Exporte de novo no dia: o estoque é a posição da hora."
        else:  # histórico
            if ate is None or ate < m1 - timedelta(days=1):
                sit, faltam = "cobre em parte", (m1 - ate).days if ate else None
                acao = f"Exporte de 1º de janeiro até {_dt(m1)}."
        out.append(dict(tipo=t, base=nome, papel=papel, obrig=obrig, de=de.isoformat() if de else None, ate=ate.isoformat() if ate else None,
                        situacao=sit, faltam=faltam, acao=acao, exemplo=org == "amostra"))
    return out


def prontidao(ctx) -> dict:
    """Pronto para operar quando todas as bases obrigatórias cobrem o mês de referência (ou são foto recente)."""
    C = cobertura(ctx)
    ok_sit = ("cobre", "cobre (1 dia de diferença)", "cobre (última semana em andamento)")
    bloqueia = [c for c in C if c["obrig"] and not (c["situacao"] in ok_sit or c["situacao"].startswith("foto de"))]
    melhora = [c for c in C if not c["obrig"] and c["acao"]]
    mes = mes_referencia(ctx)
    return dict(mes=mes, mes_nome=mes_nome(mes), semana=semana_referencia(ctx), linhas=C, bloqueia=bloqueia, melhora=melhora, pronto=not bloqueia)
