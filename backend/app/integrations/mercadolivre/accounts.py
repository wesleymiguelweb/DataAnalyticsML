from __future__ import annotations

from enum import StrEnum


class AccountRole(StrEnum):
    """Conta A != Conta B; não misturar; não consolidar entre sellers."""

    DEVELOPER_REFERENCE = "developer_reference"  # Conta A: info p/ desenvolvedores; read-only; NÃO origem de vendas
    ANALYZED = "analyzed"                        # Conta B: vendas/relatórios; aqui via Excel por período; `modo sem vínculo`


def ensure_not_mixed(a: AccountRole, b: AccountRole) -> None:
    if a != b:
        raise ValueError("Conta A (developer_reference) != Conta B (analyzed); não misturar.")
