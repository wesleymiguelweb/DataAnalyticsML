@echo off
title Verificar Dash Analytics
cd /d "%~dp0"
echo ========================================================
echo  Verificando integridade do Dash Analytics
echo ========================================================
echo.
call npm run test:all
if %ERRORLEVEL% EQU 0 (
  echo.
  echo [SUCESSO] Todos os testes e verificacoes passaram com 100%% de sucesso!
) else (
  echo.
  echo [AVISO] Houve falhas na verificacao. Confira os logs acima.
)
echo.
pause
