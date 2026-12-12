# Sobe backend (8000) e frontend (5173) com um comando só; Ctrl+C encerra os dois.
# Uso: npm run dev:all   (ou: powershell -File scripts/dev.ps1)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Test-Port([int]$port) {
  [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

function Stop-Port([int]$port) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
}

$frontend = $null
$startedBackend = $false
$startedFrontend = $false
try {
  if (Test-Port 8000) {
    Write-Host 'Backend ja esta na porta 8000 - reutilizando.'
  } else {
    $backend = Start-Process python -ArgumentList '-m', 'uvicorn', 'backend.app.main:app', '--reload', '--port', '8000' -NoNewWindow -PassThru
    $startedBackend = $true
    $healthy = $false
    foreach ($attempt in 1..30) {
      try {
        $null = Invoke-RestMethod 'http://127.0.0.1:8000/health' -TimeoutSec 2
        $healthy = $true
        break
      } catch {
        Start-Sleep -Seconds 1
      }
    }
    if (-not $healthy) {
      throw 'O backend nao respondeu em http://127.0.0.1:8000/health em 30s. Veja a saida do uvicorn acima.'
    }
    Write-Host 'Backend pronto em http://127.0.0.1:8000'
  }

  if (Test-Port 5173) {
    Write-Host 'A porta 5173 ja esta ocupada: o Vite vai avisar a porta real (5174, 5175...). O ponto critico e o backend na 8000.'
  }
  $frontend = Start-Process 'npm.cmd' -ArgumentList 'run', 'dev' -NoNewWindow -PassThru
  $startedFrontend = $true
  Write-Host 'Dash Analytics: http://localhost:5173  (Ctrl+C encerra backend e frontend)'
  $frontend.WaitForExit()
} finally {
  if ($startedFrontend) { Stop-Port 5173 }
  if ($startedBackend) { Stop-Port 8000 }
  if ($frontend) { Stop-Process -Id $frontend.Id -Force -ErrorAction SilentlyContinue }
}
