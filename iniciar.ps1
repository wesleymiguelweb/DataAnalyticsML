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

# Versões do Python com pacote pronto (wheel) para TODAS as dependências do requirements.txt no Windows.
# Verificado: 3.12, 3.13 e 3.14. O 3.15 ainda não tem pacote do pandas/numpy/pyyaml fixados, e o pip
# tentaria compilar do código-fonte (exige Visual Studio e falha). O 3.11 não serve para o numpy fixado.
$PythonMenorMin = 12
$PythonMenorMax = 14

# Devolve "3.13" se o executável for um Python suportado; senão $null. Nunca derruba o script.
function Get-PythonSuportado {
  param([string]$Exe, [string[]]$ExeArgs = @())
  $antes = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $saida = & $Exe @ExeArgs -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
    $codigo = $LASTEXITCODE
  } catch {
    return $null
  } finally {
    $ErrorActionPreference = $antes
  }
  if ($codigo -ne 0 -or -not $saida) { return $null }
  $versao = ("$saida").Trim()
  if ($versao -match '^3\.(\d+)$') {
    $menor = [int]$Matches[1]
    if ($menor -ge $PythonMenorMin -and $menor -le $PythonMenorMax) { return $versao }
  }
  return $null
}

# Procura o Python suportado preferindo o 3.13 (o mais testado). Devolve Exe, ExeArgs e Versao.
function Find-Python {
  # Só caminhos de executáveis já instalados. Não usa "py -3.13": o gerenciador novo do Python pode
  # perguntar se quer instalar a versão que falta e deixaria o script parado esperando resposta.
  $caminhos = @()
  foreach ($v in @('313', '314', '312')) {
    $dotted = $v.Insert(1, '.')
    # Instalador do python.org / winget (por usuário ou para todos) e gerenciador novo (py install).
    $caminhos += (Join-Path $env:LOCALAPPDATA "Programs\Python\Python$v\python.exe")
    $caminhos += (Join-Path $env:ProgramFiles "Python$v\python.exe")
    $caminhos += (Join-Path $env:LOCALAPPDATA "Python\pythoncore-$dotted-64\python.exe")
  }
  if (Get-Command py -ErrorAction SilentlyContinue) {
    # "py -0p" só lista o que já está instalado, com o caminho de cada Python.
    $antes = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $lista = & py '-0p' 2>$null } catch { $lista = @() } finally { $ErrorActionPreference = $antes }
    foreach ($linha in @($lista)) {
      if ("$linha" -match '([A-Za-z]:\\[^\r\n]*?python[0-9.]*\.exe)\s*$') { $caminhos += $Matches[1] }
    }
  }
  foreach ($cmd in @('python', 'python3')) {
    $achado = Get-Command $cmd -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($achado) { $caminhos += $achado.Source }
  }
  $vistos = @{}
  $achados = @()
  foreach ($exe in $caminhos) {
    if (-not $exe -or $vistos.ContainsKey($exe) -or -not (Test-Path $exe)) { continue }
    $vistos[$exe] = $true
    $versao = Get-PythonSuportado -Exe $exe
    if ($versao) { $achados += [pscustomobject]@{ Exe = $exe; ExeArgs = @(); Versao = $versao } }
  }
  if ($achados.Count -gt 0) {
    # Prefere 3.13, depois 3.14, depois 3.12.
    foreach ($preferido in @('3.13', '3.14', '3.12')) {
      $melhor = $achados | Where-Object { $_.Versao -eq $preferido } | Select-Object -First 1
      if ($melhor) { return $melhor }
    }
  }
  throw @'
Não encontrei um Python compatível (3.12, 3.13 ou 3.14).
O Python mais novo (3.15) ainda não tem pacotes prontos das bibliotecas usadas (pandas, numpy), então a instalação falha.
Instale o Python 3.13 (pode manter o que já tem). Em um PowerShell, rode UM destes comandos:
    winget install -e --id Python.Python.3.13
    py install 3.13
Ou baixe em https://www.python.org/downloads/windows/ (marque "Add python.exe to PATH").
Depois feche esta janela e abra o iniciar.bat de novo.
'@
}

# 1. Ambiente Python
$venvPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (Test-Path $venvPython) {
  # Um .venv criado por outro Python (ex.: 3.15, de uma tentativa que falhou) não serve: recria.
  if (-not (Get-PythonSuportado -Exe $venvPython)) {
    Write-Host 'O ambiente .venv foi criado com um Python incompatível. Recriando com um Python suportado...'
    Remove-Item -Recurse -Force (Join-Path $PSScriptRoot '.venv')
  }
}
if (-not (Test-Path $venvPython)) {
  $py = Find-Python
  Write-Host "Criando o ambiente Python (.venv) com o Python $($py.Versao)..."
  $pyArgs = $py.ExeArgs
  & $py.Exe @pyArgs -m venv .venv
  if ($LASTEXITCODE -ne 0) { throw 'Não foi possível criar o ambiente Python.' }
}
$stamp = Join-Path $PSScriptRoot '.venv\.requirements-instalados'
if (-not (Test-Path $stamp) -or (Get-Item 'requirements.txt').LastWriteTime -gt (Get-Item $stamp).LastWriteTime) {
  Write-Host 'Instalando as dependências Python (só na primeira vez ou quando mudarem)...'
  # --only-binary: usa só pacotes prontos. Nunca tenta compilar (o que exigiria Visual Studio e falharia).
  & $venvPython -m pip install --disable-pip-version-check '--only-binary=:all:' -r requirements.txt
  if ($LASTEXITCODE -ne 0) {
    throw 'Falha ao instalar as dependências Python. Confira a conexão com a internet. Se persistir, apague a pasta .venv e rode de novo.'
  }
  New-Item -ItemType File -Force -Path $stamp | Out-Null
}

# 2. Interface: compila quando não existe ou quando o código é mais novo que a última compilação
$index = Join-Path $PSScriptRoot 'dist\index.html'
$needBuild = -not (Test-Path $index)
if (-not $needBuild) {
  $built = (Get-Item $index).LastWriteTime
  # Diretórios e arquivos separados: misturar os dois num Get-ChildItem só, com -Recurse,
  # faz o PowerShell varrer a raiz do projeto e morrer na primeira pasta sem permissão
  # (ex.: .pytest_cache), antes de o servidor subir.
  $fontes = @()
  foreach ($pasta in @('src', 'frontend\contracts')) {
    $fontes += Get-ChildItem -Path $pasta -Recurse -File -ErrorAction SilentlyContinue
  }
  $fontes += Get-Item 'index.html', 'package.json' -ErrorAction SilentlyContinue
  $newer = $fontes | Where-Object { $_.LastWriteTime -gt $built } | Select-Object -First 1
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
