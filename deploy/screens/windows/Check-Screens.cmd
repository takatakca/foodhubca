@echo off
setlocal
title Food Hub - Releve local des ecrans
powershell.exe -NoLogo -NoProfile -File "%~dp0Check-Screens.ps1"
set "checkExit=%ERRORLEVEL%"
if not "%checkExit%"=="0" echo Releve non enregistre. Verifiez le message ci-dessus. / No report saved. See the message above.
echo.
pause
exit /b %checkExit%
