"""PyScan desktop client (cross-platform: Windows, macOS, Linux)."""

from __future__ import annotations

import argparse
import csv
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Sequence
from zipfile import ZipFile, is_zipfile

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

DEFAULT_PROD_URL = "https://foyerlycee.stemariebeaucamps.fr/"
DEFAULT_LOCAL_URL = "http://localhost:3000/"

DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"]
MONTHS = [
    "Janvier",
    "Février",
    "Mars",
    "Avril",
    "Mai",
    "Juin",
    "Juillet",
    "Août",
    "Septembre",
    "Octobre",
    "Novembre",
    "Décembre",
]

LIST_CRENEAU = [
    "Créneau Automatique",
    "8h",
    "9h",
    "10h",
    "11h",
    "12h",
    "13h",
    "14h",
    "15h",
    "16h",
    "Hors Créneau",
]
LIST_LIEUX = [
    "Champagnat",
    "CDI",
    "DOC",
    "Aumônerie",
    "Tutorat",
    "City stade",
    "Bien-être",
    "Audio",
    "Foyer",
    "All",
]


# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------


def normalize_server_url(url: str) -> str:
    cleaned = url.strip()
    if not cleaned:
        raise ValueError("L'URL du serveur ne peut pas être vide.")
    return cleaned if cleaned.endswith("/") else f"{cleaned}/"


@dataclass(frozen=True)
class PyScanConfig:
    is_local: bool
    server_url: str
    save_file: Path
    profiles_dir: Path
    media_cache_dir: Path
    export_dir: Path
    skip_update: bool
    download_profiles: bool
    window_title: str
    ssl_verify: bool = False
    shift_before_digit: bool = False
    base_dir: Path = BASE_DIR

    @property
    def server_url_no_slash(self) -> str:
        return self.server_url.rstrip("/")

    @property
    def image_dir(self) -> Path:
        return self.base_dir / "image"

    @property
    def alert_sound(self) -> Path:
        return self.base_dir / "alert.mp3"

    @property
    def birthday_sound(self) -> Path:
        return self.base_dir / "patrick.mp3"


def load_config(argv: Sequence[str] | None = None) -> PyScanConfig:
    parser = argparse.ArgumentParser(
        prog="pyscan",
        description="Client desktop PyScan (Windows, macOS, Linux).",
    )
    parser.add_argument(
        "--local",
        action="store_true",
        default=False,
        help=f"Mode test local ({DEFAULT_LOCAL_URL}, save_local.txt, MAJ auto désactivée).",
    )
    parser.add_argument(
        "--server-url",
        default=None,
        help=f"Surcharge l'URL du backend (défauts : prod={DEFAULT_PROD_URL}, local={DEFAULT_LOCAL_URL}).",
    )
    parser.add_argument(
        "--no-profiles-download",
        action="store_true",
        default=False,
        help="Ne télécharge pas les photos de profil au démarrage.",
    )
    parser.add_argument(
        "--shift-digits",
        action="store_true",
        default=False,
        help="Envoie Shift avant chaque chiffre en mode Appel (compatibilité Windows/AZERTY).",
    )
    args = parser.parse_args(argv)

    is_local = bool(args.local)
    raw_url = args.server_url or (DEFAULT_LOCAL_URL if is_local else DEFAULT_PROD_URL)
    server_url = normalize_server_url(raw_url)
    save_file = BASE_DIR / ("save_local.txt" if is_local else "save.txt")
    profiles_dir = BASE_DIR / ("profile_picture_local" if is_local else "profile_picture")
    media_cache_dir = BASE_DIR / ("cache_local" if is_local else "cache")
    window_title = "PyScan [LOCAL TEST]" if is_local else "PyScan"

    return PyScanConfig(
        is_local=is_local,
        server_url=server_url,
        save_file=save_file,
        profiles_dir=profiles_dir,
        media_cache_dir=media_cache_dir,
        export_dir=BASE_DIR,
        skip_update=is_local,
        download_profiles=not args.no_profiles_download,
        window_title=window_title,
        ssl_verify=False,
        shift_before_digit=bool(args.shift_digits),
        base_dir=BASE_DIR,
    )


# ---------------------------------------------------------------------------
# OS helpers
# ---------------------------------------------------------------------------


def get_restart_command() -> str:
    return "run.bat" if sys.platform == "win32" else "./run.sh"


def is_wayland() -> bool:
    if not sys.platform.startswith("linux"):
        return False
    session_type = os.environ.get("XDG_SESSION_TYPE", "").strip().lower()
    return session_type == "wayland" or bool(os.environ.get("WAYLAND_DISPLAY"))


def dispatch_windows_com(app_name: str) -> Any | None:
    """Lazily dispatch a Windows COM object. Returns None outside Windows or on failure."""
    if sys.platform != "win32":
        return None
    try:
        try:
            from win32com import client  # type: ignore[import-not-found]

            return client.gencache.EnsureDispatch(app_name)
        except AttributeError:
            local_app_data = os.environ.get("LOCALAPPDATA")
            for module_name in [m.__name__ for m in list(sys.modules.values()) if m is not None]:
                if re.match(r"win32com\.gen_py\..+", module_name):
                    del sys.modules[module_name]
            if local_app_data:
                gen_py_dir = os.path.join(local_app_data, "Temp", "gen_py")
                if os.path.isdir(gen_py_dir):
                    shutil.rmtree(gen_py_dir, ignore_errors=True)
            from win32com import client  # type: ignore[import-not-found]

            return client.gencache.EnsureDispatch(app_name)
    except Exception as err:
        print(f">>> Lecteur externe COM '{app_name}' indisponible : {err}")
        return None


def _run_external_command(cmd: list[str], timeout: float = 3.0) -> bool:
    try:
        result = subprocess.run(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=timeout,
            check=False,
        )
        return result.returncode == 0
    except Exception as err:
        print(f">>> Commande lecteur externe échouée ({cmd[0]}): {err}")
        return False


def _control_external_player(action: str) -> bool:
    if sys.platform == "win32":
        itunes = dispatch_windows_com("iTunes.Application")
        if itunes is None:
            return False
        try:
            if action == "pause":
                itunes.Pause()
            else:
                itunes.Play()
            return True
        except Exception as err:
            print(f">>> Impossible d'exécuter '{action}' sur iTunes : {err}")
            return False

    if sys.platform == "darwin":
        osascript = shutil.which("osascript")
        if not osascript:
            return False
        for app_name in ("Music", "iTunes"):
            if _run_external_command([osascript, "-e", f'tell application "{app_name}" to {action}']):
                return True
        return False

    if sys.platform.startswith("linux"):
        playerctl = shutil.which("playerctl")
        if not playerctl:
            print(f">>> Lecteur externe : 'playerctl' absent, action '{action}' ignorée.")
            return False
        return _run_external_command([playerctl, action])

    return False


def pause_external_player() -> bool:
    return _control_external_player("pause")


def play_external_player() -> bool:
    return _control_external_player("play")


# ---------------------------------------------------------------------------
# Pure, testable helpers
# ---------------------------------------------------------------------------


def parse_time(h: int, m: int) -> int:
    return h * 60 + m


def parse_ban_end_date(value: Any) -> str:
    """Parse an ISO 8601 ban end date into DD/MM/YYYY without crashing on format variations."""
    if value is None:
        return "inconnue"
    if isinstance(value, datetime):
        return value.strftime("%d/%m/%Y")
    text = str(value).strip()
    if not text:
        return "inconnue"
    iso_candidate = f"{text[:-1]}+00:00" if text.endswith("Z") else text
    try:
        return datetime.fromisoformat(iso_candidate).strftime("%d/%m/%Y")
    except ValueError:
        pass
    for fmt in ("%Y-%m-%dT%H:%M:%S.%f%z", "%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt).strftime("%d/%m/%Y")
        except ValueError:
            continue
    return text


def compute_school_date(
    today: datetime, now: datetime | None = None
) -> tuple[int, int, int]:
    """Compute (week, day, day_midi) anchored on September 4th (business rule preserved)."""
    first_sept = datetime(year=today.year, month=9, day=4)
    first_sept = first_sept - timedelta(days=first_sept.weekday())
    ref_now = now if now is not None else datetime.now()
    if ref_now + timedelta(days=7) < first_sept:
        first_sept = datetime(year=today.year - 1, month=9, day=4)
        first_sept = first_sept - timedelta(days=first_sept.weekday())

    week = math.floor((today - first_sept).days / 7) + 1

    day = today.weekday()
    if day > 4:
        day = 4

    day_midi = day
    if day_midi > 2:
        day_midi -= 1
    elif day_midi == 2:
        day_midi = 5

    return week, day, day_midi


def load_save_data(save_path: Path) -> tuple[str, str, str, str, str]:
    """Read the 5-line save file (UTF-8, CRLF/LF safe). Creates it if missing."""
    save_path.parent.mkdir(parents=True, exist_ok=True)
    if not save_path.exists():
        with open(save_path, "w", encoding="utf-8"):
            pass
        return ("", "", "", "", "")

    with open(save_path, "r", encoding="utf-8", errors="replace") as file:
        lines = [file.readline().strip() for _ in range(5)]
    return (lines[0], lines[1], lines[2], lines[3], lines[4])


def write_save_data(
    save_path: Path,
    token: str,
    version: str,
    son_bool_save: str,
    mode_var_save: str,
    lieu_var_save: str,
) -> None:
    """Write the 5-line save file in UTF-8."""
    save_path.parent.mkdir(parents=True, exist_ok=True)
    with open(save_path, "w", encoding="utf-8", newline="\n") as file:
        file.write(f"{token}\n{version}\n{son_bool_save}\n{mode_var_save}\n{lieu_var_save}")


def build_export_content(
    day_name: str,
    week: int,
    today: datetime,
    users: list[dict[str, Any]],
    list11: list[dict[str, Any]],
    list12: list[dict[str, Any]],
) -> str:
    """Build the UTF-8 export text report for 11h/12h passages and birthdays."""
    dico: dict[Any, str] = {}
    for entry in users:
        uid = entry.get("uuid")
        if uid is not None:
            first_name = entry.get("first_name") or ""
            last_name = entry.get("last_name") or ""
            dico[uid] = f"{first_name} {last_name}".strip()

    def _split_slot(entries: list[dict[str, Any]]) -> tuple[list[str], list[str]]:
        inscrits: list[str] = []
        passages: list[str] = []
        for child in entries:
            if child.get("DorI") == 1:
                uid = child.get("uuid")
                label = dico.get(uid, str(uid))
                inscrits.append(label)
                if child.get("scan") == 1:
                    passages.append(label)
        return inscrits, passages

    inscrits11, passages11 = _split_slot(list11)
    inscrits12, passages12 = _split_slot(list12)

    lines: list[str] = [f"Liste de passage du {day_name} de la semaine n°{week}\n\n"]

    lines.append("\n-------Anniversaires------\n\n")
    for entry in users:
        if entry.get("birthday") == today.day and entry.get("birthmonth") == today.month:
            first_name = entry.get("first_name") or ""
            last_name = entry.get("last_name") or ""
            code_barre = entry.get("code_barre") or ""
            lines.append(f"{first_name} {last_name} {code_barre}\n")
    lines.append("\n")

    def _append_slot(title: str, inscrits: list[str], passages: list[str]) -> None:
        lines.append(f"\n-----------{title}------------\n\n")
        lines.append(f"inscrits : {len(inscrits)}\n")
        pourcent = ""
        if len(inscrits) != 0:
            pourcent = f" ({int(len(passages) / len(inscrits) * 100)}%)"
        lines.append(f"passes : {len(passages)}{pourcent}\n")

        lines.append("\n----------Passes----------\n\n")
        remaining = list(inscrits)
        for user_name in passages:
            lines.append(f"{user_name}\n")
            if user_name in remaining:
                remaining.remove(user_name)

        lines.append("\n----------Pas passes----------\n\n")
        for user_name in remaining:
            lines.append(f"{user_name}\n")

    _append_slot("11h", inscrits11, passages11)
    _append_slot("12h", inscrits12, passages12)

    return "".join(lines)


def extract_digit_from_key(key: Any) -> str | None:
    """Extract an ASCII digit '0'-'9' from a pynput key event across OSes."""
    char = getattr(key, "char", None)
    if isinstance(char, str) and len(char) == 1 and "0" <= char <= "9":
        return char

    vk = getattr(key, "vk", None)
    if isinstance(vk, int) and 96 <= vk <= 105:
        return str(vk - 96)

    key_str = str(key).replace("'", "")
    if len(key_str) == 1 and "0" <= key_str <= "9":
        return key_str
    if key_str.startswith("<") and key_str.endswith(">"):
        inner = key_str[1:-1]
        if inner.isdigit():
            code = int(inner)
            if 96 <= code <= 105:
                return str(code - 96)
    return None


def validate_zip_and_extract(zip_path: Path, dest_dir: Path, label: str) -> bool:
    """Validate a downloaded archive and extract it safely, always removing the temp file."""
    try:
        if not zip_path.exists() or not is_zipfile(zip_path):
            print(f">>> Erreur : archive ZIP invalide pour {label}.")
            return False
        dest_dir.mkdir(parents=True, exist_ok=True)
        with ZipFile(zip_path, "r") as zf:
            print(f"\n>>> {label} :")
            zf.printdir()
            print("\n>>> Extraction...")
            zf.extractall(path=dest_dir)
            print(">>> Extraction terminée.")
        return True
    except Exception as err:
        print(f">>> Erreur d'extraction ({label}) : {err}")
        return False
    finally:
        if zip_path.exists():
            try:
                zip_path.unlink()
            except OSError:
                pass


class SocketRequester:
    """Thread-safe, bounded-timeout Socket.IO request/response helper (no infinite recursion)."""

    def __init__(
        self,
        sio_client: Any,
        timeout_sec: float = 5.0,
        poll_interval: float = 0.05,
        max_retries: int = 2,
    ):
        self.sio = sio_client
        self.timeout_sec = timeout_sec
        self.poll_interval = poll_interval
        self.max_retries = max(1, int(max_retries))
        self._msg: list[tuple[str, Any]] = []
        self._lock = threading.Lock()

    def push_message(self, event: str, data: Any) -> None:
        with self._lock:
            self._msg.append((event, data))

    def _pop_event(self, event: str) -> tuple[bool, Any]:
        with self._lock:
            for idx, (evt, payload) in enumerate(self._msg):
                if evt == event:
                    del self._msg[idx]
                    return True, payload
        return False, None

    def request(self, event: str, data: Any = None, admin: bool = False) -> Any:
        if not getattr(self.sio, "connected", False):
            print(f">>> Requête '{event}' ignorée : socket non connecté.")
            return None

        namespace = "/admin" if admin else "/"
        for attempt in range(1, self.max_retries + 1):
            try:
                if admin:
                    self.sio.emit(event, data, namespace=namespace)
                else:
                    self.sio.emit(event, data)
            except Exception as err:
                print(f">>> Erreur d'émission Socket.IO pour '{event}' : {err}")
                return None

            deadline = time.monotonic() + self.timeout_sec
            while time.monotonic() < deadline:
                found, payload = self._pop_event(event)
                if found:
                    return payload
                time.sleep(self.poll_interval)

            if attempt < self.max_retries:
                print(
                    f">>> Timeout sur '{event}' (tentative {attempt}/{self.max_retries}), "
                    "nouvelle tentative..."
                )

        print(f">>> Timeout définitif sur '{event}' après {self.max_retries} tentative(s).")
        return None


def download_and_extract_zip(
    requests_mod: Any,
    url: str,
    zip_path: Path,
    dest_dir: Path,
    label: str,
    ssl_verify: bool = False,
    timeout: float = 30.0,
) -> bool:
    """Download a ZIP over HTTP with status/content validation before extracting."""
    try:
        response = requests_mod.get(
            url, allow_redirects=True, verify=ssl_verify, timeout=timeout
        )
        if response.status_code != 200:
            print(
                f">>> Téléchargement impossible ({label}) : HTTP {response.status_code} ({url})"
            )
            return False
        zip_path.parent.mkdir(parents=True, exist_ok=True)
        with open(zip_path, "wb") as file:
            file.write(response.content)
        print(">>> Téléchargement terminé.")
        return validate_zip_and_extract(zip_path, dest_dir, label)
    except Exception as err:
        print(f">>> Erreur réseau lors du téléchargement ({label}) : {err}")
        if zip_path.exists():
            try:
                zip_path.unlink()
            except OSError:
                pass
        return False


def is_admin_id_data(id_data: Any) -> bool:
    """Check safely whether id_data represents an authenticated admin account."""
    if not isinstance(id_data, dict):
        return False
    admin_level = id_data.get("admin")
    try:
        return int(admin_level) >= 1
    except (TypeError, ValueError):
        return False


# ---------------------------------------------------------------------------
# Application runtime
# ---------------------------------------------------------------------------


def main(argv: Sequence[str] | None = None) -> int:
    cfg = load_config(argv=argv)
    mode_label = "LOCAL TEST" if cfg.is_local else "PROD"

    print(f">>> Démarrage de PyScan [{mode_label}]")
    print(f">>> Serveur cible : {cfg.server_url}")
    print(f">>> Fichier de configuration : {cfg.save_file}")

    try:
        import requests
        import socketio
        import tkinter as tk
        from PIL import Image, ImageTk
        from pynput.keyboard import Controller, Key, Listener
        from tkinter import (
            BooleanVar,
            Button,
            Canvas,
            Entry,
            Label,
            Menu,
            StringVar,
            Text,
            Tk,
            Toplevel,
            filedialog,
            messagebox,
            ttk,
        )
        from tkinter.messagebox import askyesno

        import mediaplayer
    except ImportError as err:
        print(f">>> Dépendance Python manquante : {err}")
        print(f">>> Relancez '{get_restart_command()}' ou 'pip install -r requirements.txt'.")
        return 1

    token, version, son_bool_save, mode_var_save, lieu_var_save = load_save_data(cfg.save_file)

    sio = socketio.Client(
        engineio_logger=False,
        logger=False,
        ssl_verify=cfg.ssl_verify,
    )
    requester = SocketRequester(sio, timeout_sec=5.0, max_retries=2)

    is_closing = False
    refresh_timer: threading.Timer | None = None
    refresh_lock = threading.Lock()
    laser_timer: threading.Timer | None = None
    laser_lock = threading.Lock()
    keyboard_listener: Any | None = None
    pynput_active = False

    fenetre: Tk | None = None
    media_instance = mediaplayer.try_create_vlc_instance()
    media_player = media_instance.media_player_new() if media_instance is not None else None
    alert_player = media_instance.media_player_new() if media_instance is not None else None
    music_thread: MusicThreadObject | None = None

    def run_on_ui(callback) -> None:
        if is_closing or fenetre is None:
            return
        if threading.current_thread() is threading.main_thread():
            try:
                callback()
            except tk.TclError:
                pass
            return
        try:
            fenetre.after(0, callback)
        except tk.TclError:
            pass

    @sio.on("*")
    def catch_all(event, data):
        requester.push_message(event, data)

    @sio.on("*", namespace="/admin")
    def catch_all_admin(event, data):
        requester.push_message(event, data)

    @sio.on("*", namespace="/music")
    def catch_music(event, data):
        try:
            payload = data if isinstance(data, dict) else {}
            mediaplayer.set_sio(sio)
            cacher = payload.get("cacher")
            if event == "download" and fenetre is not None:
                mediaplayer.openMediaPlayer(
                    fenetre,
                    payload.get("url", ""),
                    payload.get("type"),
                    cacher,
                    output_dir=cfg.media_cache_dir,
                )
            elif event == "play":
                mediaplayer.play()
            elif event == "pause":
                mediaplayer.pause()
            elif event == "stop":
                mediaplayer.stop()
            elif event == "volume" and payload.get("volume") is not None:
                mediaplayer.volume(payload["volume"])
            elif event == "progress" and payload.get("progress") is not None:
                mediaplayer.progress(payload["progress"])
            elif event == "close":
                mediaplayer.close_media()
            elif event == "pause itunes":
                threading.Thread(target=pause_external_player, daemon=True).start()
            elif event == "play itunes":
                threading.Thread(target=play_external_player, daemon=True).start()
            if cacher is not None:
                mediaplayer.cacher(bool(cacher))
                if media_player is not None:
                    media_player.stop()
        except Exception as err:
            print(f">>> Erreur événement /music ({event}) : {err}")

    def socket_req(event: str, data: Any = None, admin: bool = False) -> Any:
        return requester.request(event, data, admin)

    try:
        sio.connect(
            cfg.server_url,
            auth={"token": token},
            namespaces=["/", "/admin", "/music"],
            wait_timeout=10,
        )
    except Exception as err:
        print(f"\n>>> Erreur de connexion au serveur : {cfg.server_url}")
        print(f">>> Détail : {err}")
        if cfg.is_local:
            print(">>> Vérifiez que le serveur local est démarré sur le port 3000 (ou passez --server-url).")
        return 1

    print("\n\n\n")
    id_data = socket_req("id_data", None, False)
    if isinstance(id_data, dict):
        print(">>> id_data: " + str(id_data.get("email", "<inconnu>")))
    if not is_admin_id_data(id_data):
        print(">>> Erreur : token non admin ou réponse invalide du serveur.")
        print(f">>> Serveur : {cfg.server_url}")
        print(f">>> Modifiez le token sur la première ligne de : {cfg.save_file}")
        try:
            sio.disconnect()
        except Exception:
            pass
        return 1

    def save_data() -> None:
        write_save_data(
            cfg.save_file,
            token,
            version,
            son_bool_save,
            mode_var_save,
            lieu_var_save,
        )

    def maj(new_version: str) -> bool:
        print(">>> Nouvelle version trouvée")
        url = f"{cfg.server_url_no_slash}/PyScan.zip?{token}"
        print(">>> Téléchargement...")
        zip_path = cfg.base_dir / "maj.zip"
        return download_and_extract_zip(
            requests,
            url,
            zip_path,
            cfg.base_dir,
            label=f"Nouvelle version ({new_version})",
            ssl_verify=cfg.ssl_verify,
        )

    if not cfg.skip_update and version != "dev":
        version_serveur = socket_req("pyScanVersion", None, True)
        if version_serveur is not None and version_serveur != version:
            new_version = str(version_serveur)
            if maj(new_version):
                version = new_version
                save_data()
                print(f"\n>>> Mise à jour installée. Relancez : {get_restart_command()}")
                try:
                    sio.disconnect()
                except Exception:
                    pass
                return 0
            print(">>> Mise à jour annulée suite à une erreur ; poursuite du démarrage.")
    elif cfg.is_local:
        print(">>> Mise à jour automatique désactivée (mode LOCAL TEST).")

    def download_profiles_pictures() -> None:
        url = f"{cfg.server_url_no_slash}/profile_picture/all"
        zip_path = cfg.base_dir / "profile_picture.zip"
        ok = download_and_extract_zip(
            requests,
            url,
            zip_path,
            cfg.profiles_dir,
            label="Téléchargement images de profil",
            ssl_verify=cfg.ssl_verify,
        )
        if not ok:
            print(">>> Avertissement : photos de profil non téléchargées (poursuite sans blocage).")

    if cfg.download_profiles:
        download_profiles_pictures()

    week, day, day_midi = compute_school_date(datetime.today())

    list_localisation: list[dict[str, Any]] = []
    list_foyer_demande: list[dict[str, Any]] = []
    foyer_ouvert: Any = 0
    list_demande_11: list[dict[str, Any]] = []
    list_demande_12: list[dict[str, Any]] = []
    list_users: list[dict[str, Any]] = []
    mode_select_time_slot = 0
    time_slot: tuple[str, int, int] = ("Perm", -1, -1)
    number = ""
    current_user: dict[str, Any] | str = "None"
    laser_scan_number = ""

    class MusicThreadObject(threading.Thread):
        """Play audio via VLC on a background daemon thread without overriding Thread.start()."""

        def __init__(self, source: Path, sleep_interval: float = 0.2):
            super().__init__(daemon=True)
            self.source = source
            self._kill = threading.Event()
            self._interval = sleep_interval

        def run(self) -> None:
            if media_instance is None or media_player is None:
                print(">>> Audio indisponible : VLC / libvlc non initialisé.")
                return

            run_on_ui(mediaplayer.close_media)

            try:
                media_obj = media_instance.media_new(str(self.source))
                media_player.set_media(media_obj)
                try:
                    media_obj.release()
                except Exception:
                    pass
                media_player.play()
            except Exception as err:
                print(f">>> Erreur lecture audio ({self.source}) : {err}")
                return

            run_on_ui(lambda: button_stop_music.pack())

            started_deadline = time.monotonic() + 2.0
            while time.monotonic() < started_deadline and not self._kill.is_set():
                if str(media_player.get_state()) not in ("State.NothingSpecial", "State.Opening"):
                    break
                time.sleep(0.05)

            is_killed = False
            while not self._kill.is_set():
                if str(media_player.get_state()) in ("State.Stopped", "State.Ended", "State.Error"):
                    break
                is_killed = self._kill.wait(self._interval)
                if is_killed:
                    break

            run_on_ui(lambda: button_stop_music.pack_forget())
            if not is_killed and not is_closing:
                play_external_player()

        def kill(self) -> None:
            self._kill.set()

    def play_music(source: Path) -> None:
        nonlocal music_thread
        if not source.exists():
            print(f">>> Fichier audio introuvable : {source}")
            return
        if music_thread is not None:
            music_thread.kill()
        music_thread = MusicThreadObject(source=source)
        music_thread.start()
        threading.Thread(target=pause_external_player, daemon=True).start()

    def play_alert_sound() -> None:
        if media_instance is None or alert_player is None:
            return
        if not cfg.alert_sound.exists():
            print(f">>> Son d'alerte introuvable : {cfg.alert_sound}")
            return
        try:
            alert_player.stop()
            media_obj = media_instance.media_new(str(cfg.alert_sound))
            alert_player.set_media(media_obj)
            try:
                media_obj.release()
            except Exception:
                pass
            alert_player.play()
        except Exception as err:
            print(f">>> Impossible de jouer le son d'alerte : {err}")

    def alert(titre: str, text_msg: str) -> None:
        run_on_ui(lambda: msg_err.set(f"{titre}:\n{text_msg}"))
        if son_bool.get():
            play_alert_sound()

    def birthday() -> None:
        play_music(cfg.birthday_sound)

    def refresh_time() -> None:
        nonlocal time_slot
        now = datetime.now()
        h = ("Perm", -1, -1)
        cur = parse_time(now.hour, now.minute)
        match cur:
            case num if (
                parse_time(7, 50) <= num < parse_time(8, 34) and mode_select_time_slot == 0
            ) or mode_select_time_slot == 1:
                h = ("Perm", 0, -1)
            case num if (
                parse_time(8, 34) <= num < parse_time(9, 33) and mode_select_time_slot == 0
            ) or mode_select_time_slot == 2:
                h = ("Perm", 1, -1)
            case num if (
                parse_time(10, 1) <= num < parse_time(10, 45) and mode_select_time_slot == 0
            ) or mode_select_time_slot == 3:
                h = ("Perm", 2, -1)
            case num if (
                parse_time(10, 45) <= num < parse_time(11, 54) and mode_select_time_slot == 0
            ) or mode_select_time_slot == 4:
                h = ("Perm", 3, 0) if day == 2 else ("Midi", 3, 0)
            case num if (
                parse_time(11, 54) <= num < parse_time(13, 4) and mode_select_time_slot == 0
            ) or mode_select_time_slot == 5:
                h = ("Perm", 4, 1) if day == 2 else ("Midi", 4, 1)
            case num if (
                parse_time(13, 4) <= num < parse_time(13, 58) and mode_select_time_slot == 0
            ) or mode_select_time_slot == 6:
                h = ("Perm", 5, -1)
            case num if (
                parse_time(13, 58) <= num < parse_time(14, 57) and mode_select_time_slot == 0
            ) or mode_select_time_slot == 7:
                h = ("Perm", 6, -1)
            case num if (
                parse_time(15, 25) <= num < parse_time(16, 9) and mode_select_time_slot == 0
            ) or mode_select_time_slot == 8:
                h = ("Perm", 7, -1)
            case num if (
                parse_time(16, 9) <= num < parse_time(17, 18) and mode_select_time_slot == 0
            ) or mode_select_time_slot == 9:
                h = ("Perm", 8, -1)

        time_slot = h
        if h[1] == -1:
            label_text = f"Semaine n°{week} {DAYS[day]} Hors Créneau"
        else:
            label_text = f"Semaine n°{week} {DAYS[day]} {h[1] + 8}h"
        run_on_ui(lambda: text_h.set(label_text))

    def refresh_passages() -> None:
        nb_places_dispo = "0"
        lieu = lieu_var_save
        if lieu_var_save == "DOC":
            nb_places_dispo = str(15)
        elif lieu_var_save == "Tutorat":
            nb_places_dispo = str(10)
        elif lieu_var_save == "Aumônerie":
            nb_places_dispo = str(15)
        elif lieu_var_save == "All":
            lieu = "Champagnat"

        nb_places = sum(1 for e in list_localisation if e.get("lieu") == lieu)

        nb_inscrit_11 = 0
        nb_scan_11 = 0
        for child in list_demande_11:
            if child.get("DorI") == 1:
                nb_inscrit_11 += 1
                if child.get("scan") == 1:
                    nb_scan_11 += 1

        nb_inscrit_12 = 0
        nb_scan_12 = 0
        for child in list_demande_12:
            if child.get("DorI") == 1:
                nb_inscrit_12 += 1
                if child.get("scan") == 1:
                    nb_scan_12 += 1

        def _apply():
            place_perm.set(f"{lieu}: {nb_places}/{nb_places_dispo}")
            passage11.set(f"Élèves inscrit à 11h : {nb_scan_11} / {nb_inscrit_11}")
            passage12.set(f"Élèves inscrit à 12h : {nb_scan_12} / {nb_inscrit_12}")
            passage.set(
                f"Élèves inscrits aujourd'hui : {nb_scan_11 + nb_scan_12} / {nb_inscrit_11 + nb_inscrit_12}"
            )

        run_on_ui(_apply)

    def _schedule_next_refresh() -> None:
        nonlocal refresh_timer
        with refresh_lock:
            if refresh_timer is not None:
                refresh_timer.cancel()
                refresh_timer = None
            if not is_closing:
                timer = threading.Timer(90, refresh, args=(True,))
                timer.daemon = True
                refresh_timer = timer
                timer.start()

    def _do_refresh_work() -> None:
        nonlocal list_localisation, list_foyer_demande, foyer_ouvert
        nonlocal list_demande_11, list_demande_12, list_users
        if is_closing:
            return
        print(">>> Refresh")
        refresh_time()
        creneau_perm = time_slot[1]
        if creneau_perm > 4:
            creneau_perm = time_slot[1] - 1
        if time_slot[1] != -1:
            loc = socket_req("getAllLieuList", {"w": week, "j": day, "h": time_slot[1]}, False)
            dem = socket_req("listDemandesPerm", {"w": week, "j": day, "h": creneau_perm}, False)
            ouv = socket_req("getOuvertPerm", {"w": week, "j": day, "h": creneau_perm}, False)
            list_localisation = loc if isinstance(loc, list) else []
            list_foyer_demande = dem if isinstance(dem, list) else []
            foyer_ouvert = 0 if ouv is None else ouv
        if foyer_ouvert is None:
            foyer_ouvert = 0

        dem11 = socket_req("listDemandes", {"w": week, "j": day_midi, "h": 0}, False)
        dem12 = socket_req("listDemandes", {"w": week, "j": day_midi, "h": 1}, False)
        users = socket_req("getListUserComplete", None, True)
        list_demande_11 = dem11 if isinstance(dem11, list) else []
        list_demande_12 = dem12 if isinstance(dem12, list) else []
        list_users = users if isinstance(users, list) else []
        refresh_passages()

    def refresh(loop: bool) -> None:
        if is_closing:
            return
        if loop:
            _schedule_next_refresh()
        threading.Thread(target=_do_refresh_work, daemon=True).start()

    def open_image(path: Path, size: tuple[int, int] = (256, 256)):
        with Image.open(path) as img:
            return ImageTk.PhotoImage(img.resize(size))

    def reset_scan_ui(new_number: str) -> None:
        text.set(new_number)
        button_inscrire.pack_forget()
        button_pass.pack_forget()
        button_cookie.pack_forget()
        canvas.itemconfig(image_container, image=img_unknown)
        canvas_profile.itemconfig(image_container_profile, image=img_profile_unknown)
        name.set("")
        info.set("")
        msg_err.set("")

    def handle_scan_token(kind: str, digit: str | None = None) -> None:
        nonlocal number, laser_scan_number, laser_timer
        if mode_var_save == "Appel" or is_closing:
            return

        with laser_lock:
            if laser_timer is not None:
                laser_timer.cancel()
                laser_timer = None

        def _clear_laser() -> None:
            nonlocal laser_scan_number
            laser_scan_number = ""

        if kind == "backspace":
            number = "" if len(number) <= 1 else number[:-1]
            cur_num = number
            run_on_ui(lambda: reset_scan_ui(cur_num))
        elif kind == "enter":
            number = ""
            laser_scan_number = ""
        elif kind == "digit" and digit is not None:
            if len(number) >= 5 and code_prof == False :
                number = ""
            elif len(number)>= 9 and code_prof == True :
                number= ""
            laser_scan_number += digit
            number += digit

            if len(laser_scan_number) >= 5:
                """ When `prof` equals 0, it is in a pending state; 
                3 indicates that  is a teacher's code; 
                When `laser_scan_number` reaches 5, the program waits for 0.2 seconds 
                and then checks whether the value has increased; if it has, 
                it sets `prof` to 3 and waits until 9 values ​​have been received. 
                Otherwise, it proceeds as in the previous system. Furthermore, 
                if a value arrives before the 0.2 seconds have elapsed, 
                it immediately sets `prof` to 3 and waits for the 9 values.
                  """        
                
                def verification_prof(): 
                   global laser_scan_numb
                       
                       
                   if len(laser_scan_number) >=6 :
                       prof = 3
                       
                   elif len(laser_scan_number) == 5:
                       number = laser_scan_number
                       anti_boucle=0
                       print(f">>> Search1: {number}")
                       prof = 0
                       
                   else:
                       print("sorti de la boucle  de if len(laser_scan_number) >=6 :")
                    
                
                if prof == 0 and len(laser_scan_number) > 6:
                    timer_prof.cancel()
                    prof = 3
                    
                if prof == 0 and anti_boucle == 0 :
                    anti_boucle= 1
                    timer_prof = threading.Timer(0.2, verification_prof)
                    timer_prof.daemon = True  # Évite de bloquer la fermeture du programme
                    timer_prof.start()
                
                if prof == 3 and  len(laser_scan_number) == 9:
                   cur_num = laser_scan_number
                   print(f">>> Search: {laser_scan_number} that's a teacher ") #verif si l'ajout de that's a teacher n'a pas d'impact 
                   
                   anti_boucle =0
                   prof =0 
            if len(number) == 5 and code_prof == False:
                print(f">>> Search: {number}")
                run_on_ui(lambda: controle_safe(cur_num))
            elif len(number ) == 9 and code_prof == True:
                 print(f">>> Search: {number}")
                 run_on_ui(lambda: controle_safe(number))
            else:
                run_on_ui(lambda: reset_scan_ui(cur_num))
            
        with laser_lock:
            if not is_closing:
                timer = threading.Timer(0.2, _clear_laser)
                timer.daemon = True
                laser_timer = timer
                timer.start()

    def scan_key(key: Any) -> None:
        if key == Key.backspace or str(key) == "Key.backspace":
            handle_scan_token("backspace")
            return
        if key == Key.enter or str(key) == "Key.enter":
            handle_scan_token("enter")
            return
        digit = extract_digit_from_key(key)
        if digit is not None:
            handle_scan_token("digit", digit)

    def on_tk_key(event: Any) -> None:
        if pynput_active or isinstance(event.widget, (Text, Entry)):
            return
        keysym = getattr(event, "keysym", "")
        if keysym == "BackSpace":
            handle_scan_token("backspace")
            return
        if keysym in ("Return", "KP_Enter"):
            handle_scan_token("enter")
            return
        char = getattr(event, "char", "")
        if isinstance(char, str) and len(char) == 1 and "0" <= char <= "9":
            handle_scan_token("digit", char)

    def controle_safe(scanned_number: str) -> None:
        try:
            controle(scanned_number)
        except Exception as err:
            print(f">>> Erreur controle() : {err}")
            traceback.print_exc()

    def controle(scanned_number: str) -> None:
        nonlocal current_user, img_profile
        canvas.itemconfig(image_container, image=img_loading)
        canvas_profile.itemconfig(image_container_profile, image=img_profile_unknown)
        current_user = "None"
        for user_entry in list_users:
            if user_entry.get("code_barre") == scanned_number:
                current_user = user_entry
        button_inscrire.pack_forget()
        button_pass.pack_forget()
        button_cookie.pack_forget()

        if current_user == "None":
            canvas.itemconfig(image_container, image=img_unknown)
            canvas_profile.itemconfig(image_container_profile, image=img_profile_unknown)
            name.set("")
            info.set("")
            msg_err.set("")
            return

        user = current_user
        bool_erreur = False
        first_name = user.get("first_name") or ""
        last_name = user.get("last_name") or ""
        full_name = f"{first_name} {last_name}".strip()
        name.set(full_name)

        profile_path = cfg.profiles_dir / f"{user['uuid']}.jpg"
        try:
            if profile_path.exists():
                img_profile = open_image(profile_path, (96, 96))
                canvas_profile.itemconfig(image_container_profile, image=img_profile)
            else:
                canvas_profile.itemconfig(image_container_profile, image=img_profile_unknown)
        except Exception as err:
            print(f">>> Photo de profil illisible ({profile_path}) : {err}")
            canvas_profile.itemconfig(image_container_profile, image=img_profile_unknown)

        classe = user.get("classe")
        info.set(f"classe : {classe}")

        if time_slot[0] == "Midi" and mode_var_save == "Foyer":
            list_creneau = list_demande_11 if time_slot[2] == 0 else list_demande_12
            test_inscrit = False
            for child in list_creneau:
                if child.get("DorI") == 1 and child.get("uuid") == user["uuid"]:
                    test_inscrit = True
                    canvas.itemconfig(image_container, image=img_loading)
                    socket_req("scan", [week, day_midi, time_slot[2], user["uuid"], True], True)
                    child["scan"] = 1
                    refresh_passages()
                    canvas.itemconfig(
                        image_container,
                        image=img_sandwich if child.get("sandwich") == 1 else img_ok,
                    )
            if not test_inscrit:
                canvas.itemconfig(image_container, image=img_croix)
                bool_erreur = True
                alert("Non inscrit", full_name)
                button_inscrire.pack()
        else:
            user_groups = user.get("groups") or []
            test_accept_perm = any(
                entry.get("DorI") == 1
                and (entry.get("group2") in user_groups or entry.get("group2") == classe)
                for entry in list_foyer_demande
            )

            ban_info = user.get("ban")
            if mode_var_save == "Foyer" and ban_info is not None:
                canvas.itemconfig(image_container, image=img_croix)
                fin = parse_ban_end_date(ban_info.get("fin") if isinstance(ban_info, dict) else None)
                justif = ban_info.get("justificatif", "") if isinstance(ban_info, dict) else ""
                alert("Banni", f"{full_name}\n{justif}\nPrend fin le {fin}")
                button_pass.pack()
            elif (
                mode_var_save == "Foyer"
                and time_slot[1] != -1
                and (foyer_ouvert == 1 or foyer_ouvert == 4)
                and not test_accept_perm
            ):
                canvas.itemconfig(image_container, image=img_croix)
                alert("Non inscrit", full_name)
                button_pass.pack()
            elif time_slot[1] != -1:
                canvas.itemconfig(image_container, image=img_loading)
                lieu = "Foyer"
                if mode_var_save == "Perm":
                    lieu = "Champagnat" if lieu_var_save == "All" else lieu_var_save

                socket_req(
                    "setUserLieu",
                    {
                        "w": week,
                        "j": day,
                        "h": time_slot[1],
                        "lieu": lieu,
                        "uuid": user["uuid"],
                        "scan": 1,
                    },
                    True,
                )
                for idx in range(len(list_localisation) - 1, -1, -1):
                    if user["uuid"] == list_localisation[idx].get("uuid"):
                        del list_localisation[idx]
                list_localisation.append(
                    {
                        "uuid": user["uuid"],
                        "lieu": lieu,
                        "semaine": week,
                        "jour": day,
                        "creneau": time_slot[1],
                    }
                )
                refresh_passages()
                canvas.itemconfig(image_container, image=img_dico.get(lieu, img_unknown))
            else:
                canvas.itemconfig(image_container, image=img_unknown)

        if socket_req("getUserHasCookie", user["uuid"], True):
            button_cookie.pack()

        today = datetime.today()
        if user.get("birthday") == today.day and user.get("birthmonth") == today.month:
            if not bool_erreur:
                birthday()
                canvas.itemconfig(image_container, image=img_happy_birth)
            socket_req(
                "setAchievement",
                {"uuid": user["uuid"], "event": "anniversaire", "value": 0},
                True,
            )

    def export() -> None:
        users = socket_req("getListUserComplete", None, True)
        list11 = socket_req("listDemandes", {"w": week, "j": day_midi, "h": 0}, False)
        list12 = socket_req("listDemandes", {"w": week, "j": day_midi, "h": 1}, False)
        users_list = users if isinstance(users, list) else []
        list11_safe = list11 if isinstance(list11, list) else []
        list12_safe = list12 if isinstance(list12, list) else []

        filename = f"Liste de passage du {DAYS[day]} de la semaine n°{week}.txt"
        export_path = cfg.export_dir / filename
        content = build_export_content(
            DAYS[day], week, datetime.today(), users_list, list11_safe, list12_safe
        )
        with open(export_path, "w", encoding="utf-8", newline="\n") as file:
            file.write(content)
        print(f">>> Create '{export_path}'")

    def reset_db() -> None:
        warning_line = "ATTENTION : VOUS ÊTES EN PRODUCTION !\n\n" if not cfg.is_local else ""
        answer = askyesno(
            f"Reset DB [{mode_label}]",
            f"{warning_line}Environnement : {mode_label}\nServeur : {cfg.server_url}\n\n"
            "Voulez-vous réinitialiser la base de données ?",
        )
        if answer:
            socket_req("resetDB", None, True)
            print(">>> Reset DB envoyé")

    def import_csv() -> None:
        file_path = filedialog.askopenfilename(
            filetypes=[("CSV (Nom,Prénom,code,classe,email,birthday/birthmonth,Groupes...)", "*.csv")]
        )
        if not file_path:
            return
        canvas.itemconfig(image_container, image=img_loading)

        def lecture() -> None:
            response = socket_req("getGroupAndClasse", None, True)
            if (
                not isinstance(response, (list, tuple))
                or len(response) < 2
                or not isinstance(response[0], list)
                or not isinstance(response[1], list)
            ):
                print(">>> Erreur : réponse invalide pour getGroupAndClasse.")
                run_on_ui(lambda: canvas.itemconfig(image_container, image=img_croix))
                run_on_ui(lambda: name.set("Erreur serveur"))
                return

            list_all_groups_raw, list_all_classes = response[0], response[1]
            list_all_groups = [
                g["group2"] for g in list_all_groups_raw if isinstance(g, dict) and "group2" in g
            ]
            time.sleep(1)

            encodings = ["utf-8", "utf-8-sig", "cp1252", "latin-1"]
            reader_ok = False

            for enc in encodings:
                try:
                    with open(file_path, mode="r", encoding=enc, newline="") as file:
                        reader = csv.reader(file, delimiter=";", quotechar='"', skipinitialspace=True)
                        for row in reader:
                            if len(row) > 4 and "@stemariebeaucamps.fr" in row[4]:
                                print(row)
                                liste = [row[i] for i in range(6, len(row)) if row[i] != ""]
                                row_name = f"{row[0]} {row[1]}"
                                run_on_ui(lambda n=row_name: name.set(n))
                                list_all_groups = list(set(list_all_groups + liste))

                                birthday_val = ""
                                birthmonth_val = ""
                                if len(row) > 5 and "/" in row[5]:
                                    date_parts = row[5].split("/")
                                    birthday_val = date_parts[0]
                                    birthmonth_val = date_parts[1] if len(date_parts) > 1 else ""
                                else:
                                    print(f">>> Avertissement : date de naissance invalide pour {row[4]}")

                                socket_req(
                                    "setUser",
                                    {
                                        "first_name": row[0],
                                        "last_name": row[1],
                                        "code_barre": row[2],
                                        "classe": row[3],
                                        "email": row[4],
                                        "birthday": birthday_val,
                                        "birthmonth": birthmonth_val,
                                        "listGroups": liste,
                                        "verify": True,
                                        "mode_addCSV": 1,
                                    },
                                    True,
                                )
                    reader_ok = True
                    break
                except UnicodeDecodeError:
                    continue
                except Exception as err:
                    print(f">>> Erreur lecture CSV ({enc}) : {err}")
                    break

            if not reader_ok:
                print(">>> Erreur : impossible de lire le CSV avec les encodages testés.")
                run_on_ui(lambda: canvas.itemconfig(image_container, image=img_croix))
                run_on_ui(lambda: name.set("Erreur CSV"))
                return

            socket_req(
                "setGroupAndClasse",
                {"groups": list_all_groups, "classes": list_all_classes},
                True,
            )
            run_on_ui(lambda: canvas.itemconfig(image_container, image=img_ok))
            run_on_ui(lambda: name.set("Terminé"))

        threading.Thread(target=lecture, daemon=True).start()

    def func_inscrire() -> None:
        if current_user == "None":
            return
        canvas.itemconfig(image_container, image=img_loading)
        button_inscrire.pack_forget()

        if time_slot[0] == "Midi":
            socket_req("setDorI", [week, day_midi, time_slot[2], current_user["uuid"], True], True)
            socket_req("scan", [week, day_midi, time_slot[2], current_user["uuid"], True], True)
            refresh(False)
            canvas.itemconfig(image_container, image=img_ok)
        else:
            canvas.itemconfig(image_container, image=img_croix)

    def func_pass() -> None:
        if current_user == "None":
            return
        canvas.itemconfig(image_container, image=img_loading)
        button_pass.pack_forget()

        if time_slot[1] != -1:
            lieu = "Foyer"
            if mode_var_save == "Perm":
                lieu = "Champagnat" if lieu_var_save == "All" else lieu_var_save
            socket_req(
                "setUserLieu",
                {
                    "w": week,
                    "j": day,
                    "h": time_slot[1],
                    "lieu": lieu,
                    "uuid": current_user["uuid"],
                    "scan": 1,
                },
                True,
            )
            for idx in range(len(list_localisation) - 1, -1, -1):
                if current_user["uuid"] == list_localisation[idx].get("uuid"):
                    del list_localisation[idx]
            list_localisation.append(
                {
                    "uuid": current_user["uuid"],
                    "lieu": lieu,
                    "semaine": week,
                    "jour": day,
                    "creneau": time_slot[1],
                }
            )
            refresh_passages()
            canvas.itemconfig(image_container, image=img_dico.get(lieu, img_unknown))
        else:
            canvas.itemconfig(image_container, image=img_unknown)

    def cookie() -> None:
        if current_user == "None":
            return
        canvas.itemconfig(image_container, image=img_loading)
        button_cookie.pack_forget()
        canvas.itemconfig(
            image_container,
            image=img_cookie if socket_req("useCookie", current_user["uuid"], True) else img_croix,
        )

    def appel() -> None:
        canvas.itemconfig(image_container, image=img_loading)
        button_appel.pack_forget()
        name.set("")
        info.set("")
        msg_err.set("")

        if time_slot[1] == -1:
            canvas.itemconfig(image_container, image=img_croix)
            button_appel.pack()
            text.set("Hors Créneau")
            return

        text.set("...")

        def lire_code() -> None:
            time.sleep(3)
            raw_list = socket_req("getAllLieuList", {"w": week, "j": day, "h": time_slot[1]}, False)
            liste_d_appel = raw_list if isinstance(raw_list, list) else []
            keyboard = Controller()

            for user_entry in list_users:
                if is_closing:
                    break
                code_barre = user_entry.get("code_barre")
                if code_barre is None or code_barre == "":
                    continue
                for enregistrement in liste_d_appel:
                    if is_closing:
                        break
                    if user_entry.get("uuid") == enregistrement.get("uuid") and (
                        enregistrement.get("lieu") == lieu_var_save or lieu_var_save == "All"
                    ):
                        code_str = str(code_barre)
                        full_name = (
                            f"{user_entry.get('first_name') or ''} "
                            f"{user_entry.get('last_name') or ''}"
                        ).strip()
                        classe_str = user_entry.get("classe") or ""

                        run_on_ui(lambda c=code_str: text.set(c))
                        run_on_ui(lambda n=full_name: name.set(n))
                        run_on_ui(lambda cl=classe_str: info.set(f"classe : {cl}"))
                        print(
                            f">>> {code_str} {user_entry.get('last_name') or ''} "
                            f"{user_entry.get('first_name') or ''}"
                        )

                        try:
                            if cfg.shift_before_digit:
                                for ch in code_str:
                                    keyboard.press(Key.shift)
                                    keyboard.release(Key.shift)
                                    keyboard.press(ch)
                                    keyboard.release(ch)
                            else:
                                try:
                                    keyboard.type(code_str)
                                except Exception:
                                    for ch in code_str:
                                        keyboard.press(ch)
                                        keyboard.release(ch)
                            keyboard.press(Key.enter)
                            keyboard.release(Key.enter)
                        except Exception as err:
                            print(f">>> Erreur frappe clavier pour {code_str} : {err}")
                        time.sleep(0.1)

            def _finish():
                canvas.itemconfig(image_container, image=img_ok)
                text.set("Terminée")
                name.set("")
                info.set("")
                msg_err.set("")
                button_appel.pack()

            run_on_ui(_finish)

        threading.Thread(target=lire_code, daemon=True).start()

    def stop_music() -> None:
        if music_thread is not None:
            music_thread.kill()
        if media_player is not None:
            try:
                media_player.stop()
            except Exception:
                pass
        button_stop_music.pack_forget()
    def passage_prof() -> None:
        nonlocal code_prof
        code_prof = not code_prof
        button_passage_prof.config(bg="red" if code_prof else couleur_defaut_passage_prof, activebackground = "red" if code_prof else couleur_defaut_passage_prof,)
    def on_closing() -> None:
        nonlocal is_closing, refresh_timer, laser_timer, keyboard_listener
        if is_closing:
            return
        is_closing = True
        print(">>> Exit")

        with refresh_lock:
            if refresh_timer is not None:
                refresh_timer.cancel()
                refresh_timer = None

        with laser_lock:
            if laser_timer is not None:
                laser_timer.cancel()
                laser_timer = None

        if music_thread is not None:
            music_thread.kill()

        if keyboard_listener is not None:
            try:
                keyboard_listener.stop()
            except Exception:
                pass
            keyboard_listener = None

        try:
            mediaplayer.close_media()
        except Exception:
            pass

        for player in (media_player, alert_player):
            if player is not None:
                try:
                    player.stop()
                    player.release()
                except Exception:
                    pass

        if media_instance is not None:
            try:
                media_instance.release()
            except Exception:
                pass

        mediaplayer.release_vlc_instance()

        try:
            if sio.connected:
                sio.disconnect()
        except Exception:
            pass

        if fenetre is not None:
            try:
                fenetre.destroy()
            except tk.TclError:
                pass

    # Build Tkinter UI
    fenetre = Tk()
    mediaplayer.set_root(fenetre)
    fenetre.resizable(False, False)
    fenetre.geometry("450x775+0+0" if cfg.is_local else "450x750+0+0")
    fenetre.title(cfg.window_title)

    img_dir = cfg.image_dir
    img_logo = open_image(img_dir / "logo.png")
    try:
        fenetre.iconphoto(True, img_logo)
    except tk.TclError as err:
        print(f">>> Avertissement : icône fenêtre ignorée ({err}).")

    fenetre.protocol("WM_DELETE_WINDOW", on_closing)
    fenetre.bind("<Key>", on_tk_key)

    img_ok = open_image(img_dir / "ok.png")
    img_croix = open_image(img_dir / "croix.png")
    img_unknown = open_image(img_dir / "unknown.png")
    img_loading = open_image(img_dir / "loading.png")
    img_sandwich = open_image(img_dir / "sandwich.png")
    img_cookie = open_image(img_dir / "cookie.png")
    img_happy_birth = open_image(img_dir / "birthday.png")
    img_dico = {
        "Audio": open_image(img_dir / "lieu" / "audio.png"),
        "Aumônerie": open_image(img_dir / "lieu" / "aumonerie.png"),
        "Bien-être": open_image(img_dir / "lieu" / "bien_etre.png"),
        "CDI": open_image(img_dir / "lieu" / "CDI.png"),
        "Champagnat": open_image(img_dir / "lieu" / "champagnat.png"),
        "City stade": open_image(img_dir / "lieu" / "city_stade.png"),
        "DOC": open_image(img_dir / "lieu" / "doc.png"),
        "Tutorat": open_image(img_dir / "lieu" / "tutorat.png"),
        "Foyer": open_image(img_dir / "logo.png"),
    }

    if cfg.is_local:
        Label(
            fenetre,
            text=f"LOCAL TEST — {cfg.server_url}",
            font=("Arial", 9, "bold"),
            fg="#7C2D12",
            bg="#FED7AA",
        ).pack(fill=tk.X)

    text_h = StringVar()
    Label(fenetre, textvariable=text_h, font=("Arial", 15)).pack()

    creneau_combo = ttk.Combobox(fenetre, values=LIST_CRENEAU, state="readonly")

    def action_combobox_selected_creneau(_event) -> None:
        nonlocal mode_select_time_slot
        mode_select_time_slot = LIST_CRENEAU.index(creneau_combo.get())
        refresh(False)
    
    creneau_combo.bind("<<ComboboxSelected>>", action_combobox_selected_creneau)
    creneau_combo.current(0)
    creneau_combo.pack()

    text = StringVar(value="")
    Label(fenetre, textvariable=text, font=("Arial", 50)).pack()

    name = StringVar(value="")
    Label(fenetre, textvariable=name, font=("Arial", 15)).pack()

    info = StringVar(value="")
    Label(fenetre, textvariable=info, font=("Arial", 15)).pack()

    canvas = Canvas(fenetre, width=256, height=256)
    canvas.pack()
    image_container = canvas.create_image(0, 0, anchor="nw", image=img_unknown)

    canvas_profile = Canvas(fenetre, width=96, height=96)
    canvas_profile.pack()
    canvas_profile.place(x=350, y=292 if cfg.is_local else 270, width=96, height=96)
    img_profile_unknown = open_image(img_dir / "unknown.png", (96, 96))
    img_profile = img_profile_unknown
    image_container_profile = canvas_profile.create_image(
        0, 0, anchor="nw", image=img_profile_unknown
    )

    button_inscrire = Button(fenetre, text="Inscrire", command=func_inscrire, font=("Arial", 15))
    button_pass = Button(fenetre, text="Laisser passer", command=func_pass, font=("Arial", 15))
    button_cookie = Button(fenetre, text="Utiliser cookie", command=cookie, font=("Arial", 15))

    place_perm = StringVar()
    label_place_perm = Label(fenetre, textvariable=place_perm, font=("Arial", 20))

    passage = StringVar()
    label_passage = Label(fenetre, textvariable=passage, font=("Arial", 20))

    passage11 = StringVar()
    label_passage11 = Label(fenetre, textvariable=passage11, font=("Arial", 20))

    passage12 = StringVar()
    label_passage12 = Label(fenetre, textvariable=passage12, font=("Arial", 20))

    msg_err = StringVar(value="")
    Label(fenetre, textvariable=msg_err, font=("Arial", 10)).pack()

    topmost_bool = BooleanVar(value=False)
    son_bool = BooleanVar(value=(son_bool_save != "False"))
    mode_var = StringVar(value=mode_var_save)
    code_prof =False
    liste_combo = ttk.Combobox(fenetre, values=LIST_LIEUX, state="readonly")
    if lieu_var_save in LIST_LIEUX:
        liste_combo.current(LIST_LIEUX.index(lieu_var_save))
    else:
        liste_combo.current(0)
        lieu_var_save = liste_combo.get()

    button_appel = Button(fenetre, text="Faire l'appel", command=appel, font=("Arial", 15))
    button_stop_music = Button(fenetre, text="Stop Musique", command=stop_music, font=("Arial", 15))
    button_passage_prof = Button(fenetre, text="passage professeur", command=lambda: passage_prof(),font=("Arial", 15))
    couleur_defaut_passage_prof = button_passage_prof.cget("bg")
    def refresh_options() -> None:
        nonlocal son_bool_save, mode_var_save
        refresh_passages()
        canvas.itemconfig(image_container, image=img_unknown)
        button_inscrire.pack_forget()
        button_pass.pack_forget()
        button_cookie.pack_forget()
        if mode_var.get() in ("0", ""):
            mode_var.set("Foyer")
        try:
            fenetre.attributes("-topmost", topmost_bool.get())
        except tk.TclError:
            pass
        son_bool_save = str(son_bool.get())
        mode_var_save = str(mode_var.get())
        if mode_var.get() == "Foyer":
            label_passage.pack()
            label_passage11.pack()
            label_passage12.pack()
            button_passage_prof.pack()
        else:
            label_passage.pack_forget()
            label_passage11.pack_forget()
            label_passage12.pack_forget()
            button_passage_prof.pack_forget()

        if mode_var.get() in ("Perm", "Appel"):
            liste_combo.pack()
            label_place_perm.pack()
        else:
            liste_combo.pack_forget()
            label_place_perm.pack_forget()

        if mode_var.get() == "Appel":
            button_appel.pack()
        else:
            button_appel.pack_forget()
        save_data()

    refresh_options()

    def window_date() -> None:
        nonlocal week, day, day_midi
        new_window = Toplevel(fenetre)
        new_window.title("Date")
        new_window.geometry("220x160")
        Label(new_window, text="Format : JJ/MM/AAAA").pack(pady=4)
        text_area = Text(new_window, height=2, width=20)
        text_area.pack(pady=4)

        def confirme() -> None:
            nonlocal week, day, day_midi
            raw = text_area.get("1.0", "end-1c").strip()
            parts = raw.split("/")
            try:
                if len(parts) != 3:
                    raise ValueError("Format attendu : JJ/MM/AAAA")
                target = datetime(year=int(parts[2]), month=int(parts[1]), day=int(parts[0]))
            except ValueError as err:
                messagebox.showerror("Date invalide", str(err), parent=new_window)
                return
            week, day, day_midi = compute_school_date(target)
            canvas.itemconfig(image_container, image=img_loading)
            new_window.destroy()
            refresh(False)
            canvas.itemconfig(image_container, image=img_unknown)

        Button(new_window, text="Confirmer", command=confirme, font=("Arial", 14)).pack(pady=6)

    menubar = Menu(fenetre)

    filemenu = Menu(menubar, tearoff=0)
    filemenu.add_command(label="Export list", command=export)
    filemenu.add_command(label="Import csv", command=import_csv)
    filemenu.add_command(label="Réinitialiser", command=reset_db)
    filemenu.add_command(label="Date", command=window_date)
    filemenu.add_command(label="Refresh", command=lambda: refresh(False))
    menubar.add_cascade(label="File", menu=filemenu)

    modemenu = Menu(menubar, tearoff=0)
    modemenu.add_checkbutton(label="Foyer", onvalue="Foyer", variable=mode_var, command=refresh_options)
    modemenu.add_checkbutton(label="Perm Scan", onvalue="Perm", variable=mode_var, command=refresh_options)
    modemenu.add_checkbutton(label="Appel", onvalue="Appel", variable=mode_var, command=refresh_options)
    menubar.add_cascade(label="Mode", menu=modemenu)

    options_menu = Menu(menubar, tearoff=0)
    options_menu.add_checkbutton(label="Son", onvalue=1, offvalue=0, variable=son_bool, command=refresh_options)
    options_menu.add_checkbutton(label="Topmost", onvalue=1, offvalue=0, variable=topmost_bool, command=refresh_options)
    menubar.add_cascade(label="Options", menu=options_menu)

    def action_combobox_selected(_event) -> None:
        nonlocal lieu_var_save
        lieu_var_save = liste_combo.get()
        refresh_options()

    liste_combo.bind("<<ComboboxSelected>>", action_combobox_selected)
    fenetre.config(menu=menubar)

    try:
        listener = Listener(on_press=scan_key)
        listener.daemon = True
        listener.start()
        keyboard_listener = listener
        pynput_active = True
        if is_wayland():
            print(
                ">>> Note Wayland : la capture globale pynput peut être limitée par le compositeur. "
                "Si la douchette ne répond pas, gardez la fenêtre focalisée."
            )
    except Exception as err:
        pynput_active = False
        print(
            f">>> Avertissement : listener clavier global indisponible ({err}). "
            "Mode secours actif : gardez la fenêtre focalisée pour scanner."
        )
        msg_err.set("Clavier global inactif :\ngardez la fenêtre focalisée pour scanner.")

    refresh(True)

    try:
        fenetre.mainloop()
    except KeyboardInterrupt:
        on_closing()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
