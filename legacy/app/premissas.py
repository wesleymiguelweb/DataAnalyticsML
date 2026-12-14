"""Premissas internas do negócio: o que os relatórios do Mercado Livre não trazem.

Cada premissa tem um valor e uma fonte:
- informado: o analista preencheu;
- medido: calculado dos próprios relatórios (ex.: TACOS);
- calculado: derivado de outras premissas (ex.: margem pelos componentes);
- padrão: valor de partida declarado, usado só onde não muda conclusão de lucro;
- ausente: não há valor; as análises que dependem dele mostram só receita ou avisam.
Nenhuma análise de lucro usa valor inventado sem dizer qual é.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

MARCAS = ["Toyng", "Silver", "Opeco", "Rofer", "Carson", "Aiká", "Rafimex", "Sem marca"]
INCR_PADRAO = 0.70   # parte da venda atribuída ao Ads que é nova, sem teste de pausa; 100% (o que o ML conta) é o caso mais otimista
INCR_FAIXA = 0.20    # faixa de incerteza em torno do valor usado: 50% a 90% no padrão

GROUPS = [
    ("margem", "Margem e custos", "Define lucro, ROAS de equilíbrio e quanto desconto cabe em promoção."),
    ("ads", "Publicidade", "Como ler o retorno de Ads e o limite de gasto."),
    ("semanal", "Rotina semanal de Ads", "Limiares das regras de ajuste semanal."),
    ("promo", "Central de promoções", "Piso de margem e reservas usados para calcular o desconto suportado."),
    ("tabela", "Tabela de preço e custos do Mercado Livre", "O que a tabela do fornecedor não traz e o equilíbrio de Ads precisa. Os valores padrão são provisórios: troque pelos da sua conta."),
    ("canais", "Estoque e outros canais", "Como ler o relatório do ERP (estoque e vendas de todos os canais)."),
    ("metas", "Metas da conta", "Alvos usados no plano e no simulador."),
    ("conferencia", "Conferência com o painel do Mercado Ads", "Copie do painel de Publicidade os totais de um período para o app conferir se o relatório exportado está completo."),
]

# kind: pct (0–100), brl, x (multiplicador), int, select, date (AAAA-MM-DD)
FIELDS: list[dict[str, Any]] = [
    dict(key="margem_modo", group="margem", kind="select", label="Como informar a margem", default="direta",
         options=[["direta", "Margem de contribuição direta (%)"], ["componentes", "Calcular pelos componentes de custo"]],
         help="Direta: você já sabe a margem média. Componentes: o app calcula com custo, comissão, imposto e frete.",
         affects=["todas as análises de lucro"]),
    dict(key="margem_contrib", group="margem", kind="pct", label="Margem de contribuição média", default=None,
         help="Preço menos custo do produto, comissão, imposto, frete e embalagem, em % do preço. Antes de Ads.",
         affects=["Ads semanal", "Promoções", "Prescritiva", "Diagnóstica", "Descritiva"], when="direta"),
    dict(key="custo_produto_pct", group="margem", kind="pct", label="Custo do produto (% do preço)", default=None,
         help="CMV médio sobre o preço de venda.", affects=["margem calculada"], when="componentes"),
    dict(key="comissao_pct", group="margem", kind="pct", label="Tarifa de venda do Mercado Livre (% do preço)", default=None,
         help="Média ponderada entre clássico e premium nas suas categorias.", affects=["margem calculada", "desconto suportado"]),
    dict(key="imposto_pct", group="margem", kind="pct", label="Impostos sobre a venda (% do preço)", default=13.0,
         help="Alíquota efetiva. Padrão 13%, informado pelo usuário; ajuste se a alíquota real for outra.", affects=["margem calculada", "desconto suportado"]),
    dict(key="outros_var_pct", group="margem", kind="pct", label="Outros custos variáveis (% do preço)", default=None,
         help="Devoluções, antecipação, cartão, perdas.", affects=["margem calculada", "desconto suportado"]),
    dict(key="frete_unit", group="margem", kind="brl", label="Frete pago por venda (R$)", default=None,
         help="Custo médio de envio que fica com você.", affects=["margem calculada", "desconto suportado"], when="componentes"),
    dict(key="custo_flex_unit", group="margem", kind="brl", label="Custo da sua entrega no Flex (R$ por venda)", default=None,
         help="Motoboy ou entrega própria. Sem ele, o bônus do Flex que vem nas vendas do ML é tratado como igual a esse custo, sem virar lucro.",
         affects=["margem calculada"]),
    dict(key="custo_fixo_unit", group="margem", kind="brl", label="Custo fixo por venda (R$)", default=None,
         help="Embalagem, etiqueta, manuseio, tarifa fixa por unidade.", affects=["margem calculada", "desconto suportado"], when="componentes"),
    dict(key="incrementalidade_pct", group="ads", kind="pct", label="Incrementalidade das vendas de Ads", default=INCR_PADRAO * 100,
         default_label=f"{INCR_PADRAO:.0%} (faixa de {INCR_PADRAO - INCR_FAIXA:.0%} a {INCR_PADRAO + INCR_FAIXA:.0%}). O Mercado Livre conta toda venda atribuída "
                       "como efeito do anúncio (100%), o que é otimista: de agosto para setembro de 2026 a receita atribuída triplicou e o faturamento "
                       "da conta não subiu.",
         help="Parte das vendas atribuídas que não aconteceria sem o anúncio. Só um teste de pausa mede isso: pausar o Ads de 10 a 20 produtos "
              "com muita venda orgânica por 2 semanas e comparar com produtos parecidos que continuam com Ads. Com o valor medido, informe aqui.",
         affects=["ROAS de equilíbrio", "Ads semanal", "Prescritiva"]),
    dict(key="ads_aporte_pct", group="ads", kind="pct", label="Aporte da publicidade nas vendas dos anúncios divulgados", default=None,
         help="Mercado Ads › Aporte para publicidade: quanto das vendas dos anúncios que estão em campanha veio de Ads (diretas + indiretas). "
              "Se vazio, usa a participação de Ads na receita da conta toda, que é menor.", affects=["Precificação"]),
    dict(key="tacos_max_pct", group="ads", kind="pct", label="TACOS máximo aceito", default=None,
         help="Investimento em Ads sobre a receita total da conta. Limite de política comercial.", affects=["Ads semanal", "Cruzamento"]),
    dict(key="semanal_gasto_min", group="semanal", kind="brl", label="Gasto mínimo na semana para decidir (R$)", default=50.0,
         default_label="R$ 50", help="Abaixo disso a campanha fica em “manter: pouco dado”.", affects=["Ads semanal"]),
    dict(key="semanal_cliques_min", group="semanal", kind="int", label="Cliques mínimos na semana para decidir", default=30.0,
         default_label="30", help="Abaixo disso a taxa de conversão é ruído.", affects=["Ads semanal"]),
    dict(key="semanal_passo_orc_pct", group="semanal", kind="pct", label="Passo de mudança de orçamento", default=20.0,
         default_label="20%", help="Quanto subir ou descer o orçamento diário por rodada.", affects=["Ads semanal"]),
    dict(key="semanal_passo_roas_pct", group="semanal", kind="pct", label="Passo de mudança do ROAS objetivo", default=10.0,
         default_label="10%", help="Quanto mexer no ROAS objetivo por rodada. Passos grandes reiniciam o aprendizado.", affects=["Ads semanal"]),
    dict(key="semanal_uso_alto_pct", group="semanal", kind="pct", label="Uso do orçamento que indica limite de verba", default=90.0,
         default_label="90%", help="Acima disso a campanha está limitada por orçamento.", affects=["Ads semanal"]),
    dict(key="promo_margem_min_pct", group="promo", kind="pct", label="Margem mínima depois do desconto", default=10.0,
         default_label="10%: piso de partida. Ajuste à sua política; 0% significa aceitar vender sem lucro.",
         help="O desconto suportado é o maior que ainda deixa esta margem por venda.", affects=["Promoções"]),
    dict(key="promo_ads_pct", group="promo", kind="pct", label="Reserva para Ads na venda promocional (% do preço)", default=None,
         help="Parte do preço que continua indo para publicidade. Se vazio, usa o TACOS medido.", affects=["Promoções"]),
    dict(key="promo_desc_max_pct", group="promo", kind="pct", label="Desconto máximo por política", default=None,
         help="Teto de desconto, mesmo que a margem permita mais.", affects=["Promoções"]),
    dict(key="promo_part_ml_pct", group="promo", kind="pct", label="Participação do Mercado Livre no desconto", default=0.0,
         default_label="0%", help="Parte do desconto bancada pelo Mercado Livre em campanhas com co-participação.", affects=["Promoções (simulação)"]),
    dict(key="tp_tipo_padrao", group="tabela", kind="select", label="Tipo de anúncio padrão", default="premium",
         default_label="Premium: valor provisório; informe o tipo mais usado nos itens da tabela.",
         options=[["premium", "Premium"], ["classico", "Clássico"]],
         help="Define qual comissão entra no equilíbrio quando o item não tem tipo próprio.", affects=["Custo por código"]),
    dict(key="tp_comissao_classico_pct", group="tabela", kind="pct", label="Comissão do Mercado Livre, Clássico (% do preço final)", default=11.5,
         default_label="11,5%: cobrado nos dois anúncios do print de 03/12 (R$ 2,71 sobre R$ 23,53). Confirme na sua categoria.",
         help="Incide sobre o preço final do anúncio (S + acréscimo do canal).", affects=["Custo por código"]),
    dict(key="tp_comissao_premium_pct", group="tabela", kind="pct", label="Comissão do Mercado Livre, Premium (% do preço final)", default=16.5,
         default_label="16,5%: cobrado no anúncio Premium do print de 03/12 (R$ 3,31 sobre R$ 20,08). Confirme na sua categoria.",
         help="Incide sobre o preço final do anúncio (S + acréscimo do canal).", affects=["Custo por código"]),
    dict(key="tp_custo_ml_unit", group="tabela", kind="brl", label="Frete e custo fixo do Mercado Livre por venda (R$)", default=7.15,
         default_label="R$ 7,15: total cobrado pelo ML por venda nos dois anúncios do print de 03/12, sem taxa fixa separada. Média de 2 itens; com lançamentos de fretes, o app usa a média do período.",
         help="O que o ML cobra por unidade além da comissão. Preencha o valor do simulador do ML para o seu item.", affects=["Custo por código"]),
    dict(key="tp_outros_unit", group="tabela", kind="brl", label="Outros custos por venda (R$)", default=0.0, default_label="R$ 0: nada além do que a tabela e o ML já cobram.",
         help="Qualquer custo por unidade que não está na tabela nem no Mercado Livre.", affects=["Custo por código"]),
    dict(key="tp_provisao", group="tabela", kind="select", label="A tabela já provisiona o Mercado Livre?", default="sim",
         default_label="Sim: provisório. A tabela reserva marketplaces (17%) e frete (2%) sobre S; esse dinheiro volta ao equilíbrio de Ads.",
         options=[["sim", "Sim: a reserva de marketplaces e frete da tabela paga o ML"], ["nao", "Não: o repasse de R$ 12 é a única verba para o ML"]],
         help="É a premissa que mais mexe no equilíbrio. Com “não”, o equilíbrio cai pelo valor da reserva.", affects=["Custo por código"]),
    dict(key="tp_parcela_pct", group="tabela", kind="pct", label="Parcela do equilíbrio que Ads pode gastar (objetivo)", default=50.0,
         default_label="50%: folga de partida contra erro de estimativa. Ajuste à sua tolerância.",
         help="O objetivo de Ads por venda é essa parcela do equilíbrio; entre o objetivo e o equilíbrio a venda ainda empata.", affects=["Custo por código"]),
    dict(key="tp_conv_min_pct", group="tabela", kind="pct", label="Conversão mínima de referência (para CPC e teste)", default=3.0,
         default_label="3%: piso conservador para um anúncio de preço baixo.",
         help="Define o CPC máximo (equilíbrio × conversão) e quantos cliques um teste justo precisa (95% de confiança de ver ao menos uma venda).", affects=["Custo por código"]),
    dict(key="tp_ads_venda_unit", group="tabela", kind="brl", label="Custo de Ads por venda esperado (R$)", default=None,
         help="Se vazio, o app mede nas campanhas cujo ticket cai na faixa de preços da tabela.", affects=["Custo por código"]),
    dict(key="tp_faixa_div_pct", group="tabela", kind="pct", label="Diferença de preço que vira alerta (anúncio × tabela)", default=15.0,
         default_label="15%: o anúncio vende por preço médio mais de 15% distante do preço final da tabela.",
         help="Compara o preço médio realizado do anúncio ligado com o preço final da tabela.", affects=["Custo por código"]),
    dict(key="canais_periodo_dias", group="canais", kind="int", label="Período coberto pelo relatório do ERP (dias)", default=None,
         help="O relatório de mais vendidos não traz datas. Se vazio, o app usa o período do relatório longo de publicações.", affects=["Oportunidades"]),
    dict(key="canais_inclui_ml", group="canais", kind="select", label="As vendas do ERP incluem o Mercado Livre?", default="sim",
         options=[["sim", "Sim: o ERP soma todos os canais"], ["nao", "Não: só os outros canais"]],
         help="Define se “outros canais” = ERP − Mercado Livre, ou o próprio ERP.", affects=["Oportunidades"]),
    dict(key="cobertura_min_dias", group="canais", kind="int", label="Cobertura mínima de estoque para escalar (dias)", default=30.0, default_label="30 dias",
         help="Só recomenda acelerar venda (Ads, promoção) se o estoque cobre ao menos isso no ritmo atual.", affects=["Oportunidades"]),
    dict(key="cobertura_alerta_dias", group="canais", kind="int", label="Cobertura que indica estoque curto (dias)", default=15.0, default_label="15 dias",
         help="Abaixo disso: não acelerar e não promover; repor.", affects=["Oportunidades"]),
    dict(key="cobertura_excesso_dias", group="canais", kind="int", label="Cobertura que indica estoque parado (dias)", default=120.0, default_label="120 dias",
         help="Acima disso o produto é candidato a girar estoque com promoção.", affects=["Oportunidades", "Promoções"]),
    dict(key="painel_de", group="conferencia", kind="date", label="Período do painel: início", default=None,
         help="Data inicial escolhida no painel do Mercado Ads.", affects=["Auditoria", "Ads semanal"]),
    dict(key="painel_ate", group="conferencia", kind="date", label="Período do painel: fim", default=None,
         help="Data final escolhida no painel do Mercado Ads.", affects=["Auditoria", "Ads semanal"]),
    dict(key="painel_inv", group="conferencia", kind="brl", label="Investimento mostrado no painel (R$)", default=None,
         help="Campo “Investimento” do painel no período acima.", affects=["Auditoria", "Ads semanal"]),
    dict(key="painel_rec", group="conferencia", kind="brl", label="Receita mostrada no painel (R$)", default=None,
         help="Campo “Receita” do painel no período acima.", affects=["Auditoria", "Ads semanal"]),
    dict(key="custo_fixo_mes", group="metas", kind="brl", label="Custos fixos do mês (R$)", default=None,
         help="Aluguel, equipe, sistemas, contador: o que se paga vendendo ou não. Entra só no Resultado, para o ponto de equilíbrio.",
         affects=["Resultado"]),
    dict(key="meta_receita_mes", group="metas", kind="brl", label="Meta de vendas brutas por mês (R$)", default=None,
         help="Usada no simulador, no plano e no Controle do período (projeção de fechamento).", affects=["Prescritiva", "Controle do período"]),
    dict(key="orcamento_ads_mes", group="metas", kind="brl", label="Orçamento de Ads do mês (R$)", default=None,
         help="Quanto você decidiu investir em Ads no mês. O Controle compara o gasto acumulado com o pró-rata e com a projeção.",
         affects=["Controle do período"]),
    dict(key="margem_minima_pct", group="metas", kind="pct", label="Margem mínima depois do Ads (% da venda)", default=None,
         help="A margem que você não aceita perder depois de pagar Ads. Com a margem antes do Ads, define o teto de TACOS: teto = margem antes do Ads − esta margem.",
         affects=["Controle do período"]),
    dict(key="controle_folga_pct", group="metas", kind="pct", label="Folga antes de alertar gasto de Ads (%)", default=10.0,
         default_label="10%: alerta quando o gasto passa 10% do pró-rata",
         help="Tolerância sobre o pró-rata do orçamento antes de o Controle marcar o gasto como acima do ritmo.",
         affects=["Controle do período"]),
]
BY_KEY = {f["key"]: f for f in FIELDS}


def _f(v: Any) -> float | None:
    if v is None or v == "":
        return None
    try:
        x = float(str(v).replace(",", "."))
    except ValueError:
        return None
    return x if x == x else None


@dataclass
class Premissas:
    values: dict[str, Any]
    fonte: dict[str, str]
    margem: float | None  # fração, antes de Ads
    margem_fonte: str
    margem_nota: str
    marcas: dict[str, float] = field(default_factory=dict)  # fração por marca, só as informadas
    avisos: list[str] = field(default_factory=list)
    medidas: dict[str, float | None] = field(default_factory=dict)

    # atalhos
    def pct(self, k: str, default: float = 0.0) -> float:
        v = self.values.get(k)
        return (v / 100) if v is not None else default

    def num(self, k: str, default: float = 0.0) -> float:
        v = self.values.get(k)
        return float(v) if v is not None else default

    @property
    def incr(self) -> float:
        return min(1.0, max(0.05, self.pct("incrementalidade_pct", INCR_PADRAO)))

    @property
    def incr_faixa(self) -> tuple[float, float]:
        """(pessimista, otimista): ± INCR_FAIXA em torno da incrementalidade usada, dentro de 5% e 100%. Decisão que muda dentro da faixa
        depende de quanto da venda atribuída é nova e fica em observação."""
        i = self.incr
        return max(0.05, i - INCR_FAIXA), min(1.0, i + INCR_FAIXA)

    @property
    def var_pct(self) -> float:
        """Custos variáveis conhecidos, em fração do preço (sem o custo do produto)."""
        return self.pct("comissao_pct") + self.pct("imposto_pct") + self.pct("outros_var_pct")

    def margem_marca(self, marca: str) -> float | None:
        return self.marcas.get(marca, self.margem)

    def item(self, preco: float | None, marca: str, custo_row: dict | None = None) -> dict:
        """Margem e estrutura de custo de um anúncio. K = custo fixo por unidade em R$; v0 = custos variáveis em fração."""
        v0 = self.var_pct
        P = preco or 0.0
        out = dict(m=None, K=None, v0=v0, fonte="ausente")
        if P <= 0:
            out["fonte"] = "sem preço"
            return out
        fixos = self.num("frete_unit") + self.num("custo_fixo_unit")
        if custo_row and custo_row.get("margem") is not None:
            m = float(custo_row["margem"])
            out.update(m=m, K=max(0.0, P * (1 - m - v0)), fonte="arquivo de custos (margem)")
        elif custo_row and custo_row.get("custo") is not None:
            K = float(custo_row["custo"]) + fixos
            out.update(m=1 - v0 - K / P, K=K, fonte="arquivo de custos (custo)")
        elif marca in self.marcas:
            m = self.marcas[marca]
            out.update(m=m, K=max(0.0, P * (1 - m - v0)), fonte=f"margem da marca {marca}")
        elif self.values.get("margem_modo") == "componentes" and self.values.get("custo_produto_pct") is not None:
            K = P * self.pct("custo_produto_pct") + fixos
            out.update(m=1 - v0 - K / P, K=K, fonte="componentes de custo")
        elif self.margem is not None:
            out.update(m=self.margem, K=max(0.0, P * (1 - self.margem - v0)), fonte="margem média")
        return out


def resolve(saved: dict[str, Any], medidas: dict[str, float | None]) -> Premissas:
    values, fonte, avisos = {}, {}, []
    for f in FIELDS:
        k = f["key"]
        raw = saved.get(k)
        if f["kind"] == "select":
            v = raw if raw in [o[0] for o in f["options"]] else f["default"]
            values[k], fonte[k] = v, ("informado" if raw else "padrão")
            continue
        if f["kind"] == "date":
            ok = isinstance(raw, str) and re.match(r"^\d{4}-\d{2}-\d{2}$", raw)
            if raw and not ok:
                avisos.append(f"{f['label']}: data inválida, use AAAA-MM-DD.")
            values[k], fonte[k] = (raw, "informado") if ok else (None, "ausente")
            continue
        v = _f(raw)
        if v is not None:
            if f["kind"] == "pct" and not (0 <= v <= 100):
                avisos.append(f"{f['label']}: {v} está fora de 0 a 100 e foi ignorado.")
                v = None
            elif f["kind"] in ("brl", "int") and v < 0:
                avisos.append(f"{f['label']}: valor negativo ignorado.")
                v = None
        if v is not None:
            values[k], fonte[k] = v, "informado"
        elif k == "promo_ads_pct" and medidas.get("tacos") is not None:
            values[k], fonte[k] = round(medidas["tacos"] * 100, 2), "medido"
        elif f["default"] is not None:
            values[k], fonte[k] = f["default"], "padrão"
        else:
            values[k], fonte[k] = None, "ausente"

    modo = values["margem_modo"]
    margem, mf, nota = None, "ausente", "Sem margem: as análises mostram receita e retorno, mas não lucro."
    ticket = medidas.get("ticket")
    if modo == "direta" and values["margem_contrib"] is not None:
        margem, mf, nota = values["margem_contrib"] / 100, "informado", "Margem média informada."
    elif modo == "componentes":
        if values["custo_produto_pct"] is None:
            nota = "Modo componentes sem custo do produto: não dá para calcular a margem."
        else:
            faltam = [BY_KEY[k]["label"] for k in ("comissao_pct", "imposto_pct") if values[k] is None]
            fix = (values["frete_unit"] or 0) + (values["custo_fixo_unit"] or 0)
            var = sum((values[k] or 0) for k in ("custo_produto_pct", "comissao_pct", "imposto_pct", "outros_var_pct")) / 100
            if fix and not ticket:
                nota = "Há custo fixo por venda, mas não há ticket médio medido para convertê-lo em %."
            else:
                margem = 1 - var - (fix / ticket if fix else 0)
                mf = "calculado"
                nota = (f"Margem = 100% − custos variáveis ({var:.1%}) − custos por venda ÷ ticket médio"
                        + (f" de R$ {ticket:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".") if fix else "") + ".")
                if faltam:
                    avisos.append("Margem calculada sem " + " e ".join(faltam).lower() + ": está superestimada.")
    if margem is not None and margem <= 0:
        avisos.append("A margem resultante é zero ou negativa: confira os valores.")
    marcas = {}
    for b, v in (saved.get("marcas") or {}).items():
        x = _f(v)
        if x is not None and 0 < x <= 100:
            marcas[b] = x / 100
    values["marcas"] = {b: m * 100 for b, m in marcas.items()}
    fonte["margem_contrib_efetiva"] = mf
    return Premissas(values=values, fonte=fonte, margem=margem, margem_fonte=mf, margem_nota=nota, marcas=marcas, avisos=avisos, medidas=medidas)


def schema(p: Premissas) -> dict:
    """Formulário para o frontend: campos, valores salvos, valor efetivo e fonte."""
    fields = []
    for f in FIELDS:
        fields.append(dict(key=f["key"], group=f["group"], kind=f["kind"], label=f["label"], help=f.get("help"), options=f.get("options"),
                           default=f["default"], default_label=f.get("default_label"), when=f.get("when"), affects=f["affects"],
                           value=p.values.get(f["key"]), fonte=p.fonte.get(f["key"])))
    return dict(groups=[dict(id=g, label=l, help=h) for g, l, h in GROUPS], fields=fields, marcas=MARCAS, marcas_valores=p.values.get("marcas", {}),
                margem=p.margem, margem_fonte=p.margem_fonte, margem_nota=p.margem_nota, avisos=p.avisos,
                medidas={k: v for k, v in p.medidas.items() if v is not None})
