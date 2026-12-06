"""Controle de acesso local e mascaramento sensível.

O modo é local/sem rede: os cabeçalhos abaixo identificam a sessão do operador
neste computador. Não substituem autenticação multi-usuário, que será tratada
no perfil hosteado (ADR 0002). Ainda assim, o mascaramento é aplicado no
**servidor**, antes de montar o payload — esconder no CSS não é suficiente.
"""

from __future__ import annotations

from typing import Literal

from fastapi import Request

from backend.app.core.auth import Principal, get_principal

Role = Literal["admin", "manager", "analyst", "viewer"]
MASK_HEADER = "x-mask-sensitive"
ROLE_HEADER = "x-local-role"
MASK_QUERY = "mask_sensitive_costs"


def current_role(request: Request) -> Role:
    """Papel do principal autenticado — o cabeçalho do cliente não é fonte de verdade."""
    return get_principal(request).role


def masking_enabled(request: Request, principal: Principal | None = None) -> bool:
    """Mascara no servidor.

    O papel vem sempre do principal autenticado; um operador `viewer`/`analyst`
    não consegue desligar o mascaramento omitindo um cabeçalho. O pedido explícito
    do cliente só *ativa* a mask (preferência de privacidade), nunca a desativa.
    """
    resolved = principal or get_principal(request)
    explicit = request.headers.get(MASK_HEADER, "").strip().lower() in {"1", "true", "yes"}
    by_query = str(request.query_params.get(MASK_QUERY, "")).strip().lower() in {"1", "true", "yes"}
    return explicit or by_query or resolved.role in {"analyst", "viewer"}
