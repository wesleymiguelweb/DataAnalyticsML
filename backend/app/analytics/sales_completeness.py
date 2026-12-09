"""A base de vendas cobre o período? Duas evidências, nenhuma presumida.

1. **Intervalo dos lotes.** Cada lote de vendas cobre do primeiro ao último dia que traz. Dia do período
   fora da união desses intervalos não tem venda na base: o total do período é parcial.
2. **Conferência com o Mercado Livre.** O relatório "Desempenho das publicações" traz o faturamento bruto
   de cada anúncio no período dele. Se a planilha de vendas soma bem menos no mesmo intervalo, ela é um
   recorte (ex.: exportada por data de atualização do status), não todas as vendas. Nesse caso qualquer
   período que cruze o intervalo conferido fica sem total confiável: não há como saber que dias faltam.

Quem usa: TACOS, participação dos Ads, resultado após Ads, comparação entre períodos e a manchete da
História do mês. Sem vendas completas, essas leituras ficam indisponíveis em vez de exibir um total
pequeno como se fosse o do mês (ex.: R$ 7 mil de Ads ÷ R$ 104 de vendas = "TACOS 6.933%").
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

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
    reference: dict[str, Any] | None

    def covered_days(self, start: date, end: date) -> int:
        days = 0
        for s, e in self.spans:
            lo, hi = max(s, start), min(e, end)
            if lo <= hi:
                days += (hi - lo).days + 1
        return days

    def reference_fails(self, start: date, end: date) -> bool:
        ref = self.reference
        if not ref or ref["complete"]:
            return False
        return date.fromisoformat(ref["from"]) <= end and start <= date.fromisoformat(ref["to"])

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
        ref = self.reference
        if self.reference_fails(start, end) and ref:
            reasons.append(
                f"O relatório de desempenho do Mercado Livre registra {_money(Decimal(ref['ml_gross']))} de vendas de "
                f"{_br(ref['from'])} a {_br(ref['to'])}; a planilha de vendas soma {_money(Decimal(ref['file_gross']))} "
                f"no mesmo intervalo ({str(ref['ratio_pct']).replace('.', ',')}%). Ela é um recorte, não todas as vendas."
            )
        return {
            "complete": covered == days and not self.reference_fails(start, end),
            "days": days,
            "days_covered": covered,
            "head_missing": head_missing,
            "tail_missing": tail_missing,
            "holes": holes,
            "reference_failed": self.reference_fails(start, end),
            "reference": self.reference,
            "reasons": reasons,
        }


def _reference(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any] | None:
    """Faturamento da planilha de vendas contra o do relatório de desempenho mais recente, no mesmo intervalo."""
    periods = store.list_listing_performance_periods(workspace_id, profile_id)
    if not periods:
        return None
    # Mais recente; no empate, o mais longo — a mesma escolha da tela de desempenho.
    chosen = max(sorted(periods, key=lambda p: p["period_start"]), key=lambda p: p["period_end"])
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
    ratio = (file_gross * HUNDRED / ml_gross).quantize(Decimal("0.1"))
    return {
        "from": chosen["period_start"], "to": chosen["period_end"],
        "ml_gross": str(ml_gross), "file_gross": str(file_gross), "ratio_pct": str(ratio),
        "min_pct": str(MIN_REFERENCE_PCT), "complete": ratio >= MIN_REFERENCE_PCT,
        "source": "Relatório Desempenho das publicações (faturamento bruto por anúncio)",
    }


def evidence(store: LocalStore, workspace_id: str, profile_id: str) -> Evidence:
    return Evidence(spans=tuple(_merge(store.list_order_line_spans(workspace_id, profile_id))),
                    reference=_reference(store, workspace_id, profile_id))


def summary(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any]:
    """Para a API: intervalos cobertos e a conferência com o Mercado Livre."""
    ev = evidence(store, workspace_id, profile_id)
    return {
        "spans": [{"from": s.isoformat(), "to": e.isoformat()} for s, e in ev.spans],
        "reference": ev.reference,
        "complete": bool(ev.spans) and (ev.reference is None or ev.reference["complete"]),
    }
