<#
  Inicia o Dash Analytics no Windows (Node.js + Vite + Express).
  Uso:
    .\iniciar.ps1
    .\iniciar.ps1 -Porta 3000
#>
param([int]$Porta = 3000)
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

Write-Host "========================================================" -ForegroundColor Cyan
Write-Host " Dash Analytics — Gestão e Inteligência Financeira ML" -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Verifica Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[ERRO] Node.js não foi encontrado no seu computador." -ForegroundColor Red
  Write-Host "Para utilizar o Dash Analytics, baixe e instale a versão LTS do Node.js:" -ForegroundColor Yellow
  Write-Host "  👉 https://nodejs.org/" -ForegroundColor White
  Write-Host "Após a instalação, abra este arquivo novamente." -ForegroundColor Yellow
  Read-Host "Pressione Enter para fechar"
  exit 1
}

# 2. Verifica npm
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host "[ERRO] O comando npm não foi encontrado no PATH." -ForegroundColor Red
  Read-Host "Pressione Enter para fechar"
  exit 1
}

$nodeVer = (node -v).Trim()
$verOk = [version]($nodeVer.TrimStart("v").Split("-")[0]) -ge [version]"22.13"
if (-not $verOk) {
  Write-Host "[ERRO] O app precisa do Node.js 22.13 ou mais novo. Instalado: $nodeVer" -ForegroundColor Red
  Write-Host "Baixe a versão LTS em https://nodejs.org/" -ForegroundColor Yellow
  Read-Host "Pressione Enter para fechar"
  exit 1
}
Write-Host "✔ Node.js detectado: $nodeVer" -ForegroundColor Green

# 3. Instalação inicial de dependências se necessário
if (-not (Test-Path 'node_modules')) {
  Write-Host "Instalando dependências do projeto pela primeira vez (npm install)..." -ForegroundColor Yellow
  npm install
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERRO] Falha ao instalar as dependências via npm install." -ForegroundColor Red
    Read-Host "Pressione Enter para fechar"
    exit 1
  }
}

# 4. Garante pasta de dados local
if (-not (Test-Path 'data')) {
  New-Item -ItemType Directory -Force -Path 'data' | Out-Null
}

$env:PORT = "$Porta"

Write-Host ""
Write-Host "🚀 Iniciando servidor em http://localhost:$Porta" -ForegroundColor Green
Write-Host "   (Pressione Ctrl+C a qualquer momento para encerrar)" -ForegroundColor Gray
Write-Host ""

# Abre o navegador automaticamente após 3 segundos
Start-Job -ScriptBlock {
  param($url)
  Start-Sleep -Seconds 3
  Start-Process $url
} -ArgumentList "http://localhost:$Porta" | Out-Null

npm run dev
