#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PYTHON="python3"
if [[ -x ".venv/bin/python" ]]; then
    PYTHON=".venv/bin/python"
fi

SKIP_CHECK=0
for arg in "$@"; do
    if [[ "$arg" == "-h" || "$arg" == "--help" ]]; then
        SKIP_CHECK=1
        break
    fi
done

if [[ "$SKIP_CHECK" -eq 0 ]] && ! "$PYTHON" -c "import socketio, pynput, PIL, vlc, requests" >/dev/null 2>&1; then
    if [[ ! -x ".venv/bin/python" ]]; then
        echo "[PyScan] Création de l'environnement virtuel .venv..."
        python3 -m venv .venv
        PYTHON=".venv/bin/python"
    fi
    echo "[PyScan] Installation des dépendances manquantes..."
    "$PYTHON" -m pip install -r "$SCRIPT_DIR/requirements.txt"
fi

echo "[PyScan] Démarrage en mode LOCAL TEST (http://localhost:3000/)..."
exec "$PYTHON" "$SCRIPT_DIR/pyscan.py" --local "$@"
