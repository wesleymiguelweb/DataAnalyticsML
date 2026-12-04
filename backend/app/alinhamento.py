"""Período e envio: as bases de janela precisam cobrir o mesmo intervalo, senão Ads, vendas e visitas não se somam.

Uma base de janela é a que descreve um período (publicações, Ads por anúncio, vendas por publicidade, produtos dia a dia).
Quando duas dessas bases cobrem intervalos diferentes, a conversão, o ROAS e o TACOS saem de números que não se referem ao mesmo tempo.
Este módulo compara as janelas carregadas com a de referência e diz o que corrigir no próximo envio."""
from __future__ import annotations

from datetime import date
from typing import Any

from .ctx import Ctx

# (tipo, rótulo, onde exportar)
JANELAS = [
    ("publicacoes", "Anúncios (publicações)", "Métricas › Anúncios, de 1º ao último dia do mês"),
    ("ads_anuncio", "Ads: anúncios patrocinados", "Mercado Ads › Relatórios › Anúncios patrocinados, mesmo mês"),
    ("vendas_pub", "Ads: vendas por publicidade", "Mercado Ads › Relatórios › Vendas por publicidade, mesmo mês"),
    ("conta_dia", "Produtos dia a dia", "Métricas › Produtos, por dia, mesmo mês"),
]

GUIA = [
    "Envie o mesmo mês fechado em todas as bases de janela: do dia 1 ao último dia. Não use “últimos 30 dias”, porque a janela desliza.",
    "Mês em andamento: envie só se estiver marcado como parcial e não compare com um mês fechado.",
    "Ads e vendas por publicidade são de janela livre: cada envio cobre a janela exportada. Se você exportar em partes, cada parte começa no dia seguinte ao fim da anterior, sem sobreposição.",
    "Campanhas por semana: envie semanas inteiras (segunda a domingo) ou use “Somar ao histórico” para acumular sem sobrepor.",
    "Estoque: uma foto do último dia do período, do relatório de mais vendidos do ERP. Não é janela: é a posição naquela data.",
    "Custos e tabela de preço: a versão vigente no período. Atualize quando o custo ou o preço mudar, não a cada mês.",
    "Por que importa: conversão, ROAS e TACOS dependem da janela. Uma base de 8 dias comparada com uma de 31 dias distorce a taxa de conversão e o retorno do Ads.",
]


def dias_entre(de: str | None, ate: str | None) -> int | None:
    """Quantos dias corridos o intervalo cobre, contando o início e o fim."""
    if not de or not ate:
        return None
    a, b = date.fromisoformat(de), date.fromisoformat(ate)
    return (b - a).days + 1


def _perto(a, b) -> bool:
    """Datas iguais ou a 1 dia uma da outra."""
    if not a or not b:
        return a == b
    from datetime import date
    return abs((date.fromisoformat(str(a)[:10]) - date.fromisoformat(str(b)[:10])).days) <= 1


def alinhamento(ctx: Ctx) -> dict:
    """Janelas carregadas × janela de referência (a de publicações; se não houver, a primeira carregada)."""
    dados = {t: ctx.ds(t) for t, _, _ in JANELAS}
    ref_tipo = next((t for t, _, _ in JANELAS if dados[t] is not None), None)
    ref = dados[ref_tipo].meta if ref_tipo else {}
    linhas: list[dict[str, Any]] = []
    alertas: list[str] = []
    for t, rotulo, onde in JANELAS:
        d = dados[t]
        if d is None:
            linhas.append(dict(tipo=t, relatorio=rotulo, de=None, ate=None, dias=None, situacao="falta", nota=f"Não enviado. {onde}."))
            alertas.append(f"Falta {rotulo.lower()}.")
            continue
        de, ate = d.meta.get("de"), d.meta.get("ate")
        dias = dias_entre(de, ate)
        notas, situacao = [], "ok"
        perto = t != ref_tipo and all(_perto(a, b) for a, b in ((de, ref.get("de")), (ate, ref.get("ate"))))
        if perto and (de, ate) != (ref.get("de"), ref.get("ate")):
            notas.append("1 dia de diferença da referência: aceito")
        if t != ref_tipo and (de, ate) != (ref.get("de"), ref.get("ate")) and not perto:
            situacao = "diferente"
            ref_de, ref_ate = ref.get("de"), ref.get("ate")
            if de and ref_de and de != ref_de:
                notas.append(f"começa em {de}; a referência começa em {ref_de}")
            if ate and ref_ate and ate != ref_ate:
                notas.append(f"termina em {ate}; a referência termina em {ref_ate}")
            alertas.append(f"{rotulo}: período {de} a {ate} não bate com {ref.get('de')} a {ref.get('ate')}.")
        if d.meta.get("parcial"):
            situacao = "parcial" if situacao == "ok" else situacao
            notas.append("último dia ou semana incompleto")
        if dias is not None and not (28 <= dias <= 31) and situacao == "ok":
            notas.append(f"{dias} dias: não é um mês fechado")
        linhas.append(dict(tipo=t, relatorio=rotulo, de=de, ate=ate, dias=dias, situacao=situacao,
                           nota="; ".join(notas) or ("referência" if t == ref_tipo else "igual à referência")))
    pendentes = sum(1 for l in linhas if l["situacao"] in ("diferente", "parcial", "falta"))
    return dict(linhas=linhas, referencia=ref_tipo, de=ref.get("de"), ate=ref.get("ate"), alertas=alertas, pendentes=pendentes,
                alinhado=pendentes == 0 and ref_tipo is not None)
