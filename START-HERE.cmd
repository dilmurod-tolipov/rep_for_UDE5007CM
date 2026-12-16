@echo off
rem ---------------------------------------------------------------------
rem  City Library — start the application.
rem
rem  Double-click this file, or run  .\START-HERE.cmd  in a terminal.
rem
rem  Why this file exists: Windows disables PowerShell scripts by default,
rem  and npm is installed as a PowerShell script, so typing "npm install"
rem  in PowerShell fails on a machine that has never been used for
rem  development. A .cmd file runs through the Command Prompt, which has
rem  no such policy, so this works everywhere without changing a single
rem  setting on the computer.
rem ---------------------------------------------------------------------

setlocal
cd /d "%~dp0"

echo.
echo   City Library
echo   ----------------------------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   Node.js is not installed, or this window was opened before it
  echo   was installed.
  echo.
  echo   Install the LTS version from https://nodejs.org, then close this
  echo   window, open the folder again and run this file again.
  echo.
  pause
  exit /b 1
)

rem PostgreSQL refuses to run under an account with administrative rights,
rem as a deliberate safety measure of its own. Caught here, because left to
rem itself it fails several steps later with a half-built database behind it.
net session >nul 2>&1
if %errorlevel%==0 (
  echo   This window is running as administrator, and PostgreSQL refuses
  echo   to start that way. It is a safety rule of PostgreSQL's own, not
  echo   a problem with this project.
  echo.
  echo   Close this window. Open the folder in File Explorer and
  echo   double-click START-HERE.cmd, without "Run as administrator".
  echo   Nothing here needs administrator rights.
  echo.
  if exist ".localdb\" (
    echo   Also delete the .localdb folder first: it was created by the
    echo   administrator account and is no use to a normal one.
    echo.
  )
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node --version') do set NODE_VERSION=%%v
echo   Node.js %NODE_VERSION%

if not exist "node_modules\" (
  echo.
  echo   -^> Installing what the application needs ^(once only^)...
  echo.
  call npm.cmd install --no-audit --no-fund --loglevel=error
  if errorlevel 1 (
    echo.
    echo   The install did not finish. The usual cause is no internet
    echo   connection, or a network that blocks npm.
    echo.
    pause
    exit /b 1
  )
)

node "scripts\start-here.js"
set EXIT_CODE=%errorlevel%

echo.
if not "%EXIT_CODE%"=="0" (
  echo   It stopped with an error. The lines above say why.
  echo.
)
pause
exit /b %EXIT_CODE%
