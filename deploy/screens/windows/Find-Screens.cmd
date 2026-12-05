@echo off
setlocal
title Food Hub - Reperer le relais de ce PC
powershell.exe -NoLogo -NoProfile -File "%~dp0Find-Screens.ps1"
set "locatorExit=%ERRORLEVEL%"
if not "%locatorExit%"=="0" (
  echo Le localisateur a echoue. Vous pouvez ouvrir %%LOCALAPPDATA%%\FoodHubScreens dans l'Explorateur.
  echo Si le dossier est absent, cherchez FoodHub Screens dans la Bibliotheque du Planificateur de taches.
)
echo.
pause
exit /b %locatorExit%
