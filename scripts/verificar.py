"""Verificação de prontidão do Dash Analytics: diz o que está pronto e o que falta.

    python scripts/verificar.py          # relatório em português
    python scripts/verificar.py --json   # mesmo relatório, legível por máquina

Serve justamente quando o app NÃO sobe — aí a tela de Administração não ajuda. Cada
item traz o que fazer quando está errado. Só leitura: não cria, não apaga e não migra
nada (o banco é aberto em modo somente leitura).

Sai com 1 se houver algum item impeditivo; avisos não derrubam o código de saída.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sqlite3
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:  # permite rodar como `python scripts/verificar.py`
    sys.path.insert(0, str(ROOT))

OK, AVISO, ERRO = "ok", "aviso", "erro"


def _item(nivel: str, titulo: str, detalhe: str, acao: str = "") -> dict[str, str]:
    return {"nivel": nivel, "titulo": titulo, "detalhe": detalhe, "acao": acao}


def _python() -> dict[str, str]:
    major, minor = sys.version_info[:2]
    versao = f"{major}.{minor}.{sys.version_info[2]}"
    if major == 3 and 12 <= minor <= 14:
        return _item(OK, "Python", f"{versao} (suportado)")
    return _item(
        ERRO, "Python", f"{versao} fora da faixa suportada (3.12 a 3.14)",
        "Instale o Python 3.13: winget install -e --id Python.Python.3.13",
    )


def _dependencias() -> dict[str, str]:
    faltando = []
    for modulo in ("fastapi", "uvicorn", "pydantic", "openpyxl", "duckdb", "numpy", "scipy"):
        try:
            __import__(modulo)
        except ImportError:
            faltando.append(modulo)
    if not faltando:
        return _item(OK, "Dependências Python", "todas instaladas")
    return _item(
        ERRO, "Dependências Python", "faltam: " + ", ".join(faltando),
        "Rode iniciar.bat (cria o .venv e instala) ou: pip install -r requirements.txt",
    )


def _node() -> dict[str, str]:
    npm = shutil.which("npm")
    if npm is None:
        return _item(
            AVISO, "Node.js", "não encontrado",
            "Só é preciso para recompilar a interface. Instale o LTS em https://nodejs.org/",
        )
    try:
        versao = subprocess.run([npm, "--version"], capture_output=True, text=True, timeout=30).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        versao = "?"
    modules = "com node_modules" if (ROOT / "node_modules").is_dir() else "sem node_modules"
    return _item(OK, "Node.js", f"npm {versao}, {modules}")


def _interface() -> dict[str, str]:
    index = ROOT / "dist" / "index.html"
    if not index.is_file():
        return _item(
            ERRO, "Interface compilada", "dist/index.html não existe",
            "Rode iniciar.bat (compila sozinho) ou: npm run build",
        )
    compilada = datetime.fromtimestamp(index.stat().st_mtime).astimezone()
    mais_novos = [
        p for p in (ROOT / "src").rglob("*")
        if p.is_file() and p.stat().st_mtime > index.stat().st_mtime
    ]
    if mais_novos:
        return _item(
            AVISO, "Interface compilada",
            f"compilada em {compilada:%d/%m/%Y %H:%M}, mas {len(mais_novos)} arquivo(s) de código são mais novos",
            "Rode iniciar.bat (recompila quando o código muda) ou: npm run build",
        )
    return _item(OK, "Interface compilada", f"{compilada:%d/%m/%Y %H:%M}")


def _banco() -> list[dict[str, str]]:
    from backend.app.core.local_db import SCHEMA_VERSION, LocalStore

    store = LocalStore()
    caminho = store.db_path
    if not caminho.exists():
        return [_item(
            AVISO, "Banco de dados", f"ainda não existe em {caminho}",
            "É criado na primeira vez que o app sobe. Nada a fazer.",
        )]
    tamanho = caminho.stat().st_size
    gravado = store.schema_version_on_disk()
    itens = [_item(OK, "Banco de dados", f"{caminho} ({tamanho:,} B)".replace(",", "."))]
    if gravado != SCHEMA_VERSION:
        itens.append(_item(
            AVISO, "Versão da estrutura", f"no arquivo {gravado}, o programa espera {SCHEMA_VERSION}",
            "A migração é aplicada no próximo start, com cópia de segurança antes.",
        ))
    else:
        itens.append(_item(OK, "Versão da estrutura", SCHEMA_VERSION))

    connection = sqlite3.connect(f"file:{caminho}?mode=ro", uri=True)
    try:
        def conta(tabela: str) -> int:
            try:
                return int(connection.execute(f'SELECT COUNT(*) FROM "{tabela}"').fetchone()[0])
            except sqlite3.Error:
                return 0

        lotes, fatos_ads, fatos = conta("import_batches"), conta("ads_metrics_daily"), conta("silver_facts")
        operadores, auditoria = conta("local_operators"), conta("audit_log")
        if lotes == 0:
            itens.append(_item(
                AVISO, "Dados importados", "nenhum lote de planilha publicado",
                "Importe em Dados › Importar planilhas, ou solte os arquivos na pasta de entrada.",
            ))
        else:
            itens.append(_item(
                OK, "Dados importados",
                f"{lotes} lote(s); {fatos_ads} linha(s) de Ads e {fatos} de vendas",
            ))
        itens.append(_item(OK, "Trilha de auditoria", f"{auditoria} evento(s)"))
        if operadores == 0:
            itens.append(_item(
                AVISO, "Acesso", "nenhum operador cadastrado — o app abre sem senha",
                "Sem senha só é seguro no seu computador. Para a rede, use iniciar.bat -Rede.",
            ))
        else:
            itens.append(_item(OK, "Acesso", f"{operadores} operador(es) cadastrado(s)"))
    finally:
        connection.close()
    return itens


def _backups() -> dict[str, str]:
    from backend.app.core.runtime import backup_dir, backup_interval_hours, backup_keep

    destino = backup_dir() or ROOT / "data" / "backups"
    configurado = bool(os.getenv("DASH_BACKUP_DIR", "").strip())
    copias = sorted(destino.glob("app-*.db")) if destino.exists() else []
    if not copias:
        return _item(
            AVISO, "Backup automático", f"nenhuma cópia em {destino}",
            "A cópia é gravada enquanto o app está aberto (iniciar.bat). Para guardar fora do "
            "computador, aponte DASH_BACKUP_DIR para uma pasta do OneDrive ou Google Drive.",
        )
    recente = copias[-1]
    idade_h = (datetime.now(UTC).timestamp() - recente.stat().st_mtime) / 3600
    detalhe = (f"{len(copias)} cópia(s) em {destino}; a mais recente tem {idade_h:.0f}h "
               f"(mantém {backup_keep()}, a cada {backup_interval_hours():.0f}h)")
    if not configurado:
        detalhe += " — está no mesmo disco do banco"
    nivel = OK if idade_h <= backup_interval_hours() * 2 else AVISO
    acao = "" if nivel == OK else "Abra o app por alguns minutos para gerar uma cópia nova."
    return _item(nivel, "Backup automático", detalhe, acao)


def _entrada() -> dict[str, str]:
    from backend.app.core.runtime import inbox_dir, inbox_interval_minutes

    pasta = inbox_dir()
    if pasta is None:
        return _item(AVISO, "Pasta de entrada", "desligada", "Defina DASH_INBOX_DIR para ligar.")
    if not pasta.exists():
        return _item(
            AVISO, "Pasta de entrada", f"{pasta} ainda não existe",
            "É criada quando o app sobe pelo iniciar.bat.",
        )
    pendentes = [p for p in pasta.iterdir() if p.is_file() and p.suffix.lower() in {".xlsx", ".csv"}]
    intervalo = inbox_interval_minutes()
    quando = f"a cada {intervalo:.0f} min" if intervalo else "só quando você mandar"
    return _item(OK, "Pasta de entrada", f"{pasta} com {len(pendentes)} arquivo(s), lida {quando}")


def _porta(porta: int = 8000) -> dict[str, str]:
    import socket

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(1.0)
        ocupada = sock.connect_ex(("127.0.0.1", porta)) == 0
    if not ocupada:
        return _item(OK, f"Porta {porta}", "livre")
    try:
        import urllib.request

        with urllib.request.urlopen(f"http://127.0.0.1:{porta}/health", timeout=3) as resposta:
            corpo = json.loads(resposta.read())
        return _item(OK, f"Porta {porta}", f"o Dash Analytics já está no ar (versão {corpo.get('version')})")
    except Exception:  # noqa: BLE001 - qualquer falha aqui significa "é outro programa"
        return _item(
            ERRO, f"Porta {porta}", "ocupada por outro programa",
            f"Descubra quem com: Get-NetTCPConnection -LocalPort {porta} -State Listen",
        )


def coletar() -> list[dict[str, str]]:
    itens = [_python(), _dependencias(), _node(), _interface()]
    itens.extend(_banco())
    itens.extend([_backups(), _entrada(), _porta()])
    return itens


def main() -> int:
    parser = argparse.ArgumentParser(description="Verificação de prontidão do Dash Analytics")
    parser.add_argument("--json", action="store_true", help="saída legível por máquina")
    args = parser.parse_args()

    itens = coletar()
    if args.json:
        print(json.dumps({"itens": itens}, ensure_ascii=False, indent=2))
    else:
        marca = {OK: "[ok]   ", AVISO: "[aviso]", ERRO: "[erro] "}
        print("Verificação do Dash Analytics\n")
        for item in itens:
            print(f"{marca[item['nivel']]} {item['titulo']}: {item['detalhe']}")
            if item["acao"]:
                print(f"         → {item['acao']}")
        erros = sum(1 for i in itens if i["nivel"] == ERRO)
        avisos = sum(1 for i in itens if i["nivel"] == AVISO)
        print(f"\n{len(itens)} itens: {len(itens) - erros - avisos} ok, {avisos} aviso(s), {erros} erro(s)")
        if erros:
            print("Resolva os itens marcados como erro antes de abrir o app.")
    return 1 if any(i["nivel"] == ERRO for i in itens) else 0


if __name__ == "__main__":
    raise SystemExit(main())
