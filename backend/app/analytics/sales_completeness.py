"""A base de vendas cobre o período? Duas evidências, nenhuma presumida.

1. **Intervalo dos lotes.** Cada lote de vendas cobre do primeiro ao último dia que traz. Dia do período
   fora da união desses intervalos não tem venda na base: o total do período é parcial.
2. **Conferência com o Mercado Livre.** Dois relatórios do ML trazem o faturamento bruto que ele registra:
   "Desempenho das publicações" (por anúncio, no período dele) e "Métricas do desempenho dos seus produtos"
   (vendas brutas da conta, mês a mês). Se a planilha de vendas soma bem menos no mesmo intervalo, ela é um
   recorte (ex.: exportada por data de atualização do status), não todas as vendas. Nesse caso qualquer
   período que cruze o intervalo conferido fica sem total confiável: não há como saber que dias faltam.

   **Conferência exata primeiro.** Só compara no mesmo intervalo quem a planilha cobre inteiro: o mês fechado do
   relatório da conta com todos os dias na planilha, e o período de desempenho das publicações com todos os dias na
   planilha (o mais recente; no empate, o mais longo). Num intervalo que a planilha não cobre inteiro, somar menos
   é só a falta dos dias que a evidência 1 já aponta: um relatório do ano inteiro reprovaria qualquer planilha de três
   meses e derrubaria meses que conferem. Sem nenhuma conferência exata, vale o relatório de desempenho mais recente,
   mesmo maior que a planilha (ADR 0015: é o que pega um recorte curto), com a mensagem dizendo que a comparação não
   é no mesmo intervalo (ADR 0030).

Quem usa: TACOS, participação dos Ads, resultado após Ads, comparação entre períodos e a manchete da
História do mês. Sem vendas completas, essas leituras ficam indisponíveis em vez de exibir um total
pequeno como se fosse o do mês (ex.: R$ 7 mil de Ads ÷ R$ 104 de vendas = "TACOS 6.933%").
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from backend.app.analytics.account_trend import account_months
from backend.app.core.local_db import LocalStore

HUNDRED = Decimal(100)
# A planilha precisa somar ao menos isto do faturamento bruto que o Mercado Livre registra no mesmo intervalo.
# Não exigimos 100%: os dois relatórios são exportados em momentos diferentes e o status de uma venda muda.
MIN_REFERENCE_PCT = Decimal(90)


def _br(value: date | str) -> str:
    d = value if isinstance(value, date) else date.fromisoformat(str(value)[:10])
    return d.strftime("%d/%m/%Y")


def _money(value: Decimal) -> str:
    whole, _, frac = f"{value.quantize(Decimal('0.01')):f}".partition(".")
    sign = "-" if whole.startswith("-") else ""
    return f"{sign}R$ {int(whole.lstrip('-')):,}".replace(",", ".") + f",{frac}"


def _ratio(part: Decimal, whole: Decimal) -> Decimal:
    """Percentual com 1 casa; abaixo de 1%, 2 casas (0,04% não vira "0,0%")."""
    ratio = part * HUNDRED / whole
    return ratio.quantize(Decimal("0.01") if abs(ratio) < 1 else Decimal("0.1"))


def _covered_days(spans: tuple[tuple[date, date], ...] | list[tuple[date, date]], start: date, end: date) -> int:
    days = 0
    for s, e in spans:
        lo, hi = max(s, start), min(e, end)
        if lo <= hi:
            days += (hi - lo).days + 1
    return days


def _inside(spans: tuple[tuple[date, date], ...] | list[tuple[date, date]], start: date, end: date) -> bool:
    """O intervalo inteiro está nos lotes de vendas: só aí uma conferência compara o mesmo intervalo dos dois lados."""
    return _covered_days(spans, start, end) == (end - start).days + 1


def _merge(spans: list[dict[str, str]]) -> list[tuple[date, date]]:
    """Une intervalos que se tocam ou se sobrepõem (dias corridos)."""
    merged: list[tuple[date, date]] = []
    for item in sorted(spans, key=lambda s: s["from"]):
        start, end = date.fromisoformat(item["from"]), date.fromisoformat(item["to"])
        if merged and start <= merged[-1][1] + timedelta(days=1):
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


@dataclass(frozen=True)
class Evidence:
    spans: tuple[tuple[date, date], ...]
    reference: dict[str, Any] | None  # desempenho das publicações (período do relatório)
    monthly: tuple[dict[str, Any], ...] = ()  # vendas brutas mensais da conta, meses com dia na planilha

    def _all_references(self) -> list[dict[str, Any]]:
        return ([self.reference] if self.reference else []) + list(self.monthly)

    def failing_reference(self, start: date, end: date) -> dict[str, Any] | None:
        """A conferência reprovada que cruza o período (a mensal antes, por ser a mais específica)."""
        for ref in [*self.monthly, *([self.reference] if self.reference else [])]:
            if not ref["complete"] and date.fromisoformat(ref["from"]) <= end and start <= date.fromisoformat(ref["to"]):
                return ref
        return None

    def covered_days(self, start: date, end: date) -> int:
        return _covered_days(self.spans, start, end)

    def reference_fails(self, start: date, end: date) -> bool:
        return self.failing_reference(start, end) is not None

    def covers(self, start: date | str | None, end: date | str | None) -> bool:
        """Vendas completas em [start, end]: todos os dias dentro dos lotes e nenhuma conferência reprovada."""
        if not start or not end:
            return False
        s = start if isinstance(start, date) else date.fromisoformat(str(start)[:10])
        e = end if isinstance(end, date) else date.fromisoformat(str(end)[:10])
        return self.covered_days(s, e) == (e - s).days + 1 and not self.reference_fails(s, e)

    def period(self, start: date, end: date) -> dict[str, Any]:
        """Leitura de um período para a tela: completo?, dias cobertos e o porquê em uma frase."""
        days = (end - start).days + 1
        covered = self.covered_days(start, end)
        reasons: list[str] = []
        head_missing = tail_missing = holes = False
        if not self.spans:
            head_missing = tail_missing = True
            reasons.append("Nenhuma venda importada.")
        else:
            first, last = self.spans[0][0], self.spans[-1][1]
            head_missing, tail_missing = first > start, last < end
            lo, hi = max(start, first), min(end, last)
            holes = lo <= hi and self.covered_days(lo, hi) < (hi - lo).days + 1
            if head_missing:
                reasons.append(f"A planilha de vendas começa em {_br(first)}.")
            if tail_missing:
                reasons.append(f"A planilha de vendas vai até {_br(last)}.")
            if holes:
                reasons.append("Há dias sem nenhum lote de vendas entre os arquivos importados.")
        failing = self.failing_reference(start, end)
        if failing and failing.get("exact", True):
            reasons.append(
                f"O {failing['source_short']} do Mercado Livre registra {_money(Decimal(failing['ml_gross']))} de vendas "
                f"de {_br(failing['from'])} a {_br(failing['to'])}; a planilha de vendas soma "
                f"{_money(Decimal(failing['file_gross']))} no mesmo intervalo "
                f"({str(failing['ratio_pct']).replace('.', ',')}%). Ela é um recorte, não todas as vendas."
            )
        elif failing:
            reasons.append(
                f"O {failing['source_short']} do Mercado Livre registra {_money(Decimal(failing['ml_gross']))} de vendas "
                f"de {_br(failing['from'])} a {_br(failing['to'])}, e a planilha de vendas cobre "
                f"{failing['days_covered']} desses {failing['days']} dias, somando {_money(Decimal(failing['file_gross']))} "
                f"({str(failing['ratio_pct']).replace('.', ',')}%). Sem uma conferência no mesmo intervalo da planilha, "
                "não dá para saber se faltam vendas nos dias que ela cobre: exporte o relatório de desempenho das "
                "publicações do mesmo período da planilha, ou o de desempenho dos produtos por mês."
            )
        return {
            "complete": covered == days and failing is None,
            "days": days,
            "days_covered": covered,
            "head_missing": head_missing,
            "tail_missing": tail_missing,
            "holes": holes,
            "reference_failed": failing is not None,
            "reference": failing or self.reference,
            "reasons": reasons,
        }


def _reference(store: LocalStore, workspace_id: str, profile_id: str, spans: list[tuple[date, date]],
               exact_monthly: bool) -> dict[str, Any] | None:
    """Faturamento da planilha de vendas contra o do relatório de desempenho das publicações.

    Vale o período que a planilha cobre inteiro (comparação no mesmo intervalo). Sem nenhum, e sem mês conferido
    exatamente, vale o mais recente mesmo assim (``exact = False``): é o único sinal contra um recorte curto.
    """
    periods = store.list_listing_performance_periods(workspace_id, profile_id)
    if not periods:
        return None
    inside = [p for p in periods
              if _inside(spans, date.fromisoformat(p["period_start"]), date.fromisoformat(p["period_end"]))]
    if not inside and exact_monthly:
        return None  # os meses conferidos decidem; um relatório maior que a planilha não sabe dos dias dela
    pool = inside or periods
    # Mais recente; no empate, o mais longo — a mesma escolha da tela de desempenho.
    chosen = max(sorted(pool, key=lambda p: p["period_start"]), key=lambda p: p["period_end"])
    start, end = date.fromisoformat(chosen["period_start"]), date.fromisoformat(chosen["period_end"])
    rows = store.list_listing_performance(workspace_id, profile_id, chosen["period_start"], chosen["period_end"])
    gross_values = [Decimal(str(r["gross"])) for r in rows if r.get("gross") not in (None, "")]
    if not gross_values:
        return None
    ml_gross = sum(gross_values, Decimal(0))
    if ml_gross <= 0:
        return None
    lines = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=chosen["period_start"],
                                   date_to=chosen["period_end"])
    file_gross = sum((Decimal(str(x["line_amount"])) for x in lines if x.get("line_amount") not in (None, "")), Decimal(0))
    ratio = _ratio(file_gross, ml_gross)
    return {
        "from": chosen["period_start"], "to": chosen["period_end"],
        "ml_gross": str(ml_gross), "file_gross": str(file_gross), "ratio_pct": str(ratio),
        "min_pct": str(MIN_REFERENCE_PCT), "complete": ratio >= MIN_REFERENCE_PCT,
        "exact": bool(inside), "days": (end - start).days + 1, "days_covered": _covered_days(spans, start, end),
        "source": "Relatório Desempenho das publicações (faturamento bruto por anúncio)",
        "source_short": "relatório de desempenho das publicações",
    }


def _monthly_references(store: LocalStore, workspace_id: str, profile_id: str,
                        spans: list[tuple[date, date]]) -> tuple[dict[str, Any], ...]:
    """Vendas brutas mensais da conta contra a planilha, nos meses inteiros do relatório que a planilha cobre inteiros.

    Mês exportado no último dia entra: o valor do ML é um mínimo, então uma planilha completa passa com folga. Mês com
    dia fora da planilha não é conferido: somaria menos pela falta dos dias, que a evidência 1 já aponta.
    """
    out = []
    for month in account_months(store, workspace_id, profile_id):
        gross = month.get("gross")
        if gross is None or gross <= 0 or month["days_covered"] != month["days_in_month"]:
            continue
        start = date.fromisoformat(month["month"] + "-01")
        end = start.replace(day=month["days_in_month"])
        if not _inside(spans, start, end):
            continue
        lines = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=start.isoformat(),
                                       date_to=end.isoformat())
        file_gross = sum((Decimal(str(x["line_amount"])) for x in lines if x.get("line_amount") not in (None, "")),
                         Decimal(0))
        ratio = _ratio(file_gross, gross)
        out.append({
            "from": start.isoformat(), "to": end.isoformat(), "ml_gross": str(gross), "file_gross": str(file_gross),
            "ratio_pct": str(ratio), "min_pct": str(MIN_REFERENCE_PCT), "complete": ratio >= MIN_REFERENCE_PCT,
            "partial_month": not month["complete"],
            "source": "Relatório Métricas do desempenho dos seus produtos (vendas brutas da conta no mês)",
            "source_short": "relatório de desempenho da conta",
        })
    return tuple(out)


def evidence(store: LocalStore, workspace_id: str, profile_id: str) -> Evidence:
    spans = _merge(store.list_order_line_spans(workspace_id, profile_id))
    monthly = _monthly_references(store, workspace_id, profile_id, spans)  # mês conferido é sempre exato
    return Evidence(spans=tuple(spans), reference=_reference(store, workspace_id, profile_id, spans, bool(monthly)),
                    monthly=monthly)


def summary(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any]:
    """Para a API: intervalos cobertos e a conferência com o Mercado Livre."""
    ev = evidence(store, workspace_id, profile_id)
    refs = ev._all_references()
    return {
        "spans": [{"from": s.isoformat(), "to": e.isoformat()} for s, e in ev.spans],
        "reference": ev.reference,
        "monthly": list(ev.monthly),
        "complete": bool(ev.spans) and all(r["complete"] for r in refs),
        # Último dia coberto pelos lotes de vendas publicados (sem lote, desconhecido).
        "data_as_of": max((e.isoformat() for _, e in ev.spans), default=None),
    }
