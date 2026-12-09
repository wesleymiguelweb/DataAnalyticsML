"""Tabelas de análise do Laboratório: cópias de leitura, com nomes e tipos documentados, dos dados publicados.

O SQL do usuário roda num DuckDB em memória que só tem estas tabelas (ADR 0013). Nada aqui lê nome, documento,
endereço ou rastreio de comprador: o app não os importa. Cada tabela declara grão, fonte e uma descrição por coluna;
o catálogo da tela sai daqui.

Tipos: dinheiro em ``DECIMAL(18,2)`` (vem como texto decimal, sem passar por ``float``), contagens em ``BIGINT``,
razões e percentuais em ``DOUBLE`` (pontos percentuais: ``7.2`` = 7,2%). Valor ausente fica ``NULL``, nunca zero.
Tabelas com data ganham ``semana`` (segunda-feira da semana) e ``mes`` (primeiro dia do mês).
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

import duckdb
import pandas as pd

from backend.app.core.local_db import LocalStore

KIND_SQL = {"date": "DATE", "text": "VARCHAR", "listing": "VARCHAR", "int": "BIGINT", "money": "DECIMAL(18,2)", "ratio": "DOUBLE", "bool": "BOOLEAN"}
WIDE_FROM, WIDE_TO = "0001-01-01", "9999-12-31"  # o recorte global de período das telas não vale aqui


@dataclass(frozen=True)
class Col:
    name: str
    kind: str
    key: str          # chave no dado publicado; "a|b" = primeiro valor presente entre a e b
    desc: str


@dataclass(frozen=True)
class TableSpec:
    name: str
    label: str
    grain: str
    source: str
    description: str
    columns: tuple[Col, ...]
    date_col: str | None = None
    calendar: bool = False   # acrescenta semana e mes a partir de date_col


def _c(name: str, kind: str, key: str, desc: str) -> Col:
    return Col(name, kind, key, desc)


SPECS: tuple[TableSpec, ...] = (
    TableSpec(
        "vendas_itens", "Vendas por item de pedido", "um item de um pedido",
        "Relatório de Vendas (Vendas › Exportar)",
        "Todos os status, inclusive cancelado e devolvido: filtre por status para ter o líquido. Itens de pacote vêm "
        "rateados (rateio_pacote).",
        (
            _c("data", "date", "order_date", "Data da venda."),
            _c("pedido", "text", "order_id", "Número do pedido. Um pedido pode ter vários itens: use COUNT(DISTINCT pedido)."),
            _c("sku", "text", "sku", "SKU do vendedor; pode faltar ou se repetir entre anúncios."),
            _c("anuncio", "text", "listing_id", "Código do anúncio como o relatório de vendas escreve (MLB…)."),
            _c("anuncio_num", "listing", "listing_id", "Número do anúncio sem o prefixo MLB (só dígitos): a chave para cruzar vendas, Ads e desempenho, porque cada relatório escreve o código de um jeito. Vazio se o código não tiver o formato de anúncio."),
            _c("produto", "text", "product_name", "Título no momento da venda (rótulo, nunca chave de junção)."),
            _c("tipo_anuncio", "text", "listing_type", "classic ou premium."),
            _c("status", "text", "status_group", "entregue, em_andamento, cancelada, devolvida, nao_entregue, em_reclamacao."),
            _c("status_original", "text", "order_status_original|order_status", "Status como o Mercado Livre escreve."),
            _c("venda_por_ads", "bool", "ad_sale", "Venda marcada como feita por publicidade."),
            _c("forma_entrega", "text", "delivery", "Forma de entrega."),
            _c("rateio_pacote", "bool", "allocated_from_pack", "Valor repartido entre os produtos de um pacote."),
            _c("quantidade", "int", "quantity", "Unidades do item."),
            _c("valor_linha", "money", "line_amount", "Receita por produtos do item (faturamento bruto)."),
            _c("tarifa_venda", "money", "sale_fee", "Tarifa de venda cobrada."),
            _c("frete", "money", "shipping_cost", "Frete líquido (tarifa de envio menos o que o comprador pagou)."),
            _c("reembolso", "money", "refund_amount", "Reembolso ao comprador."),
            _c("bonus", "money", "bonus_amount", "Bônus do Mercado Livre."),
            _c("repasse_ml", "money", "ml_total", "Coluna Total do relatório de Vendas."),
        ),
        date_col="data", calendar=True,
    ),
    TableSpec(
        "ads_campanha_semana", "Ads por campanha e semana", "uma campanha numa semana",
        "Relatório de campanha (Mercado Ads › Campanhas)",
        "Semana vem da exportação (segunda a domingo; semana curta tem parcial = true). Percentuais de impressão não "
        "se somam nem se tiram em média entre campanhas.",
        (
            _c("semana_inicio", "date", "week_from", "Primeiro dia do período."),
            _c("semana_fim", "date", "week_to", "Último dia do período."),
            _c("dias", "int", "period_days", "Dias do período."),
            _c("parcial", "bool", "partial_week", "Período com menos de 7 dias."),
            _c("campanha", "text", "campaign_name", "Nome da campanha."),
            _c("status", "text", "campaign_status", "Status na exportação."),
            _c("orcamento_diario", "money", "daily_budget", "Orçamento diário configurado."),
            _c("roas_objetivo", "ratio", "roas_target", "ROAS objetivo configurado."),
            _c("impressoes", "int", "impressions", "Impressões."),
            _c("cliques", "int", "clicks", "Cliques."),
            _c("pedidos", "int", "orders", "Pedidos atribuídos (diretos + indiretos)."),
            _c("unidades", "int", "units", "Unidades atribuídas."),
            _c("gasto", "money", "spend", "Investimento em Ads."),
            _c("receita", "money", "revenue", "Receita atribuída a Ads (bruta; não é lucro nem prova de causa)."),
            _c("receita_direta", "money", "direct_revenue", "Receita de vendas diretas."),
            _c("receita_indireta", "money", "indirect_revenue", "Receita de vendas indiretas."),
            _c("pedidos_diretos", "int", "direct_orders", "Pedidos diretos."),
            _c("pedidos_indiretos", "int", "indirect_orders", "Pedidos indiretos."),
            _c("cpc", "ratio", "cpc", "Custo por clique (R$), como o relatório entrega."),
            _c("ctr_pct", "ratio", "ctr_percent", "CTR em pontos percentuais."),
            _c("cvr_pct", "ratio", "cvr_percent", "Conversão em pontos percentuais."),
            _c("acos_pct", "ratio", "acos_percent", "ACOS em pontos percentuais."),
            _c("roas", "ratio", "roas", "Receita atribuída ÷ gasto."),
            _c("perc_impr_ganhas", "ratio", "share_won", "% de impressões ganhas (não aditivo)."),
            _c("perc_perdidas_orcamento", "ratio", "share_lost_budget", "% de impressões perdidas por orçamento (não aditivo)."),
            _c("perc_perdidas_classificacao", "ratio", "share_lost_rank", "% de impressões perdidas por classificação (não aditivo)."),
            _c("perc_topo_busca", "ratio", "share_top_search", "% de impressões ganhas no topo da busca (não aditivo)."),
        ),
        date_col="semana_inicio",
    ),
    TableSpec(
        "ads_campanha_espaco_semana", "Ads por campanha, espaço e semana", "uma campanha num espaço numa semana",
        "Campanhas por espaço (Mercado Ads › Relatórios › Campanhas)",
        "Mesmo grão semanal, aberto por espaço (busca, vitrine…).",
        (
            _c("semana_inicio", "date", "week_from", "Primeiro dia da semana."),
            _c("semana_fim", "date", "week_to", "Último dia da semana."),
            _c("dias", "int", "week_days", "Dias da semana no relatório."),
            _c("parcial", "bool", "partial_week", "Semana incompleta."),
            _c("campanha", "text", "campaign_name", "Nome da campanha."),
            _c("status", "text", "campaign_status", "Status na exportação."),
            _c("espaco", "text", "placement", "Espaço onde o anúncio apareceu."),
            _c("pagina", "text", "page", "Página do espaço."),
            _c("orcamento_diario", "money", "daily_budget", "Orçamento diário."),
            _c("roas_objetivo", "ratio", "roas_target", "ROAS objetivo."),
            _c("impressoes", "int", "impressions", "Impressões."),
            _c("cliques", "int", "clicks", "Cliques."),
            _c("pedidos", "int", "orders", "Pedidos atribuídos."),
            _c("gasto", "money", "spend", "Investimento."),
            _c("receita", "money", "revenue", "Receita atribuída (bruta)."),
        ),
        date_col="semana_inicio",
    ),
    TableSpec(
        "ads_anuncio_periodo", "Ads por anúncio e período", "um anúncio patrocinado num período",
        "Anúncios patrocinados por anúncio (Mercado Ads › Relatórios)",
        "O período inteiro do relatório, sem repartição por dia. Períodos publicados não se sobrepõem.",
        (
            _c("periodo_inicio", "date", "period_start", "Primeiro dia do período."),
            _c("periodo_fim", "date", "period_end", "Último dia do período."),
            _c("campanha", "text", "campaign_name", "Campanha do anúncio."),
            _c("anuncio", "text", "ad_id", "Código do anúncio como o relatório de Ads escreve (MLB…)."),
            _c("anuncio_num", "listing", "ad_id", "Número do anúncio sem o prefixo MLB (só dígitos): a chave para cruzar vendas, Ads e desempenho, porque cada relatório escreve o código de um jeito. Vazio se o código não tiver o formato de anúncio."),
            _c("titulo", "text", "listing_title", "Título do anúncio (rótulo)."),
            _c("impressoes", "int", "impressions", "Impressões."),
            _c("cliques", "int", "clicks", "Cliques."),
            _c("pedidos", "int", "attributed_orders", "Pedidos atribuídos."),
            _c("gasto", "money", "spend", "Investimento."),
            _c("receita", "money", "total_attributed_revenue", "Receita atribuída (direta + indireta)."),
            _c("receita_direta", "money", "direct_attributed_revenue", "Receita de vendas diretas."),
            _c("receita_indireta", "money", "indirect_attributed_revenue", "Receita de vendas indiretas."),
            _c("pedidos_diretos", "int", "direct_attributed_orders", "Pedidos diretos."),
            _c("pedidos_indiretos", "int", "indirect_attributed_orders", "Pedidos indiretos."),
        ),
        date_col="periodo_fim",
    ),
    TableSpec(
        "anuncios_desempenho", "Desempenho por anúncio e período", "um anúncio (e variação) num período",
        "Desempenho das publicações (Métricas › Desempenho das publicações)",
        "Um retrato por período exportado; períodos diferentes ficam lado a lado e não se somam. Vendas brutas vêm "
        "arredondadas ao real pelo Mercado Livre.",
        (
            _c("periodo_inicio", "date", "period_start", "Primeiro dia do período."),
            _c("periodo_fim", "date", "period_end", "Último dia do período."),
            _c("anuncio", "text", "listing_id", "Código do anúncio como o relatório de desempenho escreve (só os números)."),
            _c("anuncio_num", "listing", "listing_id", "Número do anúncio sem o prefixo MLB (só dígitos): a chave para cruzar vendas, Ads e desempenho, porque cada relatório escreve o código de um jeito. Vazio se o código não tiver o formato de anúncio."),
            _c("titulo", "text", "title", "Título (rótulo)."),
            _c("variacao", "text", "variation", "Variação do anúncio."),
            _c("sku", "text", "sku", "SKU."),
            _c("status", "text", "status", "Status do anúncio."),
            _c("ativo", "bool", "active", "Anúncio ativo."),
            _c("qualidade", "text", "quality", "Qualidade do anúncio."),
            _c("experiencia", "text", "experience", "Experiência de compra."),
            _c("visitas_unicas", "int", "visits_unique", "Visitas únicas."),
            _c("vendas", "int", "sales_count", "Quantidade de vendas (contagem do Mercado Livre)."),
            _c("compradores", "int", "buyers", "Compradores únicos."),
            _c("unidades", "int", "units", "Unidades vendidas."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas (arredondadas ao real)."),
            _c("conversao_vendas_pct", "ratio", "conversion_sales_pct", "Visitas em vendas, em pontos percentuais."),
            _c("conversao_compradores_pct", "ratio", "conversion_buyers_pct", "Visitas em compradores, em pontos percentuais."),
            _c("participacao_pct", "ratio", "share_pct", "Participação nas vendas, em pontos percentuais."),
            _c("opinioes_total", "int", "reviews_total", "Total de opiniões."),
            _c("opinioes_boas", "int", "reviews_good", "Opiniões boas."),
            _c("opinioes_ruins", "int", "reviews_bad", "Opiniões ruins."),
        ),
        date_col="periodo_fim",
    ),
    TableSpec(
        "conta_dia", "Visitas e vendas da conta por dia", "um dia",
        "Desempenho dos produtos, por dia (Métricas › Exportar)",
        "O dia da exportação vem incompleto (parcial = true).",
        (
            _c("data", "date", "period_date", "Dia."),
            _c("parcial", "bool", "partial", "Dia da exportação, ainda incompleto."),
            _c("visitas_unicas", "int", "visits_unique", "Visitas únicas."),
            _c("visitas_total", "int", "visits_total", "Total de visitas."),
            _c("curtidas", "int", "likes", "Curtidas."),
            _c("visitantes_intencao", "int", "intent_visitors", "Visitantes com intenção de compra."),
            _c("unidades_intencao", "int", "intent_units", "Unidades com intenção de compra."),
            _c("qtd_intencao", "int", "intent_count", "Quantidade de intenções de compra."),
            _c("valor_intencao", "money", "intent_value", "Valor bruto das intenções de compra."),
            _c("vendas", "int", "sales_count", "Quantidade de vendas (contagem do Mercado Livre)."),
            _c("compradores", "int", "buyers", "Compradores únicos."),
            _c("unidades", "int", "units", "Unidades vendidas."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas do dia."),
        ),
        date_col="data", calendar=True,
    ),
    TableSpec(
        "conta_mes", "Visitas e vendas da conta por mês", "um mês",
        "Desempenho dos produtos, por mês (Métricas › Exportar)",
        "Sem unidades nem vendas brutas: o relatório mensal não as traz (ficam NULL).",
        (
            _c("mes", "date", "period_date", "Primeiro dia do mês."),
            _c("parcial", "bool", "partial", "Mês que contém o dia da exportação."),
            _c("visitas_unicas", "int", "visits_unique", "Visitas únicas."),
            _c("visitas_total", "int", "visits_total", "Total de visitas."),
            _c("curtidas", "int", "likes", "Curtidas."),
            _c("visitantes_intencao", "int", "intent_visitors", "Visitantes com intenção de compra."),
            _c("qtd_intencao", "int", "intent_count", "Quantidade de intenções de compra."),
            _c("vendas", "int", "sales_count", "Quantidade de vendas (contagem do Mercado Livre)."),
            _c("compradores", "int", "buyers", "Compradores únicos."),
        ),
        date_col="mes",
    ),
    TableSpec(
        "negocio_mes", "Evolução do negócio por mês", "um mês",
        "Evolução do negócio (Métricas › Evolução do negócio)",
        "Compradores novos × recorrentes, recompra, visitas, vendas e conversão do mês. Valor por comprador = "
        "vendas_brutas ÷ compradores_unicos.",
        (
            _c("mes", "date", "period_date", "Primeiro dia do mês."),
            _c("parcial", "bool", "partial", "Mês incompleto no período do relatório."),
            _c("visitas", "int", "visits", "Visitas únicas."),
            _c("compradores_unicos", "int", "unique_buyers", "Compradores únicos no mês."),
            _c("compradores_novos", "int", "new_buyers", "Compradores sem compra nos 12 meses anteriores."),
            _c("compradores_recorrentes", "int", "existing_buyers", "Compradores que já tinham comprado e voltaram."),
            _c("recompra_pct", "ratio", "repurchase_pct", "Recorrentes ÷ únicos, recalculado (o arquivo arredonda a 2 casas)."),
            _c("vendas", "int", "sales_count", "Quantidade de vendas."),
            _c("unidades", "int", "units", "Unidades vendidas."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas."),
            _c("conversao_pct", "ratio", "conversion_pct", "Vendas ÷ visitas, em pontos percentuais."),
            _c("ticket_medio", "money", "avg_ticket", "Valor médio por venda."),
            _c("preco_medio_unidade", "money", "avg_unit_price", "Preço médio por unidade."),
            _c("cancelamentos_qtd", "int", "canceled_count", "Vendas canceladas."),
            _c("cancelamentos_valor", "money", "canceled_value", "Valor cancelado."),
            _c("devolucoes_qtd", "int", "returned_count", "Vendas devolvidas."),
            _c("devolucoes_valor", "money", "returned_value", "Valor devolvido."),
        ),
        date_col="mes",
    ),
    TableSpec(
        "negocio_faixa_preco", "Vendas por faixa de preço", "uma faixa de preço no período do relatório",
        "Evolução do negócio › Vendas por faixa de preço",
        "Compradores por faixa somam mais que os compradores únicos (o mesmo comprador compra em várias faixas): "
        "não use a soma como total.",
        (
            _c("periodo_inicio", "date", "period_start", "Primeiro dia do período."),
            _c("periodo_fim", "date", "period_end", "Último dia do período."),
            _c("faixa", "text", "band", "Faixa de preço, como o Mercado Livre escreve."),
            _c("compradores", "int", "buyers", "Compradores únicos na faixa."),
            _c("compradores_pct", "ratio", "buyers_pct", "% de compradores, em pontos percentuais."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas da faixa."),
            _c("conversao_pct", "ratio", "conversion_pct", "Conversão da faixa, em pontos percentuais."),
        ),
        date_col="periodo_fim",
    ),
    TableSpec(
        "negocio_tipo_comprador", "Vendas por tipo de comprador", "um tipo de comprador no período do relatório",
        "Evolução do negócio › Vendas por tipo de comprador",
        "Novos × frequentes no período todo.",
        (
            _c("periodo_inicio", "date", "period_start", "Primeiro dia do período."),
            _c("periodo_fim", "date", "period_end", "Último dia do período."),
            _c("tipo", "text", "buyer_type", "Novos ou Frequentes."),
            _c("compradores", "int", "buyers", "Compradores."),
            _c("compradores_pct", "ratio", "buyers_pct", "% de compradores, em pontos percentuais."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas."),
            _c("participacao_vendas_pct", "ratio", "sales_share_pct", "Participação nas vendas, em pontos percentuais."),
            _c("conversao_pct", "ratio", "conversion_pct", "Conversão do tipo, em pontos percentuais."),
        ),
        date_col="periodo_fim",
    ),
)
SPEC_BY_NAME = {s.name: s for s in SPECS}
TABLE_NAMES = tuple(s.name for s in SPECS)


def _pick(row: Mapping[str, Any], key: str) -> Any:
    for name in key.split("|"):
        value = row.get(name)
        if value not in (None, ""):
            return value
    return None


def _decimal(value: Any) -> Decimal | None:
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        parsed = Decimal(str(value).strip())
    except InvalidOperation:
        return None
    return parsed if parsed.is_finite() else None


# Código de anúncio como cada relatório escreve (MLB5892761182, MLBU3852485795 ou só 5892761182). Só o que tem esse
# formato vira número: texto qualquer fica sem chave em vez de casar por acaso (nada de "SKU-12" virar 12).
LISTING_ID = re.compile(r"^\s*(?:MLB[A-Z]?)?[-\s]*(\d{6,})\s*$", re.IGNORECASE)


def _convert(kind: str, value: Any) -> Any:
    if value is None or value == "":
        return None
    if kind == "text":
        return str(value)
    if kind == "listing":
        match = LISTING_ID.match(str(value))
        return match.group(1) if match else None
    if kind == "date":
        text = str(value)[:10]
        try:
            return date.fromisoformat(text).isoformat()
        except ValueError:
            return None
    if kind == "bool":
        if isinstance(value, bool):
            return value
        text = str(value).strip().lower()
        return True if text in ("true", "1", "sim", "yes") else False if text in ("false", "0", "nao", "não", "no") else None
    number = _decimal(value)
    if number is None:
        return None
    if kind == "money":
        return str(number)
    if kind == "int":
        return int(number)
    return float(number)


def _frame(spec: TableSpec, rows: list[dict[str, Any]]) -> pd.DataFrame:
    data = {col.name: [_convert(col.kind, _pick(row, col.key)) for row in rows] for col in spec.columns}
    return pd.DataFrame({name: pd.Series(values, dtype="object") for name, values in data.items()})


def create_table(connection: duckdb.DuckDBPyConnection, spec: TableSpec, rows: list[dict[str, Any]]) -> None:
    casts = ", ".join(f'CAST("{c.name}" AS {KIND_SQL[c.kind]}) AS "{c.name}"' for c in spec.columns)
    extra = ""
    if spec.calendar and spec.date_col:
        extra = (f', CAST(date_trunc(\'week\', "{spec.date_col}") AS DATE) AS "semana", '
                 f'CAST(date_trunc(\'month\', "{spec.date_col}") AS DATE) AS "mes"')
    connection.register("_origem", _frame(spec, rows))
    try:
        connection.execute(f'CREATE TABLE "{spec.name}" AS SELECT *{extra} FROM (SELECT {casts} FROM _origem)')
    finally:
        connection.unregister("_origem")


def table_columns(spec: TableSpec) -> list[Col]:
    columns = list(spec.columns)
    if spec.calendar:
        columns += [
            Col("semana", "date", "", f"Segunda-feira da semana de {spec.date_col}."),
            Col("mes", "date", "", f"Primeiro dia do mês de {spec.date_col}."),
        ]
    return columns


def build_connection(tables: Mapping[str, list[dict[str, Any]]]) -> duckdb.DuckDBPyConnection:
    """Banco em memória só com as tabelas de análise, sem acesso a arquivo e com a configuração travada."""
    connection = duckdb.connect(":memory:")
    connection.execute("SET memory_limit='1GB'")
    connection.execute("SET temp_directory=''")  # sem transbordo em disco: estourar a memória vira erro, nunca arquivo na pasta do app
    connection.execute("SET threads=2")
    for spec in SPECS:
        create_table(connection, spec, list(tables.get(spec.name, [])))
    for setting in ("enable_external_access=false", "autoinstall_known_extensions=false",
                    "autoload_known_extensions=false", "python_enable_replacements=false", "lock_configuration=true"):
        connection.execute(f"SET {setting}")
    return connection


def load_rows(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, list[dict[str, Any]]]:
    """Lê do banco publicado, no escopo de workspace e perfil, a versão mais recente de cada fato."""
    tables: dict[str, list[dict[str, Any]]] = {}
    tables["vendas_itens"] = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=WIDE_FROM, date_to=WIDE_TO)
    tables["ads_campanha_semana"] = store.list_campaign_summary_weeks(workspace_id, profile_id)
    tables["ads_campanha_espaco_semana"] = store.list_campaign_weeks(workspace_id, profile_id, None, WIDE_TO)
    tables["ads_anuncio_periodo"] = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad")
    listing: list[dict[str, Any]] = []
    for period in store.list_listing_performance_periods(workspace_id, profile_id):
        listing += store.list_listing_performance(workspace_id, profile_id, period["period_start"], period["period_end"])
    tables["anuncios_desempenho"] = listing
    tables["conta_dia"] = store.list_traffic(workspace_id, profile_id, "day", WIDE_FROM, WIDE_TO)
    tables["conta_mes"] = store.list_traffic(workspace_id, profile_id, "month", WIDE_FROM, WIDE_TO)
    tables["negocio_mes"] = store.list_business(workspace_id, profile_id, "month")
    tables["negocio_faixa_preco"] = store.list_business(workspace_id, profile_id, "price_band")
    tables["negocio_tipo_comprador"] = store.list_business(workspace_id, profile_id, "buyer_type")
    return tables
