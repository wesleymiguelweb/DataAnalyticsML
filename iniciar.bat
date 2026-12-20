@echo off
title Dash Analytics
cd /d "%~dp0"
echo ========================================================
echo  Iniciando Dash Analytics (http://localhost:3000)
echo ========================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0iniciar.ps1" %*
if %ERRORLEVEL% NEQ 0 (
  echo.
  echo Erro ao iniciar. Pressione qualquer tecla para fechar.
  pause >nul
)
