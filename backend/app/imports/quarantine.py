"""Motivos de quarentena no formato que a tela de importação renderiza.

A tela de "Importar planilhas" lê ``quarantine_reasons`` como ``[{message, rows}]`` e mostra "N linha(s): motivo". Um relatório
que só devolve ``rows_quarantined`` deixa o usuário diante de "1 linha em quarentena" sem saber qual nem por quê (era o caso
de Desempenho dos produtos, Evolução do negócio e Campanhas por espaço). Este módulo é o ponto único dessa agregação.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping
from typing import Any


def reasons(quarantine: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Agrupa as linhas em quarentena pela mensagem: a mais frequente primeiro; empate em ordem alfabética (estável)."""
    counts = Counter(str(item["message"]) for item in quarantine)
    return [{"message": message, "rows": rows} for message, rows in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
