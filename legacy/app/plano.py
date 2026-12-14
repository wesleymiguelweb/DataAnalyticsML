"""Plano de ação: uma lista só com as ações de todas as telas, cada uma com situação, quando apareceu, prazo e nota.

De onde vêm as ações (tab_inicio.acoes junta tudo e põe a situação):
  - Início: dados desatualizados, estoque (Repor, Recuperar, Escalar e Levar ao ML), ajustes de campanha da semana, realocação de verba, promoções;
  - Plano e cenários: frentes com valor medido (anúncios inativos, em queda, gargalo de conversão, campanhas no prejuízo);
  - Lucro por produto: Escalar Ads e Reduzir Ads, com quanto e em qual campanha;
  - Base de custos: quantos produtos informar para o lucro sair;
  - Avisos (popup): ofertas do Mercado Ads, verba por marca, bases que não fecham o mês.

Situação: a fazer › em andamento › feito (ou ignorado). A data em que a ação apareceu fica guardada na primeira vez que o plano é aberto;
o prazo é essa data mais o horizonte (dia: 1, semana: 7, mês: 30 dias). Ação a fazer ou em andamento depois do prazo fica “atrasada”.
"""
from __future__ import annotations

from datetime import date, timedelta

from . import blocks as B
from .blocks import kpi
from .clock import hoje

STATUS = ("a fazer", "em andamento", "feito", "ignorado")
PRAZO_DIAS = {"dia": 1, "semana": 7, "mes": 30}
N_PRODUTOS = 5
DIAS_GUARDAR = 45  # ação que sumiu das telas e nunca foi tocada sai do registro depois disso


def _d(s) -> date | None:
    try:
        return date.fromisoformat(str(s)[:10])
    except (TypeError, ValueError):
        return None


def extras(ctx) -> list[dict]:
    """Ações que não estavam no Início: frentes do Plano e cenários, produtos para escalar ou reduzir, base de custos e avisos."""
    it: list[dict] = []
    try:
        from .tab_prescritiva import action_plan

        F = action_plan(ctx)
    except Exception:  # noqa: BLE001 — uma base com formato inesperado não derruba o plano
        F = []
    for f in F:
        if not f.get("chave") or f["tipo"] not in ("medido", "teto estimado") or not f.get("impacto"):
            continue
        it.append(dict(id=f"plano:{f['chave']}", area={"Conta": "Anúncios", "Campanhas": "Ads"}.get(f["area"], f["area"]), tipo="Frente", titulo=f["acao"].rstrip("."),
                       porque=f["frente"], valor=float(f["impacto"]), vtipo="medido no período" if f["tipo"] == "medido" else "teto estimado (máximo possível)",
                       link="prescritiva"))
    try:
        from .tab_sku import PASSO_VERBA, dados

        x = dados(ctx)
    except Exception:  # noqa: BLE001
        x = None
    if x is not None and len(x["A"]):
        A = x["A"]
        incr = ctx.P.incr
        E = A[A.acao == "Escalar Ads"].copy()
        if len(E):
            E["v"] = E.inv * PASSO_VERBA * (E.roas.fillna(0) * E.m.fillna(0) * incr - 1)
            for r in E.sort_values("v", ascending=False).head(N_PRODUTOS).itertuples(index=False):
                it.append(dict(id=f"sku:escalar:{r.ean}", area="Ads", tipo="Escalar Ads", titulo=f"Escalar Ads: {str(r.titulo)[:70]}",
                               porque=r.motivo + ".", valor=max(0.0, float(r.v)), vtipo="margem extra estimada por mês, com a incrementalidade das Premissas", link="sku"))
        Rd = A[A.acao == "Reduzir Ads"].copy()
        if len(Rd):
            Rd["v"] = Rd.inv * PASSO_VERBA * (1 - Rd.roas.fillna(0) * Rd.m.fillna(0) * incr)
            for r in Rd.sort_values("v", ascending=False).head(N_PRODUTOS).itertuples(index=False):
                it.append(dict(id=f"sku:reduzir:{r.ean}", area="Ads", tipo="Reduzir Ads", titulo=f"Reduzir Ads: {str(r.titulo)[:70]}",
                               porque=r.motivo + ".", valor=max(0.0, float(r.v)), vtipo="prejuízo evitado por mês com o corte", link="sku"))
    try:
        from . import custo_base as CB

        R = CB.resumo(ctx)
    except Exception:  # noqa: BLE001
        R = dict(anuncios=0)
    if R.get("anuncios") and (R.get("cob") or 0) < 0.8 and R.get("n80"):
        n = min(R["n80"], 60)
        it.append(dict(id="custos:base", area="Produto", tipo="Custos", titulo=f"Informar o custo dos {n} produtos que mais pesam no faturamento",
                       porque=(f"Só {B.pc(R['cob'] or 0, 0)} do faturamento do período tem custo de produto. Sem custo não há margem, ROAS de equilíbrio nem "
                               f"decisão de Ads por produto. Os {R['n80']} primeiros da lista da Base de custos cobrem 80% do que falta."),
                       valor=float(R["rec"] - R["rec_com"]), vtipo="faturamento do período sem custo", link="base_custos"))
    try:
        from .ofertas_ads import avisos

        AV = avisos(ctx)
    except Exception:  # noqa: BLE001
        AV = []
    for a in AV:
        if a["nivel"] not in ("critico", "atencao"):
            continue
        dados_ = a["id"].startswith(("prontidao", "campanhas-velho"))
        it.append(dict(id=f"aviso:{a['id']}", area="Dados" if dados_ else "Ads", tipo="Dados" if dados_ else ("Oferta" if a["id"].startswith("oferta") else "Verba"),
                       titulo=a["titulo"], porque=a["aconteceu"] + (" " + a["fazer"][0] if a.get("fazer") else ""), valor=None, vtipo="", link=a.get("link") or "ofertas_ads",
                       urgente=a["nivel"] == "critico"))
    return it


def situacao(acoes: list[dict], guardado: dict) -> list[dict]:
    """Põe situação, datas e prazo em cada ação, pelo que está guardado (store.acoes)."""
    h = hoje()
    for a in acoes:
        s = guardado.get(a["id"]) or {}
        st = s.get("status", "a fazer")
        a["status"] = st if st in STATUS else "a fazer"
        a["em"] = s.get("em")
        a["nota"] = s.get("nota", "")
        criada = _d(s.get("criada")) or _d(s.get("em")) or h
        a["criada"] = criada.isoformat()
        prazo = criada + timedelta(days=PRAZO_DIAS.get(a.get("hz", "mes"), 30))
        a["prazo"] = prazo.isoformat()
        a["atrasada"] = a["status"] in ("a fazer", "em andamento") and h > prazo
    return acoes


def registrar(store, acoes: list[dict]) -> None:
    """Guarda a data em que cada ação apareceu (sem mudar a versão do estado: não recalcula as telas) e limpa o que sumiu há tempo."""
    d = dict(store.acoes.data)
    h = hoje()
    ids = {a["id"] for a in acoes}
    mudou = False
    for a in acoes:
        if a["id"] not in d:
            d[a["id"]] = dict(status="a fazer", criada=a.get("criada") or h.isoformat())
            mudou = True
    for k in list(d):
        v = d[k]
        if k not in ids and v.get("status") == "a fazer" and (_d(v.get("criada")) or h) < h - timedelta(days=DIAS_GUARDAR):
            d.pop(k)
            mudou = True
    if mudou:
        store.acoes.save(d, bump=False)


def build(ctx) -> dict:
    from .tab_inicio import acoes as todas

    A = todas(ctx, completo=True)
    aberto = [a for a in A if a["status"] in ("a fazer", "em andamento")]
    atras = [a for a in aberto if a["atrasada"]]
    feitas30 = [a for a in A if a["status"] == "feito" and (_d(a.get("em")) or date.min) >= hoje() - timedelta(days=30)]
    urg = [a for a in aberto if a.get("prio", 9) <= 1]
    k = [kpi("A fazer", sum(a["status"] == "a fazer" for a in A), "int", "ordenadas por urgência e valor"),
         kpi("Em andamento", sum(a["status"] == "em andamento" for a in A), "int"),
         kpi("Atrasadas", len(atras), "int", "a fazer ou em andamento depois do prazo", tone="alto" if atras else "ok"),
         kpi("Feitas em 30 dias", len(feitas30), "int"),
         kpi("Urgentes", len(urg), "int", "estoque acabando, oferta para decidir, dados que travam o mês", tone="alto" if urg else "ok")]
    top = sorted(aberto, key=lambda a: (a.get("prio", 9), -(a["valor"] or 0)))[:3]
    aconteceu = (f"{len(aberto)} ações em aberto, {len(atras)} atrasadas. " if aberto else "Nenhuma ação em aberto. ") + \
                (("As três primeiras: " + "; ".join(a["titulo"] for a in top) + ".") if top else "")
    S = [B.section("resumo", "Plano de ação", "Todas as ações das telas num lugar só, com situação, prazo e nota", [
        B.kpis(k),
        B.explica("Como usar", aconteceu,
                  "Ação marcada vira histórico: dá para ver depois o que foi feito e quando, e comparar o resultado antes e depois. "
                  "Sem registro, a mesma recomendação volta toda semana e ninguém sabe se já foi aplicada.",
                  ["Comece pelas urgentes e pelas de maior valor medido.", "Ao começar, marque “Em andamento”; ao terminar, “Feito”, com uma nota do que mudou (ex.: “ROAS 8 → 10”).",
                   "Ignore o que não se aplica: a ação sai da lista e não volta enquanto o motivo for o mesmo."], tone="warn" if atras else "info")]),
         B.section("lista", "Ações", None, [])]
    return dict(sections=S, extra=dict(acoes=A))
