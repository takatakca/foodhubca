@echo off
setlocal
title Food Hub - Reperer le relais de ce PC
powershell.exe -NoLogo -NoProfile -File "%~dp0Find-Screens.ps1"
echo.
pause
