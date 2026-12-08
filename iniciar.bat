@echo off
rem Duplo clique para abrir o Dash Analytics. Para usar no celular na mesma rede: iniciar.bat -Rede
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0iniciar.ps1" %*
pause
