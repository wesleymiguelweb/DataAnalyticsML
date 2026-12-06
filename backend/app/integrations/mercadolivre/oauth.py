from __future__ import annotations

"""OAuth 2.0 read-only for optional Mercado Livre integration.

No write scope, no secrets in code/logs. `modo sem vínculo` independent.
Official docs verified for Brazilian site skeleton:
- `https://auth.mercadolivre.com.br/authorization`
- `response_type=code`, `client_id`, `redirect_uri`, `state`
- PKCE optional `code_challenge` + `code_challenge_method` `S256` or `plain`
- token endpoint `https://api.mercadolibre.com/oauth/token`
- token parameters in POST body, `application/x-www-form-urlencoded`
- same `redirect_uri`; validate `state`; `grant_type=authorization_code`
Read-only at application/functional permission layer; never request `write`.
"""

from typing import Any, Literal, NoReturn
from urllib.parse import urlencode, urlsplit

import httpx

from backend.app.integrations.mercadolivre.errors import MercadoLivreAPIError, NotConfiguredError

TOKEN_URL = "https://api.mercadolibre.com/oauth/token"
AUTHORIZE_BASE_BR = "https://auth.mercadolivre.com.br/authorization"
CODE_CHALLENGE_METHODS = {"S256", "plain"}
DEFAULT_TIMEOUT_SECONDS = 10.0


def build_authorization_url(
    *,
    client_id: str,
    redirect_uri: str,
    state: str,
    authorize_base: str,
    scope: str | None = None,
    code_challenge: str | None = None,
    code_challenge_method: Literal["S256", "plain"] | None = None,
) -> str:
    """Build pure authorization URL. `authorize_base` required; no invented default."""
    if not client_id.strip():
        raise ValueError("client_id obrigatório.")
    if not redirect_uri.strip():
        raise ValueError("redirect_uri obrigatório e exato.")
    if not state.strip():
        raise ValueError("state obrigatório e seguro; valide na volta.")
    if not authorize_base.strip():
        raise ValueError("authorize_base obrigatório; não inventar URL.")
    if (code_challenge is None) != (code_challenge_method is None):
        raise ValueError("PKCE exige code_challenge + code_challenge_method.")
    if code_challenge_method is not None and code_challenge_method not in CODE_CHALLENGE_METHODS:
        raise ValueError("code_challenge_method deve ser S256 ou plain.")
    if scope is not None and "write" in scope.split():
        raise ValueError("Somente leitura; não solicitar scope write.")

    params = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "state": state,
    }
    if scope:
        params["scope"] = scope
    if code_challenge is not None and code_challenge_method is not None:
        params["code_challenge"] = code_challenge
        params["code_challenge_method"] = code_challenge_method

    separator = "&" if urlsplit(authorize_base).query else "?"
    return authorize_base + separator + urlencode(params)


def exchange_code_for_token(
    *,
    code: str,
    client_id: str | None,
    client_secret: str | None,
    redirect_uri: str | None,
    code_verifier: str | None = None,
    token_url: str | None = None,
    transport: httpx.BaseTransport | None = None,
) -> dict[str, Any]:
    """POST `grant_type=authorization_code` in body to verified token URL. No logs. No write to ML resources."""
    if not code.strip():
        raise NotConfiguredError("code obrigatório.")
    if not client_id or not client_id.strip():
        raise NotConfiguredError("client_id obrigatório.")
    if not client_secret:
        raise NotConfiguredError("client_secret obrigatório em env/vault.")
    if not redirect_uri or not redirect_uri.strip():
        raise NotConfiguredError("redirect_uri obrigatório e exato.")

    data = {
        "grant_type": "authorization_code",
        "client_id": client_id,
        "client_secret": client_secret,
        "code": code,
        "redirect_uri": redirect_uri,
    }
    if code_verifier:
        data["code_verifier"] = code_verifier

    url = token_url or TOKEN_URL
    with httpx.Client(
        transport=transport,
        timeout=DEFAULT_TIMEOUT_SECONDS,
        follow_redirects=False,
        verify=True,
    ) as client:
        try:
            response = client.post(
                url,
                data=data,
                headers={"Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded"},
                timeout=DEFAULT_TIMEOUT_SECONDS,
            )
        except httpx.HTTPError as exc:
            raise MercadoLivreAPIError("Falha de rede no OAuth Mercado Livre.", retryable=True) from exc

    if response.status_code < 200 or response.status_code >= 300:
        raise MercadoLivreAPIError(
            "OAuth Mercado Livre retornou erro HTTP.",
            status_code=response.status_code,
            retryable=response.status_code == 429 or response.status_code >= 500,
        )

    try:
        payload = response.json()
    except ValueError as exc:
        raise MercadoLivreAPIError("Resposta OAuth JSON inválida.", status_code=response.status_code) from exc
    if not isinstance(payload, dict):
        raise MercadoLivreAPIError("Resposta OAuth inesperada.", status_code=response.status_code)
    return payload


def refresh_access_token(
    *,
    refresh_token: str,
    client_id: str | None = None,
    client_secret: str | None = None,
    token_url: str | None = None,
) -> NoReturn:
    """Blocked: refresh would be rotativo, uso único, serializado e atômico; não implementado."""
    raise NotImplementedError("refresh_access_token não conecta; sem chamada externa, sem segredo.")


__all__ = [
    "AUTHORIZE_BASE_BR",
    "CODE_CHALLENGE_METHODS",
    "TOKEN_URL",
    "build_authorization_url",
    "exchange_code_for_token",
    "refresh_access_token",
]
