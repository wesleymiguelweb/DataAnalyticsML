"""Dimensões conformadas do Laboratório: calendário, anúncio e campanha, derivadas das tabelas de fatos.

Modelo dimensional em constelação de fatos (Aula 12 em ``docs/references/icd-bi-guide.md``): cada tabela de fato fica
no grão do relatório de origem e as dimensões descrevem o contexto que elas compartilham — o dia (``dim_data``), o
anúncio (``dim_anuncio``) e a campanha (``dim_campanha``). As dimensões são remontadas a cada versão dos dados
publicados, a partir das mesmas colunas convertidas que alimentam os fatos: nada é digitado nem inventado.

Regras:

* Chave única por dimensão. Linha de fato sem chave reconhecida não cria membro; a consulta pronta
  ``modelo_linhas_sem_anuncio`` mostra quantas são.
* Atributo descritivo é o "último visto" (tipo 1): a dimensão não guarda histórico de título, SKU ou campanha. Para a
  evolução no tempo, use a coluna do próprio fato.
* Empate de data se resolve por regra fixa (prioridade da fonte, depois ordem alfabética): a mesma base gera sempre a
  mesma dimensão, em qualquer ordem de linhas.
* Presença numa fonte (``em_vendas``…) descreve o que foi importado. Ausência não prova que o anúncio não vendeu ou não
  teve Ads: pode ser período fora da exportação.

Entrada: ``{tabela_de_fato: {coluna: [valores]}}`` já com os nomes e tipos do Laboratório (datas em ISO, dinheiro em
texto decimal). Saída: ``{dimensão: [linha, ...]}`` com os nomes das colunas da dimensão.
"""

from __future__ import annotations

import calendar
from collections.abc import Iterator, Mapping
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

MAX_CALENDAR_DAYS = 3660  # cerca de 10 anos terminando no dia mais recente: uma data absurda não cria milhões de linhas
WEEKDAYS = ("segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo")
MONTHS = ("janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
          "novembro", "dezembro")
OLDEST = date.min

# Período que cada fato cobre, nas colunas do Laboratório.
POINT_DATES = (("vendas_itens", "data"), ("conta_dia", "data"))
PERIODS = (
    ("ads_campanha_semana", "semana_inicio", "semana_fim"),
    ("ads_campanha_espaco_semana", "semana_inicio", "semana_fim"),
    ("ads_anuncio_periodo", "periodo_inicio", "periodo_fim"),
    ("anuncios_desempenho", "periodo_inicio", "periodo_fim"),
    ("negocio_faixa_preco", "periodo_inicio", "periodo_fim"),
    ("negocio_tipo_comprador", "periodo_inicio", "periodo_fim"),
)
MONTHLY = (("conta_mes", "mes"), ("negocio_mes", "mes"))

# Empate de data no título: o relatório de desempenho traz o título atual; o de vendas, o título no momento da venda.
SOURCE_RANK = {"vendas": 1, "ads": 2, "desempenho": 3}
# Empate de semana na configuração da campanha: o relatório semanal de campanha antes do relatório por espaço.
CAMPAIGN_REPORTS = (("ads_campanha_semana", "em_relatorio_semanal", 2),
                    ("ads_campanha_espaco_semana", "em_relatorio_espaco", 1))

Columns = Mapping[str, list[Any]]
Facts = Mapping[str, Columns]


def _rows(facts: Facts, table: str, *names: str) -> Iterator[tuple[Any, ...]]:
    """Linhas da tabela de fato só com as colunas pedidas; coluna ausente vem como ``None``."""
    data = facts.get(table)
    if not data:
        return iter(())
    size = max((len(values) for values in data.values()), default=0)
    return zip(*(data.get(name) or [None] * size for name in names), strict=True)


def _day(value: Any) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _text(value: Any) -> str | None:
    """Texto como o relatório escreve (sem aparar: a chave tem de bater com a do fato); vazio vira ``None``."""
    if value is None:
        return None
    text = str(value)
    return text if text.strip() else None


def _period(start: Any, end: Any) -> tuple[date, date] | None:
    first, last = _day(start), _day(end)
    first, last = first or last, last or first
    if first is None or last is None or last < first:
        return None  # período invertido não é corrigido por palpite
    return first, last


def _month_end(day: date) -> date:
    return day.replace(day=calendar.monthrange(day.year, day.month)[1])


def _covered(spans: list[tuple[date, date]], first: date, last: date) -> set[date]:
    days: set[date] = set()
    for start, end in set(spans):
        day, stop = max(start, first), min(end, last)
        while day <= stop:
            days.add(day)
            day += timedelta(days=1)
    return days


def _iso(day: date | None) -> str | None:
    return None if day is None else day.isoformat()


# ---------------------------------------------------------------------------------------------------- calendário
def calendar_rows(facts: Facts) -> list[dict[str, Any]]:
    """Um dia por linha, do primeiro ao último dia que algum fato cobre (no máximo ``MAX_CALENDAR_DAYS``)."""
    points = {table: {d for (value,) in _rows(facts, table, column) if (d := _day(value))} for table, column in POINT_DATES}
    spans = {table: [p for start, end in _rows(facts, table, first, last) if (p := _period(start, end))]
             for table, first, last in PERIODS}
    bounds: list[date] = [day for days in points.values() for day in days]
    bounds += [day for periods in spans.values() for period in periods for day in period]
    for table, column in MONTHLY:
        for (value,) in _rows(facts, table, column):
            if (month := _day(value)) is not None:
                bounds += [month.replace(day=1), _month_end(month)]
    if not bounds:
        return []
    last = max(bounds)
    first = max(min(bounds), last - timedelta(days=MAX_CALENDAR_DAYS - 1))
    campaign_days = _covered(spans["ads_campanha_semana"] + spans["ads_campanha_espaco_semana"], first, last)
    listing_ads_days = _covered(spans["ads_anuncio_periodo"], first, last)
    performance_days = _covered(spans["anuncios_desempenho"], first, last)
    rows: list[dict[str, Any]] = []
    day = first
    while day <= last:
        iso_year, iso_week, iso_weekday = day.isocalendar()
        rows.append({
            "data": day.isoformat(), "ano": day.year, "trimestre": (day.month - 1) // 3 + 1, "mes_num": day.month,
            "nome_mes": MONTHS[day.month - 1], "mes": day.replace(day=1).isoformat(),
            "semana": (day - timedelta(days=day.weekday())).isoformat(), "ano_iso": iso_year, "semana_iso": iso_week,
            "dia": day.day, "dia_semana": iso_weekday, "nome_dia": WEEKDAYS[day.weekday()],
            "fim_de_semana": day.weekday() >= 5,
            "com_venda_importada": day in points["vendas_itens"], "com_conta_dia": day in points["conta_dia"],
            "coberto_ads_campanha": day in campaign_days, "coberto_ads_anuncio": day in listing_ads_days,
            "coberto_desempenho": day in performance_days,
        })
        day += timedelta(days=1)
    return rows


# ------------------------------------------------------------------------------------------------------- anúncio
@dataclass
class _Listing:
    titles: list[tuple[date, int, str]] = field(default_factory=list)
    skus: set[str] = field(default_factory=set)
    types: list[tuple[date, str]] = field(default_factory=list)
    campaigns: list[tuple[date, str]] = field(default_factory=list)
    sources: set[str] = field(default_factory=set)
    first_sale: date | None = None
    last_sale: date | None = None
    ads_end: date | None = None
    performance_end: date | None = None
    active_by_end: dict[date, list[bool]] = field(default_factory=dict)

    def title(self, day: date | None, source: str, value: Any) -> None:
        if (text := _text(value)) is not None:
            self.titles.append((day or OLDEST, SOURCE_RANK[source], text))


def _latest(items: list[tuple[Any, ...]]) -> Any:
    """Valor do item mais recente; empate resolvido pelo resto da tupla (prioridade, ordem alfabética)."""
    return max(items)[-1] if items else None


def _later(current: date | None, day: date | None) -> date | None:
    return day if current is None or (day is not None and day > current) else current


def listing_rows(facts: Facts) -> list[dict[str, Any]]:
    """Um anúncio por linha (``anuncio_num``), com o último título, SKU, tipo e campanha vistos e a presença por fonte."""
    members: dict[str, _Listing] = {}

    def member(key: Any) -> _Listing | None:
        text = _text(key)
        return None if text is None else members.setdefault(text, _Listing())

    for key, day_value, title, sku, kind in _rows(facts, "vendas_itens", "anuncio_num", "data", "produto", "sku", "tipo_anuncio"):
        if (item := member(key)) is None:
            continue
        day = _day(day_value)
        item.sources.add("vendas")
        item.title(day, "vendas", title)
        if (text := _text(sku)) is not None:
            item.skus.add(text)
        if (text := _text(kind)) is not None:
            item.types.append((day or OLDEST, text))
        if day is not None:
            item.first_sale = day if item.first_sale is None or day < item.first_sale else item.first_sale
            item.last_sale = _later(item.last_sale, day)
    for key, start, end, title, campaign in _rows(facts, "ads_anuncio_periodo", "anuncio_num", "periodo_inicio",
                                                  "periodo_fim", "titulo", "campanha"):
        if (item := member(key)) is None:
            continue
        day = _day(end) or _day(start)
        item.sources.add("ads")
        item.title(day, "ads", title)
        if (text := _text(campaign)) is not None:
            item.campaigns.append((day or OLDEST, text))
        item.ads_end = _later(item.ads_end, day)
    for key, start, end, title, sku, active in _rows(facts, "anuncios_desempenho", "anuncio_num", "periodo_inicio",
                                                     "periodo_fim", "titulo", "sku", "ativo"):
        if (item := member(key)) is None:
            continue
        day = _day(end) or _day(start)
        item.sources.add("desempenho")
        item.title(day, "desempenho", title)
        if (text := _text(sku)) is not None:
            item.skus.add(text)
        item.performance_end = _later(item.performance_end, day)
        if day is not None and isinstance(active, bool):
            item.active_by_end.setdefault(day, []).append(active)

    rows: list[dict[str, Any]] = []
    for key in sorted(members):
        item = members[key]
        skus = sorted(item.skus)
        flags = item.active_by_end.get(item.performance_end) if item.performance_end is not None else None
        rows.append({
            "anuncio_num": key,
            "titulo": _latest(item.titles),
            "sku": skus[0] if len(skus) == 1 else None,
            "skus": len(skus),
            "tipo_anuncio": _latest(item.types),
            "campanha": _latest(item.campaigns),
            "campanhas": len({name for _, name in item.campaigns}),
            "em_vendas": "vendas" in item.sources,
            "em_ads": "ads" in item.sources,
            "em_desempenho": "desempenho" in item.sources,
            "fontes": len(item.sources),
            "primeira_venda": _iso(item.first_sale),
            "ultima_venda": _iso(item.last_sale),
            "ultimo_periodo_ads": _iso(item.ads_end),
            "ultimo_periodo_desempenho": _iso(item.performance_end),
            "ativo": any(flags) if flags else None,
        })
    return rows


# ------------------------------------------------------------------------------------------------------ campanha
@dataclass
class _Campaign:
    reports: set[str] = field(default_factory=set)
    days: list[date] = field(default_factory=list)
    weeks: set[date] = field(default_factory=set)
    listings: set[str] = field(default_factory=set)
    # (ordem, (status, orçamento, ROAS objetivo)): a ordem é (fim, início, prioridade do relatório, textos dos valores).
    configs: list[tuple[tuple[date, date, int, str, str, str], tuple[Any, Any, Any]]] = field(default_factory=list)


def campaign_rows(facts: Facts) -> list[dict[str, Any]]:
    """Uma campanha por linha (nome como a exportação escreve), com a configuração da linha mais recente."""
    members: dict[str, _Campaign] = {}
    for table, flag, rank in CAMPAIGN_REPORTS:
        for name, start, end, status, budget, roas in _rows(facts, table, "campanha", "semana_inicio", "semana_fim",
                                                             "status", "orcamento_diario", "roas_objetivo"):
            if (key := _text(name)) is None:
                continue
            item = members.setdefault(key, _Campaign())
            item.reports.add(flag)
            first, last = _day(start), _day(end)
            item.days += [day for day in (first, last) if day is not None]
            if table == "ads_campanha_semana" and first is not None:
                item.weeks.add(first)
            # Linha mais recente vence; o texto dos valores só desempata de forma estável linhas da mesma semana.
            order = (last or first or OLDEST, first or OLDEST, rank, str(status), str(budget), str(roas))
            item.configs.append((order, (status, budget, roas)))
    for name, listing, start, end in _rows(facts, "ads_anuncio_periodo", "campanha", "anuncio_num", "periodo_inicio",
                                           "periodo_fim"):
        if (key := _text(name)) is None:
            continue
        item = members.setdefault(key, _Campaign())
        item.reports.add("em_relatorio_anuncio")
        item.days += [day for day in (_day(start), _day(end)) if day is not None]
        if (text := _text(listing)) is not None:
            item.listings.add(text)

    rows: list[dict[str, Any]] = []
    for key in sorted(members):
        item = members[key]
        status, budget, roas = max(item.configs, key=lambda config: config[0])[1] if item.configs else (None, None, None)
        rows.append({
            "campanha": key,
            "status": status,
            "orcamento_diario": budget,
            "roas_objetivo": roas,
            "primeira_data": _iso(min(item.days)) if item.days else None,
            "ultima_data": _iso(max(item.days)) if item.days else None,
            "semanas": len(item.weeks),
            "anuncios": len(item.listings),
            "em_relatorio_semanal": "em_relatorio_semanal" in item.reports,
            "em_relatorio_espaco": "em_relatorio_espaco" in item.reports,
            "em_relatorio_anuncio": "em_relatorio_anuncio" in item.reports,
        })
    return rows


def build(facts: Facts) -> dict[str, list[dict[str, Any]]]:
    """Linhas das três dimensões a partir das colunas convertidas dos fatos."""
    return {"dim_data": calendar_rows(facts), "dim_anuncio": listing_rows(facts), "dim_campanha": campaign_rows(facts)}
