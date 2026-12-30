@echo off
cd /d "%~dp0"

set "PY=python"
if exist ".venv\Scripts\python.exe" set "PY=.venv\Scripts\python.exe"

"%PY%" -c "import socketio, pynput, PIL, vlc, requests, win32com" >nul 2>&1
if errorlevel 1 (
    echo [PyScan] Installation des dependances manquantes...
    "%PY%" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [PyScan] Echec de l'installation des dependances.
        pause
        exit /b 1
    )
)

echo [PyScan] Demarrage en mode LOCAL TEST (http://localhost:3000/)...
"%PY%" pyscan.py --local %*
pause
