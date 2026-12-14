"""Configuração de execução lida do ambiente.

Dois modos:

* ``local`` (padrão): uso na própria máquina. Login opcional
  (``LOCAL_AUTH_ENABLED``), dados de demonstração, ``/docs`` aberto.
* ``production`` (``APP_ENV=production``): publicado na web. Login sempre
  exigido, mesmo antes do primeiro operador; cookie ``Secure``; sem dados de
  demonstração; ``/docs`` fechado; CORS só para origens declaradas.

As funções leem o ambiente a cada chamada para que os testes possam alterar as
variáveis com ``monkeypatch`` sem recarregar módulos.
"""

from __future__ import annotations

import os
from pathlib import Path

TRUE_VALUES = {"1", "true", "yes", "on", "sim"}
FALSE_VALUES = {"0", "false", "no", "off", "nao", "não"}


def _flag(name: str, default: bool) -> bool:
    value = os.getenv(name, "").strip().lower()
    if value in TRUE_VALUES:
        return True
    if value in FALSE_VALUES:
        return False
    return default


def is_production() -> bool:
    return os.getenv("APP_ENV", "").strip().lower() in {"production", "prod", "producao", "produção"}


def cookie_secure() -> bool:
    """Cookie de sessão só trafega em HTTPS. Padrão: ligado em produção."""
    return _flag("SESSION_COOKIE_SECURE", is_production())


def session_ttl_seconds() -> int:
    try:
        hours = float(os.getenv("SESSION_TTL_HOURS", "12"))
    except ValueError:
        hours = 12.0
    return int(min(max(hours, 1.0), 24.0 * 7) * 3600)


def seed_demo_enabled() -> bool:
    """Análises de demonstração só com ``DASH_SEED_DEMO=1`` explícito.

    Antes o padrão era ligado fora de produção, e o uso local (``iniciar.bat`` sem ``-Rede``) não
    é produção: telas de diagnóstico mostravam registros inventados ao lado dos dados do vendedor.
    """
    return _flag("DASH_SEED_DEMO", False)


def docs_enabled() -> bool:
    return _flag("DASH_EXPOSE_DOCS", not is_production())


def cors_origins() -> list[str]:
    """Origens com credenciais. Em produção o frontend é servido pela mesma origem."""
    raw = os.getenv("CORS_ORIGINS")
    if raw is None:
        return [] if is_production() else ["*"]
    return [item.strip() for item in raw.split(",") if item.strip()]


def frontend_dist() -> Path | None:
    """Diretório do frontend compilado (``npm run build``), servido pelo próprio backend."""
    raw = os.getenv("FRONTEND_DIST")
    candidate = Path(raw) if raw else Path(__file__).resolve().parents[3] / "dist"
    return candidate if (candidate / "index.html").is_file() else None


def backup_dir() -> Path | None:
    raw = os.getenv("DASH_BACKUP_DIR", "").strip()
    return Path(raw) if raw else None


def backup_keep() -> int:
    try:
        return max(1, int(os.getenv("DASH_BACKUP_KEEP", "14")))
    except ValueError:
        return 14


def backup_interval_hours() -> float:
    try:
        return max(1.0, float(os.getenv("DASH_BACKUP_INTERVAL_HOURS", "24")))
    except ValueError:
        return 24.0


def audit_keep_days() -> int:
    """Dias de trilha de auditoria a manter. Padrão 0: guarda tudo, não apaga nada."""
    try:
        return max(0, int(os.getenv("DASH_AUDIT_KEEP_DAYS", "0")))
    except ValueError:
        return 0


def inbox_dir() -> Path | None:
    """Pasta de entrada das planilhas. Local: ``data/entrada`` por padrão. Produção: só se ``DASH_INBOX_DIR`` existir."""
    raw = os.getenv("DASH_INBOX_DIR", "").strip()
    if raw.lower() in ("0", "off", "desligado"):
        return None
    if raw:
        return Path(raw)
    # Relativo à raiz do projeto, como o banco (local_db.DEFAULT_DB_PATH), e não à pasta de onde
    # o servidor foi iniciado.
    return None if is_production() else Path(__file__).resolve().parents[3] / "data" / "entrada"


def inbox_interval_minutes() -> float:
    """De quantos em quantos minutos a pasta é lida sozinha. Padrão 0 (desligado; o botão Sincronizar continua):
    os scripts ``iniciar`` ligam com 5 minutos, para testes e servidores não lerem pastas por conta própria."""
    try:
        return max(0.0, float(os.getenv("DASH_INBOX_INTERVAL_MINUTES", "0")))
    except ValueError:
        return 0.0


def inbox_scope() -> tuple[str, str]:
    """Workspace e perfil em que a pasta publica (o padrão do app)."""
    return (os.getenv("DASH_INBOX_WORKSPACE", "ws_principal").strip() or "ws_principal",
            os.getenv("DASH_INBOX_PROFILE", "loja_oficial").strip() or "loja_oficial")
