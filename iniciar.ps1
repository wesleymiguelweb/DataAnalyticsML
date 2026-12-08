<#
  Inicia o Dash Analytics no seu computador (uso pessoal, sem hospedagem e sem custo).

    .\iniciar.ps1         Só neste computador: http://localhost:8000 (sem senha)
    .\iniciar.ps1 -Rede   Também no celular ou notebook na mesma rede Wi-Fi, com login

  Na primeira vez cria o ambiente Python (.venv), instala as dependências e compila a interface.
  Depois só recompila quando o código muda. Os dados ficam em data\sqlite\app.db.
  Guia: docs\DEPLOY.md (seção "Uso pessoal sem custo").
#>
param([switch]$Rede, [int]$Porta = 8000)
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

function Find-Python {
  foreach ($cmd in @('py', 'python', 'python3')) {
    if (Get-Command $cmd -ErrorAction SilentlyContinue) { return $cmd }
  }
  throw 'Python 3.11 ou mais novo não encontrado. Instale em https://www.python.org/downloads/ (marque "Add python.exe to PATH").'
}

# 1. Ambiente Python
$venvPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path $venvPython)) {
  $py = Find-Python
  Write-Host 'Criando o ambiente Python (.venv)...'
  if ($py -eq 'py') { & py -3 -m venv .venv } else { & $py -m venv .venv }
  if ($LASTEXITCODE -ne 0) { throw 'Não foi possível criar o ambiente Python.' }
}
$stamp = Join-Path $PSScriptRoot '.venv\.requirements-instalados'
if (-not (Test-Path $stamp) -or (Get-Item 'requirements.txt').LastWriteTime -gt (Get-Item $stamp).LastWriteTime) {
  Write-Host 'Instalando as dependências Python (só na primeira vez ou quando mudarem)...'
  & $venvPython -m pip install -r requirements.txt
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao instalar as dependências Python.' }
  New-Item -ItemType File -Force -Path $stamp | Out-Null
}

# 2. Interface: compila quando não existe ou quando o código é mais novo que a última compilação
$index = Join-Path $PSScriptRoot 'dist\index.html'
$needBuild = -not (Test-Path $index)
if (-not $needBuild) {
  $built = (Get-Item $index).LastWriteTime
  $newer = Get-ChildItem -Path 'src', 'frontend\contracts', 'index.html', 'package.json' -Recurse -File |
    Where-Object { $_.LastWriteTime -gt $built } | Select-Object -First 1
  $needBuild = $null -ne $newer
}
if ($needBuild) {
  if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'Node.js não encontrado. Instale a versão LTS em https://nodejs.org/' }
  if (-not (Test-Path 'node_modules')) {
    Write-Host 'Instalando as dependências da interface...'
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Falha no npm ci.' }
  }
  Write-Host 'Compilando a interface...'
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar a interface.' }
}

# 3. Servidor
$env:FRONTEND_DIST = Join-Path $PSScriptRoot 'dist'
# Backup automático diário enquanto o app está aberto. Aponte para uma pasta do OneDrive ou Google Drive
# (ex.: $env:DASH_BACKUP_DIR = "$HOME\OneDrive\DashBackups") para ter cópia fora do computador.
if (-not $env:DASH_BACKUP_DIR) { $env:DASH_BACKUP_DIR = Join-Path $PSScriptRoot 'data\backups' }
# Pasta de entrada: solte as exportações do Mercado Livre aqui; o app publica o que reconhece a cada 5 minutos.
if (-not $env:DASH_INBOX_DIR) { $env:DASH_INBOX_DIR = Join-Path $PSScriptRoot 'data\entrada' }
if (-not $env:DASH_INBOX_INTERVAL_MINUTES) { $env:DASH_INBOX_INTERVAL_MINUTES = '5' }
New-Item -ItemType Directory -Force -Path $env:DASH_INBOX_DIR | Out-Null
Write-Host "Pasta de entrada das planilhas: $env:DASH_INBOX_DIR"
$hostAddr = '127.0.0.1'
if ($Rede) {
  # Na rede o login é obrigatório. Sem HTTPS na rede de casa, o cookie não pode exigir HTTPS.
  $hostAddr = '0.0.0.0'
  $env:APP_ENV = 'production'
  $env:SESSION_COOKIE_SECURE = 'false'
  $operators = & $venvPython -c "from backend.app.core.local_db import LocalStore; s = LocalStore(); s.initialize(); print(len(s.list_operators()))"
  if ([int]$operators -eq 0) {
    $secure = Read-Host 'Crie a senha do administrador (usuário admin, mínimo 8 caracteres)' -AsSecureString
    $env:DASH_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
  }
  $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
    Select-Object -First 1).IPAddress
  if ($ip) { Write-Host "No celular, na mesma rede Wi-Fi: http://$($ip):$Porta" }
}
Write-Host "Dash Analytics em http://localhost:$Porta  (Ctrl+C para parar)"
Start-Job -ScriptBlock { param($url) Start-Sleep -Seconds 5; Start-Process $url } -ArgumentList "http://localhost:$Porta" | Out-Null
& $venvPython -m uvicorn backend.app.main:app --host $hostAddr --port $Porta
