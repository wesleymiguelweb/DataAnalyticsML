"""Totais de cada planilha de Ads do Mercado Livre, lidos direto do XLSX, sem passar pelo parser do aplicativo.

Serve à jornada com as planilhas reais (`e2e/real-files-journey.spec.ts`): o app só é considerado correto se reproduzir
exatamente estes números. Nada é gravado e nenhum valor é copiado para o repositório: o spec roda isto na hora, contra a
pasta que o usuário indicou.

Uso:   python -I e2e/support/source_totals.py arquivo1.xlsx arquivo2.xlsx ...
Saída: JSON {"nome do arquivo": {"spend": "15.00", "revenue": "...", "clicks": "...", "impressions": "...", "orders": "..."}}
       com só os campos que a planilha tem (relatórios de visitas e de negócio saem vazios: não têm essas colunas).
"""

from __future__ import annotations

import json
import re
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from openpyxl import load_workbook

# Cabeçalho normalizado (minúsculo, sem o texto entre parênteses, espaços colapsados) -> campo.
COLUMNS = {
    "investimento": "spend",
    "receita": "revenue",
    "cliques": "clicks",
    "impressões": "impressions",
    "vendas por publicidade": "orders",
}
SKIP_SHEETS = {"ajuda", "glossário", "glossario", "definições", "definicoes"}


def normalize(header: Any) -> str:
    text = re.sub(r"\(.*?\)", " ", str(header or ""), flags=re.DOTALL)
    return re.sub(r"\s+", " ", text).strip().lower()


def number(value: Any) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float, Decimal)):
        return Decimal(str(value))
    if isinstance(value, str):
        text = value.strip().replace("R$", "").strip()
        if not text:
            return None
        if "," in text and "." in text:
            text = text.replace(".", "").replace(",", ".")
        elif "," in text:
            text = text.replace(",", ".")
        try:
            return Decimal(text)
        except InvalidOperation:
            return None
    return None


def totals_of(path: Path) -> dict[str, str]:
    workbook = load_workbook(path, read_only=True, data_only=True)
    try:
        for sheet in workbook.worksheets:
            if sheet.title.strip().lower() in SKIP_SHEETS:
                continue
            rows = list(sheet.iter_rows(values_only=True))
            head = next(
                (i for i, row in enumerate(rows[:10]) if sum(isinstance(c, str) and c.strip() != "" for c in row) >= 4),
                None,
            )
            if head is None:
                continue
            fields = {j: COLUMNS[normalize(name)] for j, name in enumerate(rows[head]) if normalize(name) in COLUMNS}
            if not fields:
                continue
            data = [row for row in rows[head + 1:] if any(c not in (None, "") for c in row)]
            sums = {field: Decimal(0) for field in fields.values()}
            for row in data:
                for j, field in fields.items():
                    value = number(row[j]) if j < len(row) else None
                    if value is not None:
                        sums[field] += value
            return {field: str(total) for field, total in sums.items()}
    finally:
        workbook.close()
    return {}


def main(argv: list[str]) -> int:
    result = {Path(arg).name: totals_of(Path(arg)) for arg in argv}
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
