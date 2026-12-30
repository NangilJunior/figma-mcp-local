@echo off
setlocal
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0node\node.exe" set "NODE=%~dp0node\node.exe"
"%NODE%" --version >nul 2>&1
if errorlevel 1 (
  echo Node.js nao encontrado. Instale o Node.js 18 ou mais novo,
  echo ou coloque o node.exe na subpasta "node" e tente de novo.
  pause
  exit /b 1
)
chcp 65001 >nul
"%NODE%" setup.mjs --install %*
pause
