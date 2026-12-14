"""Guia de exportação: quais planilhas tirar de cada canal, de onde, com que período e para quê, e como está cada uma no app.

Regra de período: as bases de janela (publicações, anúncios patrocinados, vendas por publicidade) saem do mesmo mês fechado, do dia 1º ao
último dia. Bases de histórico (produtos por mês, publicações do ano, pedidos do ERP) saem desde 1º de janeiro. A semanal sai na segunda.
"""
from __future__ import annotations

from . import alinhamento as AL
from . import blocks as B
from . import cadastro as CD
from .blocks import col
from .clock import hoje
from .ctx import Ctx

MES = "mês fechado: do dia 1º ao último dia"
# tipo, canal, planilha, onde exportar, período, frequência, alimenta, obrigatória, dias até ficar velha
GUIA = [
    ("publicacoes", "Mercado Livre", "Desempenho das publicações", "Métricas › Desempenho das publicações",
     f"{MES}; se só houver “últimos 30 dias”, exporte no dia 1º do mês seguinte", "Mensal", "Lucro real, Curva ABC, Estoque", "sim", 35),
    ("ads_anuncio", "Mercado Livre", "Anúncios patrocinados", "Mercado Ads › Relatórios › Anúncios patrocinados", MES, "Mensal",
     "Ads × faturamento (gasto, ACOS e TACOS do mês por marca e produto), Lucro real (Ads por produto)", "sim", 35),
    ("vendas_pub", "Mercado Livre", "Vendas por publicidade", "Mercado Ads › Relatórios › Vendas por publicidade", MES, "Mensal",
     "Orgânico × assistido por produto", "sim", 35),
    ("conta_mes", "Mercado Livre", "Desempenho dos produtos, por mês", "Métricas › Desempenho dos produtos, visão por mês", "de 1º de janeiro ao fim do mês",
     "Mensal", "Painel, Fechamento do mês", "sim", 35),
    ("publicacoes_hist", "Mercado Livre", "Desempenho das publicações do ano", "Métricas › Desempenho das publicações", "de 1º de janeiro ao fim do mês",
     "Mensal", "Previsibilidade, curva do ano, promoções", "recomendada", 35),
    ("negocio", "Mercado Livre", "Evolução do negócio", "Métricas › Evolução do negócio", "de 1º de janeiro ao fim do mês", "Mensal",
     "Compradores novos e recorrentes", "opcional", 35),
    ("campanhas", "Mercado Livre", "Campanhas por espaço de publicidade", "Mercado Ads › relatório de campanhas, por semana",
     "semanas fechadas (segunda a domingo), últimas 8", "Semanal (segunda)", "Ajuste semanal, TACOS da semana e dos meses sem relatório de anúncios", "sim", 9),
    ("conta_dia", "Mercado Livre", "Desempenho dos produtos, por dia", "Métricas › Desempenho dos produtos, visão por dia", "últimas 4 semanas fechadas",
     "Semanal (segunda)", "Ritmo do mês, TACOS da semana", "recomendada", 9),
    ("vendas_ml", "Mercado Livre", "Vendas (exportação do painel de vendas)", "Vendas › baixar as vendas do período (Excel)",
     f"{MES}; pode cobrir 2 ou 3 meses: mais vendas por produto, taxa mais precisa", "Mensal",
     "Faturamento do ML por marca e produto; tarifa, envio, bônus, cancelamentos e líquido reais; teto de Ads por marca", "sim", 35),
    ("fatura_ml", "Mercado Livre", "Fatura do mês (tarifas e envios cobrados)", "Faturamento › fatura do mês", MES, "Mensal",
     "Fechamento do mês: total cobrado de verdade, que corrige o valor aproximado das vendas", "sim", 35),
    ("promo_modelo", "Mercado Livre", "Modelo de promoções por rentabilidade", "Central de Promoções › modelo com base na rentabilidade",
     "atual", "Quando mudar o catálogo", "Promoções", "opcional", 120),
    ("pedidos", "ERP", "Administração de pedidos (todos os canais, com estoque)", "ERP › Administração de pedidos › exportar",
     "de 1º de janeiro até hoje; exporte no dia: o estoque é a foto da hora", "Semanal",
     "Estoque, faturamento de Shopee, Amazon e outros canais por marca, marca dos kits do ML", "sim", 9),
    ("canais", "ERP", "Mais vendidos com estoque (antigo)", "ERP › relatório de mais vendidos", "atual", "Não precisa mais",
     "Substituído pela administração de pedidos", "opcional", 120),
    ("tabela_preco", "Fornecedor", "Tabela de preço (Plastilânia/Opeco)", "Planilha do fornecedor", "atual", "Quando a tabela mudar",
     "Custo por código e equilíbrio de Ads dos itens da tabela", "opcional", 3650),
    ("custos", "Interno", "Custos e margens por anúncio", "Modelo de custos do app (Dados)", "atual", "Quando mudar custo", "Margem por anúncio", "opcional", 3650),
]
MANUAIS = [
    ("Custo unitário por EAN", "Lucro real › Base de custos: baixar a planilha, preencher a aba Produtos (EAN) e enviar de volta (ou preencher na própria tela)",
     "Sem ele não há lucro nem decisão de Ads por produto. Um custo por produto vale para todos os anúncios e kits que usam o produto"),
    ("Composição de anúncio (kit) ou custo de anúncio fora do ERP", "Lucro real › Base de custos, aba Anúncios da planilha",
     "Só quando a composição lida nos pedidos do ERP estiver errada ou vazia"),
    ("Gasto e receita de Ads por marca × canal, no mês", "Ads e orçamento › Orçamento por marca › grade",
     "Única entrada de gasto (TACOS) e de receita de Ads (ACOS, ROAS) da Shopee e da Amazon"),
    ("Marca do produto que o ERP e as campanhas não dizem", "Lucro real › Lucro por produto › Cadastro de produtos, coluna Marca",
     "Tira o produto de Pendente no Ads e no faturamento por marca; a tela Ads × faturamento lista os que mais pesam"),
    ("Fornecedor do ERP sem marca", "Ads e orçamento › Orçamento por marca › fornecedores da marca", "Liga todos os produtos daquele fornecedor à marca de uma vez"),
    ("Tarifas e fretes da fatura do mês", "Painel › Controle do período › Lançamentos", "Corrige o valor aproximado das vendas"),
    ("Imposto, tarifa por tipo, frete padrão", "Dados › Premissas", "Usados só quando o dado do produto falta, e marcados como provisórios"),
]
SEM_LEITOR = {"fatura_ml": "Não é enviada: lance os totais de tarifas e fretes em Lançamentos do período."}


def _situacao(ctx: Ctx, t: str, velha: int, alin: dict) -> tuple[str, str]:
    if t in SEM_LEITOR:
        return ("pendente", SEM_LEITOR[t])
    d = ctx.ds(t)
    if d is None:
        return ("falta", "não enviada")
    org = (getattr(ctx.store, "origin", {}) or {}).get(t) or {}
    ate = d.meta.get("ate") or d.meta.get("exportado_em")
    nota = f"até {_dt(ate)}" if ate else "sem data"
    if org.get("origem") == "amostra":
        nota += " · arquivo de exemplo"
    linha = next((l for l in alin.get("linhas", []) if l["tipo"] == t), None)
    if linha and linha["situacao"] not in ("ok",):
        return ("período diferente", f"{nota}; {linha['nota']}")
    if ate:
        idade = (hoje() - __import__("datetime").date.fromisoformat(str(ate)[:10])).days
        if idade > velha:
            return ("desatualizada", f"{nota}; {idade} dias")
    return ("ok", nota)


def build(ctx: Ctx) -> dict:
    alin = AL.alinhamento(ctx)
    rows = []
    for t, canal, nome, onde, periodo, freq, alimenta, obrig, velha in GUIA:
        sit, nota = _situacao(ctx, t, velha, alin)
        rows.append(dict(canal=canal, planilha=nome, nome=nome + ("" if obrig == "sim" else f" ({obrig})"), onde=f"{canal}: {onde}", periodo=periodo,
                         freq=freq, alimenta=alimenta, obrig=obrig, sit=sit, nota=nota))
    faltam = [r for r in rows if r["obrig"] == "sim" and r["sit"] != "ok"]
    cad = CD.mapa(ctx.cadastro)
    orc = getattr(ctx, "orcamento", None) or {}
    S = [_prontidao(ctx)]
    S += [B.section("guia", "Quais planilhas exportar", "Do canal para o app: onde, que período e para quê", [
        B.text("Regra que vale para todas: as planilhas de janela saem do mesmo mês fechado, do dia 1º ao último dia. Planilhas de histórico saem "
               "desde 1º de janeiro. As semanais saem na segunda, com a semana anterior fechada. Envie tudo na aba Dados: o app reconhece cada "
               "planilha pelo conteúdo, não pelo nome do arquivo.", "info", title="Regra do período"),
        B.text(f"{len(faltam)} planilha(s) obrigatória(s) não estão em dia: " + "; ".join(f"{r['planilha']} ({r['sit']})" for r in faltam)
               if faltam else "Todas as planilhas obrigatórias estão em dia.", "warn" if faltam else "ok", title="Situação agora"),
        *_cartoes(rows),
        B.table("Tabela completa", [col("nome", "Planilha"), col("onde", "Onde exportar"), col("periodo", "Período"), col("freq", "Frequência"),
                                    col("alimenta", "Para quê"), col("sit", "Situação", "tag"), col("nota", "Detalhe")],
                rows, page_size=20, sort=None,
                note="Os caminhos de menu podem mudar no painel do Mercado Livre; o nome da planilha é o que importa."),
    ])]
    S.append(B.section("manuais", "O que você informa à mão", "O que nenhuma planilha traz", [
        B.table(None, [col("item", "Informação"), col("onde", "Onde"), col("por", "Por quê"), col("sit", "Situação")],
                [dict(item=i, onde=o, por=p, sit=s) for (i, o, p), s in zip(MANUAIS, [
                    f"{sum(1 for v in cad.values() if v.get('custo_unitario') is not None)} produto(s) com custo",
                    f"{len(orc.get('meses') or {})} mês(es) lançado(s)" if orc.get("marcas") else "só o exemplo de dezembro",
                    f"{len(getattr(ctx.store, 'lancamentos', None).data or []) if getattr(ctx.store, 'lancamentos', None) else 0} período(s)",
                    f"{sum(1 for v in ctx.P.fonte.values() if v == 'informado')} informada(s)"])], page_size=10, sort=None)]))
    S.append(B.section("rotina", "Rotina", None, [B.table(None, [col("quando", "Quando"), col("o_que", "O que fazer")], [
        dict(quando="Segunda-feira", o_que="Exportar campanhas por semana, produtos por dia e a administração de pedidos do ERP. Abrir Ads e orçamento › Ajuste semanal."),
        dict(quando="Dias 1 a 3 do mês", o_que="Exportar o mês fechado: publicações, anúncios patrocinados, vendas por publicidade, produtos por mês, vendas do ML. "
                                                "Lançar a fatura em Lançamentos e o gasto da Shopee e da Amazon na grade de orçamento."),
        dict(quando="Antes do mês começar", o_que="Distribuir a verba do mês na grade de orçamento e conferir “O que conferir antes de gastar”."),
        dict(quando="Quando mudar custo", o_que="Baixar a base de custos, atualizar o custo unitário na aba Produtos (EAN) e enviar de volta."),
    ], page_size=10, sort=None)]))
    return dict(sections=S, extra={})


def _prontidao(ctx: Ctx) -> dict:
    """Cada base contra o período de referência (periodos.py): o que já cobre, o que falta e de que dia a que dia exportar."""
    from . import periodos as PE

    p = PE.prontidao(ctx)
    sref = p["semana"] or {}
    sem_txt = (f"semana de {_dt(sref['de'])} a {_dt(sref['ate'])}" if sref.get("de") else "sem semana fechada no relatório de campanhas")
    and_txt = (f" A semana de {_dt(sref['andamento']['de'])} está em andamento ({sref['andamento']['dias']} de 7 dias) e fica fora de comparações, previsões e alarmes."
               if sref.get("andamento") else "")
    dm = lambda x: _dt(x)[:5] if x else "—"  # noqa: E731
    linhas = [dict(base=l["base"] + ("" if l["obrig"] else " (recomendada)"), papel=l["papel"], periodo=f"{dm(l['de'])}/{str(l['de'])[2:4]} a {dm(l['ate'])}/{str(l['ate'])[2:4]}" if l["de"] or l["ate"] else "—",
                   situacao=l["situacao"], faltam=l["faltam"] or None, acao=l["acao"] or "Nada a fazer.") for l in p["linhas"]]
    if p["pronto"]:
        exp = B.explica(f"Pronto para operar: {p['mes_nome']}",
                        f"Todas as bases obrigatórias cobrem {p['mes_nome']}, o mês de referência. A semana de referência é a {sem_txt}.{and_txt}",
                        "Com o mesmo período em todas as bases, conversão, ROAS, TACOS, estoque e lucro saem dos mesmos dias em todas as telas.",
                        [f"{l['base']}: {l['acao']}" for l in p["melhora"]][:3] or ["Nada a fazer até o próximo envio."], tone="ok")
    else:
        exp = B.explica(f"Ainda não fecha {p['mes_nome']}",
                        (f"1 base obrigatória não cobre {p['mes_nome']} por inteiro: " if len(p["bloqueia"]) == 1 else
                         f"{len(p['bloqueia'])} bases obrigatórias não cobrem {p['mes_nome']} por inteiro: ")
                        + "; ".join(f"{l['base']} ({l['situacao']})" for l in p["bloqueia"]) + f". A semana de referência é a {sem_txt}.{and_txt}",
                        "Enquanto uma base não cobre o mês, as telas usam só os dias que ela tem e dizem isso ao lado do número. "
                        "Somar ou comparar janelas diferentes daria conversão, ROAS e TACOS errados.",
                        [f"{l['base']}: {l['acao']}" for l in p["bloqueia"]] + [f"{l['base']} (recomendada): {l['acao']}" for l in p["melhora"]][:2], tone="warn")
    return B.section("prontidao", f"Prontidão para operar · referência: {p['mes_nome']}", "Cada base contra o mês fechado e a semana fechada de referência", [
        exp,
        B.table(None, [col("base", "Base"), col("periodo", "Período enviado"), col("situacao", "Situação", "tag"), col("acao", "O que fazer")], linhas, page_size=12, sort=None,
                note="Base por linha (vendas, pedidos, campanhas, produtos por dia) é cortada pela data. Base com o total da janela (publicações, anúncios "
                     "patrocinados, vendas por publicidade) precisa vir do mês exato; 1 dia de diferença é aceito."),
    ])


ORDEM_FREQ = ("Semanal (segunda)", "Semanal", "Mensal", "Quando mudar o catálogo", "Quando mudar custo", "Quando a tabela mudar", "Não precisa mais")
QUANDO = {"Semanal (segunda)": "Toda segunda", "Semanal": "Toda semana", "Mensal": "Todo mês, dias 1 a 3"}


def _cartoes(rows: list[dict]) -> list[dict]:
    """Um cartão por planilha, na ordem da rotina: o texto quebra linha, ao contrário da tabela."""
    out = []
    for r in sorted(rows, key=lambda r: (ORDEM_FREQ.index(r["freq"]) if r["freq"] in ORDEM_FREQ else 99, r["obrig"] != "sim")):
        if r["freq"] == "Não precisa mais":
            continue
        tom = "ok" if r["sit"] == "ok" else ("info" if r["obrig"] != "sim" else "warn")
        quando = QUANDO.get(r["freq"], r["freq"])
        out.append(B.text(f"Onde: {r['onde']}. Período: {r['periodo']}. Para quê: {r['alimenta']}. Situação: {r['sit']} ({r['nota']}).", tom,
                          title=f"{quando} · {r['nome']}"))
    return out


def _dt(s) -> str:
    if not s:
        return "—"
    a, m, d = str(s)[:10].split("-")
    return f"{d}/{m}/{a}"
