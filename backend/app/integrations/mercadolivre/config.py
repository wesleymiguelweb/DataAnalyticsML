from __future__ import annotations

import os
from dataclasses import dataclass

from backend.app.integrations.mercadolivre.errors import NotConfiguredError

DEFAULT_BASE_URL = "https://api.mercadolibre.com"


def _env(name: str) -> str | None:
    value = os.getenv(name)
    if value is None:
        return None
    value = value.strip()
    return value or None


@dataclass(frozen=True, slots=True, repr=False)
class MercadoLivreConfig:
    """Env config. No secrets in repr/logs/git/frontend. `modo sem vínculo` independent."""

    enabled: bool = False                 # `modo sem vínculo` não depende disso
    client_id: str | None = None          # `not secret`, mas sem expor desnecessariamente
    client_secret: str | None = None      # SEGREDO: só env/vault; nunca frontend/log/git
    redirect_uri: str | None = None
    access_token: str | None = None       # SEGREDO; prefira token vault
    refresh_token: str | None = None      # SEGREDO; rotativo, uso único, serializado, atômico
    account_id: str | None = None         # identidade vem de `/users/me`, não inventada
    role: str = "developer_reference"     # Conta A; Conta B não é a fonte das vendas aqui
    site_id: str | None = None            # ex. MLB; não inventar sites/permissões
    currency: str | None = None           # não misturar moedas; não inventar
    timezone: str | None = None
    base_url: str | None = DEFAULT_BASE_URL

    @classmethod
    def from_env(cls) -> MercadoLivreConfig:
        return cls(
            enabled=os.getenv("MERCADOLIVRE_ENABLED", "false").lower() == "true",
            client_id=_env("MERCADOLIVRE_CLIENT_ID"),
            client_secret=_env("MERCADOLIVRE_CLIENT_SECRET"),
            redirect_uri=_env("MERCADOLIVRE_REDIRECT_URI"),
            access_token=_env("MERCADOLIVRE_ACCESS_TOKEN"),
            refresh_token=_env("MERCADOLIVRE_REFRESH_TOKEN"),
            account_id=_env("MERCADOLIVRE_ACCOUNT_ID"),
            role=_env("MERCADOLIVRE_ACCOUNT_ROLE") or "developer_reference",
            site_id=_env("MERCADOLIVRE_SITE_ID"),
            currency=_env("MERCADOLIVRE_CURRENCY"),
            timezone=_env("MERCADOLIVRE_TIMEZONE"),
            base_url=_env("MERCADOLIVRE_BASE_URL") or DEFAULT_BASE_URL,
        )

    def require(self) -> None:
        if not self.enabled:
            raise NotConfiguredError("MERCADOLIVRE_ENABLED=false; `modo sem vínculo` ativo.")
        if not (self.access_token or (self.client_id and self.client_secret)):
            raise NotConfiguredError("Sem credenciais ML em env/vault; nada é inventado.")
