@echo off
rem Duplo clique para conferir se esta tudo pronto (Python, interface, banco, backup, pasta de entrada).
rem Nao altera nada: so le e diz o que fazer quando algo esta faltando.
setlocal
set "PY=%~dp0.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" "%~dp0scripts\verificar.py" %*
pause
