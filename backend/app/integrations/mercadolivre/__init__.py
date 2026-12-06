"""Integração read-only OPCIONAL com Mercado Livre (aditiva).

`modo sem vínculo` permanece OBRIGATÓRIO; nada exige OAuth/ML.
Sem credenciais e sem chamadas reais por padrão. `MercadoLivreClient` faz GET
read-only somente se `enabled=true` + access token; endpoints só verificados.
Conta A (developer reference) != Conta B (analisada).

Mercado Livre tem um MCP Server OFICIAL separado
(`https://mcp.mercadolibre.com/devsite/v1/mcp`, OAuth 2.0, tools
`search_documentation`/`get_documentation_page`, SOMENTE documentação; não é
fonte de dados de venda) — uso dev-only, não substitui esta trilha nem
`docs/MCP.md` (MCP do produto read-only, não implementado).
"""

from backend.app.integrations.mercadolivre.accounts import AccountRole
from backend.app.integrations.mercadolivre.client import MercadoLivreClient
from backend.app.integrations.mercadolivre.config import MercadoLivreConfig
from backend.app.integrations.mercadolivre.errors import (
    MercadoLivreAPIError,
    MercadoLivreError,
    NotConfiguredError,
)

__all__ = [
    "AccountRole",
    "MercadoLivreAPIError",
    "MercadoLivreClient",
    "MercadoLivreConfig",
    "MercadoLivreError",
    "NotConfiguredError",
]
