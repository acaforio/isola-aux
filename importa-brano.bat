@echo off
rem Isola Aux - importa e separa un brano (Fase 1, senza interfaccia grafica)
rem Uso: trascina un file audio/video su questo file, oppure aprilo e incolla il percorso di un file.
cd /d "%~dp0"
set "SORGENTE=%~1"
if "%SORGENTE%"=="" set /p "SORGENTE=Percorso del file: "
if "%SORGENTE%"=="" goto :eof
echo.
echo Elaborazione in corso (circa 2 minuti per un brano di 4-5 minuti)...
powershell -NoProfile -ExecutionPolicy Bypass -Command ". .\scripts\env.ps1; python -m isola_aux importa $env:SORGENTE"
echo.
echo I brani elaborati sono in: %~dp0data\brani
pause
