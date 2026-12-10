"""O que só o vendedor sabe quando a planilha tratada perdeu o título: o período e o dia da captura.

O Mercado Livre escreve o período no topo do relatório ("de 1 de novembro de 2026 até 30 de novembro de 2026") e põe
datas no nome do arquivo. Quem trata a base como Tabela do Excel costuma apagar o título e às vezes renomeia o
arquivo. Nesse caso o leitor não adivinha: devolve ``InputNeeded`` e a tela pede o dado ao vendedor.

Ordem de confiança do período: escrito no arquivo → informado pelo vendedor → nome do arquivo gerado pelo Mercado
Livre. O informado vem antes do nome do arquivo porque é uma declaração consciente; o escrito no arquivo vem antes de
tudo porque é a fonte. Informado que diverge do escrito é ignorado com aviso.

A data em que o arquivo foi salvo (propriedades do xlsx) não serve como data da captura: abrir e salvar a muda, e na
planilha de preços real ela já estava um dia depois da captura.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date

MAX_PERIOD_DAYS = 400
FILE_NAME_PERIOD = re.compile(r"(?<!\d)(\d{4})_(\d{2})_(\d{2})-(\d{4})_(\d{2})_(\d{2})(?!\d)")
SOURCES = ("file", "informed", "file_name", "data")
SOURCE_LABELS = {
    "file": "escrito no arquivo",
    "informed": "informado por você",
    "file_name": "lido do nome do arquivo",
    "data": "tirado das datas das linhas",
}


class InputNeeded(ValueError):
    """Arquivo reconhecido, mas falta um dado que só o vendedor sabe (``period`` ou ``captured_on``)."""

    def __init__(self, need: str, message: str) -> None:
        super().__init__(message)
        self.need = need


class HintError(ValueError):
    """Período ou data informados são inválidos."""


@dataclass(frozen=True)
class ReportHints:
    period_start: date | None = None
    period_end: date | None = None
    captured_on: date | None = None

    @property
    def period(self) -> tuple[date, date] | None:
        if self.period_start is None or self.period_end is None:
            return None
        return self.period_start, self.period_end

    @property
    def empty(self) -> bool:
        return self.period is None and self.captured_on is None

    @classmethod
    def parse(cls, period_start: str | None = None, period_end: str | None = None,
              captured_on: str | None = None, *, today: date | None = None) -> ReportHints:
        """Valida o que veio do formulário (AAAA-MM-DD). Período pela metade ou invertido é erro, não palpite."""
        start, end, captured = _iso(period_start, "início"), _iso(period_end, "fim"), _iso(captured_on, "captura")
        if (start is None) != (end is None):
            raise HintError("Informe o início e o fim do período.")
        if start is not None and end is not None:
            if end < start:
                raise HintError("O fim do período vem antes do início.")
            if (end - start).days + 1 > MAX_PERIOD_DAYS:
                raise HintError(f"Período maior que {MAX_PERIOD_DAYS} dias.")
        limit = today or date.today()
        for value in (end, captured):
            if value is not None and value > limit:
                raise HintError("A data informada está no futuro.")
        return cls(period_start=start, period_end=end, captured_on=captured)


def _iso(value: str | None, label: str) -> date | None:
    text = (value or "").strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError as error:
        raise HintError(f"Data de {label} inválida: use AAAA-MM-DD.") from error


def period_from_file_name(file_name: str) -> tuple[date, date] | None:
    """Datas que o Mercado Livre põe no nome do arquivo (``..._2026_11_27-2026_12_04.xlsx``)."""
    found = FILE_NAME_PERIOD.search(file_name or "")
    if not found:
        return None
    y1, m1, d1, y2, m2, d2 = (int(x) for x in found.groups())
    try:
        start, end = date(y1, m1, d1), date(y2, m2, d2)
    except ValueError:
        return None
    if end < start or (end - start).days + 1 > MAX_PERIOD_DAYS:
        return None
    return start, end


def fmt(value: date) -> str:
    return value.strftime("%d/%m/%Y")


def resolve_period(written: tuple[date, date] | None, file_name: str, hints: ReportHints | None,
                   warnings: list[str], *, report_label: str) -> tuple[tuple[date, date], str]:
    """Período do arquivo e de onde ele veio. Sem nenhuma fonte, pede ao vendedor (``InputNeeded``)."""
    informed = hints.period if hints is not None else None
    if written is not None:
        if informed is not None and informed != written:
            warnings.append(
                f"O período informado ({fmt(informed[0])} a {fmt(informed[1])}) foi ignorado: o arquivo traz "
                f"{fmt(written[0])} a {fmt(written[1])} escrito no topo."
            )
        return written, "file"
    if informed is not None:
        named = period_from_file_name(file_name)
        if named is not None and named != informed:
            warnings.append(
                f"O nome do arquivo indica {fmt(named[0])} a {fmt(named[1])}; valeu o período que você informou "
                f"({fmt(informed[0])} a {fmt(informed[1])})."
            )
        return informed, "informed"
    named = period_from_file_name(file_name)
    if named is not None:
        warnings.append(
            f"O arquivo não traz o período escrito (o título foi apagado ou veio sem valor). O período foi lido do "
            f"nome do arquivo: {fmt(named[0])} a {fmt(named[1])}. Confira antes de publicar; se o arquivo foi "
            "renomeado, informe o período."
        )
        return named, "file_name"
    raise InputNeeded(
        "period",
        f"{report_label}: o arquivo não traz o período (o título com \"de ... até ...\" foi apagado) e o nome do "
        "arquivo não tem as datas. Informe o início e o fim do período exportado no Mercado Livre.",
    )
