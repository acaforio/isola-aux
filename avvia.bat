@echo off
rem Isola Aux - avvio (modalita' sviluppo): prepara l'interfaccia e apre l'app.
rem Il backend Python parte e si chiude insieme all'app.
cd /d "%~dp0"
title Isola Aux
echo.
echo   Isola Aux: preparo l'app, un momento...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command ". .\scripts\env.ps1; npm.cmd run -s build; if ($LASTEXITCODE -ne 0) { Write-Host 'Preparazione non riuscita: vedi i messaggi qui sopra.'; exit 1 }; Start-Process -FilePath .\node_modules\electron\dist\electron.exe -ArgumentList '.'"
if errorlevel 1 pause
