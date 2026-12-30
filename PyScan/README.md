# PyScan

Client desktop multi-OS (**Windows**, **macOS**, **Linux**) pour le scan code-barres et le suivi des passages.

## Prérequis système

- **Python 3.10+**
- **Tkinter** (`python3-tk` sous Debian/Ubuntu, `python3-tkinter` sous Fedora ; inclus sous Windows/macOS)
- **VLC / libvlc** (`sudo apt install vlc`, `sudo dnf install vlc`, `brew install --cask vlc`, ou [videolan.org/vlc](https://www.videolan.org/vlc/))

Les dépendances Python (`requirements.txt`) sont vérifiées et installées automatiquement au premier lancement.

## Lancement

- **Production** (`https://foyerlycee.stemariebeaucamps.fr/`, `save.txt`, mise à jour auto active) :
  - Windows : `run.bat`
  - Linux / macOS : `./run.sh`
- **Local test** (`http://localhost:3000/`, `save_local.txt`, mise à jour auto désactivée) :
  - Windows : `run_local.bat`
  - Linux / macOS : `./run_local.sh`

Options utiles : `--server-url URL`, `--no-profiles-download`, `--shift-digits` (mode Appel AZERTY).

> Sur **macOS**, autorisez Python/Terminal dans *Accessibilité* et *Surveillance de l'entrée* pour la capture globale de la douchette (sinon mode secours fenêtre focalisée).
