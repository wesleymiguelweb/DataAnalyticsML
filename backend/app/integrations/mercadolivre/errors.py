from __future__ import annotations


class MercadoLivreError(RuntimeError):
    """Falha da integração. Ausente != zero; nunca inventa dado."""


class NotConfiguredError(MercadoLivreError):
    """Sem credenciais ou `enabled=false`. `modo sem vínculo` segue funcionando."""


class UnverifiedEndpointError(MercadoLivreError):
    """Endpoint/permissão não verificado na documentação oficial atual."""


class MercadoLivreAPIError(MercadoLivreError):
    def __init__(self, message: str, *, status_code: int | None = None, retryable: bool = False) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.retryable = retryable
