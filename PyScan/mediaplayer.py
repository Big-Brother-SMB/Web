"""Cross-platform VLC media player window embedded in Tkinter for PyScan."""

from __future__ import annotations

import os
import shlex
import sys
import threading
import tkinter as tk
from pathlib import Path
from tkinter import filedialog
from typing import Any

BASE_DIR = Path(__file__).resolve().parent

sio: Any | None = None
app: MediaPlayerApp | None = None
vol: int = 100
vlc_instance: Any | None = None
_root_fenetre: tk.Misc | None = None
_lock = threading.Lock()


def get_libvlc_install_hint() -> str:
    if sys.platform == "win32":
        return "Installez VLC (64-bit si Python est 64-bit) depuis https://www.videolan.org/vlc/."
    if sys.platform == "darwin":
        return "Installez VLC (ex. 'brew install --cask vlc') correspondant à l'architecture de Python."
    if sys.platform.startswith("linux"):
        return "Installez VLC/libvlc (ex. 'sudo apt install vlc' ou 'sudo dnf install vlc')."
    return "Installez VLC / libvlc pour votre système d'exploitation."


def get_vlc_instance_args() -> list[str]:
    override = os.environ.get("PYSCAN_VLC_ARGS")
    if override is not None:
        return shlex.split(override)
    # Ne pas passer '--no-xlib' aveuglément : cela bloque l'affichage vidéo embarqué X11 sur Linux.
    if sys.platform.startswith("linux") and not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        return ["--no-xlib"]
    return []


def try_create_vlc_instance(extra_args: list[str] | None = None) -> Any | None:
    """Create a vlc.Instance safely, returning None with a clear message if libvlc is missing."""
    try:
        import vlc  # type: ignore[import-untyped]
    except (ImportError, OSError) as err:
        print(f">>> Avertissement : python-vlc / libvlc indisponible ({err}).")
        print(f">>> {get_libvlc_install_hint()}")
        return None

    args = get_vlc_instance_args()
    if extra_args:
        args = args + list(extra_args)

    try:
        return vlc.Instance(args)
    except Exception as err:
        print(f">>> Avertissement : impossible d'initialiser VLC ({err}).")
        print(f">>> {get_libvlc_install_hint()}")
        return None


def bind_vlc_window(media_player: Any, win_id: int) -> bool:
    """Attach a VLC media player to a native Tkinter widget handle for the current OS."""
    try:
        if sys.platform == "win32":
            media_player.set_hwnd(win_id)
            return True
        if sys.platform.startswith("linux"):
            media_player.set_xwindow(win_id)
            return True
        if sys.platform == "darwin":
            try:
                media_player.set_nsobject(win_id)
                return True
            except Exception as err:
                print(
                    f">>> Avertissement : impossible d'embarquer VLC dans Cocoa ({err}). "
                    "Lecture dans une fenêtre VLC détachée."
                )
                return False
        print(
            f">>> Avertissement : plateforme '{sys.platform}' non prise en charge pour l'embarquement VLC. "
            "Lecture dans une fenêtre VLC détachée."
        )
        return False
    except Exception as err:
        print(f">>> Avertissement : liaison de la fenêtre VLC échouée ({err}).")
        return False


def format_duration_ms(milliseconds: int) -> str:
    """Format a duration in milliseconds as HH:MM:SS without crashing on negative values."""
    ms = max(0, int(milliseconds))
    total_seconds = ms // 1000
    hours, remainder = divmod(total_seconds, 3600)
    minutes, seconds = divmod(remainder, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}"


def get_vlc_instance() -> Any | None:
    """Lazily initialize and return the shared VLC instance."""
    global vlc_instance
    if vlc_instance is None:
        vlc_instance = try_create_vlc_instance()
    return vlc_instance


def release_vlc_instance() -> None:
    global vlc_instance
    if vlc_instance is not None:
        try:
            vlc_instance.release()
        except Exception:
            pass
        vlc_instance = None


def set_sio(sio_client: Any) -> None:
    global sio
    sio = sio_client


def set_root(fenetre: tk.Misc) -> None:
    global _root_fenetre
    _root_fenetre = fenetre


def _run_on_ui(callback) -> None:
    """Execute a Tkinter UI callback safely on the main thread."""
    root = _root_fenetre
    if threading.current_thread() is threading.main_thread():
        callback()
        return
    if root is None:
        return
    try:
        root.after(0, callback)
    except tk.TclError:
        pass


def info_to_web(progress_percentage: float, current_time: int, total_durations: int) -> None:
    if sio is None or not getattr(sio, "connected", False):
        return
    try:
        sio.emit(
            "info",
            {
                "progress": progress_percentage,
                "volume": vol,
                "time": current_time,
                "total": total_durations,
            },
            namespace="/music",
        )
    except Exception as err:
        print(f">>> Impossible d'envoyer l'état du lecteur au serveur : {err}")


class VideoProgressBar(tk.Scale):
    def __init__(self, player_app: MediaPlayerApp, master: tk.Misc, command, **kwargs):
        kwargs["showvalue"] = False
        super().__init__(
            master,
            from_=0,
            to=100,
            orient=tk.HORIZONTAL,
            length=800,
            command=command,
            **kwargs,
        )
        self.app = player_app
        self.bind("<Button-1>", self.on_click)

    def on_click(self, event) -> None:
        if self.cget("state") == tk.NORMAL and self.winfo_width() > 0:
            value = max(0.0, min(100.0, (event.x / self.winfo_width()) * 100.0))
            self.set(value)
            self.app.set_video_position(value)


class MediaPlayerApp(tk.Toplevel):
    def __init__(self, fenetre: tk.Misc):
        super().__init__(fenetre)
        self.title("Media Player")
        self.geometry("800x600")
        self.configure(bg="#f0f0f0")
        self._closed = False
        self._progress_after_id: str | None = None
        self.media_player: Any | None = None
        self.current_file: str | None = None
        self.playing_video = False
        self.video_paused = False
        self.initialize_player()
        self.protocol("WM_DELETE_WINDOW", self.close)

    def initialize_player(self) -> None:
        instance = get_vlc_instance()
        if instance is None:
            raise RuntimeError("libvlc / VLC n'est pas disponible sur ce système.")
        self.media_player = instance.media_player_new()
        self.current_file = None
        self.playing_video = False
        self.video_paused = False
        self.create_widgets()

    def create_widgets(self) -> None:
        self.media_canvas = tk.Canvas(self, bg="black", width=800, height=400)
        self.media_canvas.pack(pady=10, fill=tk.BOTH, expand=True)

        self.select_file_button = tk.Button(
            self,
            text="Select File",
            font=("Arial", 12, "bold"),
            command=self.select_file,
        )
        self.select_file_button.pack(pady=5)

        self.progress_bar = VideoProgressBar(
            self, self, None, bg="#e0e0e0", highlightthickness=0
        )
        self.progress_bar.pack(fill=tk.X, padx=10, pady=5)

        self.time_label = tk.Label(
            self,
            text="00:00:00 / 00:00:00",
            font=("Arial", 12, "bold"),
            fg="#555555",
            bg="#f0f0f0",
        )
        self.time_label.pack(pady=5)

        self.control_buttons_frame = tk.Frame(self, bg="#f0f0f0")
        self.control_buttons_frame.pack(pady=5)

        self.play_button = tk.Button(
            self.control_buttons_frame,
            text="Play",
            font=("Arial", 12, "bold"),
            bg="#4CAF50",
            fg="white",
            command=self.play_video,
        )
        self.play_button.pack(side=tk.LEFT, padx=5, pady=5)

        self.pause_button = tk.Button(
            self.control_buttons_frame,
            text="Pause",
            font=("Arial", 12, "bold"),
            bg="#FF9800",
            fg="white",
            command=self.pause_video,
        )
        self.pause_button.pack(side=tk.LEFT, padx=10, pady=5)

        self.stop_button = tk.Button(
            self.control_buttons_frame,
            text="Stop",
            font=("Arial", 12, "bold"),
            bg="#F44336",
            fg="white",
            command=self.stop,
        )
        self.stop_button.pack(side=tk.LEFT, pady=5)

    def _cancel_progress_timer(self) -> None:
        if self._progress_after_id is not None:
            try:
                self.after_cancel(self._progress_after_id)
            except tk.TclError:
                pass
            self._progress_after_id = None

    def close(self) -> None:
        global app
        if self._closed:
            return
        self._closed = True
        self._cancel_progress_timer()

        if self.media_player is not None:
            try:
                self.media_player.audio_set_volume(100)
                self.media_player.stop()
                self.media_player.release()
            except Exception as err:
                print(f">>> Erreur à l'arrêt du lecteur VLC : {err}")
            self.media_player = None

        if app is self:
            app = None

        try:
            self.destroy()
        except tk.TclError:
            pass

    def select_file(self) -> None:
        file_path = filedialog.askopenfilename(
            filetypes=[("Media Files", "*.mp4 *.avi *.mkv *.mp3")]
        )
        if file_path:
            self.set_file(file_path)

    def set_file(self, file_path: str | Path) -> None:
        if self._closed:
            return
        self.current_file = str(Path(file_path).resolve())
        self.stop()
        self.play_video()
        self.time_label.config(text=f"00:00:00 / {self.get_duration_str()}")

    def get_duration_str(self) -> str:
        if self.playing_video and self.media_player is not None:
            total_duration = self.media_player.get_length()
            if total_duration is not None and total_duration > 0:
                return format_duration_ms(total_duration)
        return "00:00:00"

    def play_video(self) -> None:
        if self._closed or self.media_player is None or not self.current_file:
            return
        if self.video_paused:
            self.media_player.play()
            self.video_paused = False
            self.pause_button.config(text="Pause")
            return
        if not self.playing_video:
            instance = get_vlc_instance()
            if instance is None:
                return
            media = instance.media_new(self.current_file)
            self.media_player.set_media(media)
            try:
                media.release()
            except Exception:
                pass
            try:
                self.update_idletasks()
                bind_vlc_window(self.media_player, self.media_canvas.winfo_id())
            except tk.TclError as err:
                print(f">>> Avertissement : handle de fenêtre Tkinter indisponible ({err}).")
            self.media_player.audio_set_volume(vol)
            self.media_player.play()
            self.playing_video = True
            self.video_paused = False
            self.pause_button.config(text="Pause")

    def pause_video(self) -> None:
        if self._closed or self.media_player is None:
            return
        if self.playing_video:
            if self.video_paused:
                self.media_player.play()
                self.video_paused = False
                self.pause_button.config(text="Pause")
            else:
                self.media_player.pause()
                self.video_paused = True
                self.pause_button.config(text="Resume")

    def stop(self) -> None:
        if self._closed or self.media_player is None:
            return
        if self.playing_video:
            self.media_player.stop()
            self.playing_video = False
            self.video_paused = False
            self.pause_button.config(text="Pause")
        self.progress_bar.set(0)
        self.time_label.config(text=f"00:00:00 / {self.get_duration_str()}")

    def set_video_position(self, value: float | str) -> None:
        if self._closed or self.media_player is None:
            return
        if self.playing_video:
            total_duration = self.media_player.get_length()
            if total_duration is not None and total_duration > 0:
                clamped = max(0.0, min(100.0, float(value)))
                position = int((clamped / 100.0) * total_duration)
                self.media_player.set_time(position)

    def start_progress_loop(self) -> None:
        self._cancel_progress_timer()
        self.update_video_progress()

    def update_video_progress(self) -> None:
        if self._closed or app is None:
            self.close()
            return
        if self.playing_video and self.media_player is not None:
            if self.media_player.audio_get_volume() != vol:
                self.media_player.audio_set_volume(vol)
            total_duration = self.media_player.get_length()
            current_time = self.media_player.get_time()
            if (
                total_duration is not None
                and total_duration > 0
                and current_time is not None
                and current_time >= 0
            ):
                progress_percentage = max(
                    0.0, min(100.0, (current_time / total_duration) * 100.0)
                )
                self.progress_bar.set(progress_percentage)
                current_time_str = format_duration_ms(current_time)
                total_duration_str = format_duration_ms(total_duration)
                self.time_label.config(text=f"{current_time_str} / {total_duration_str}")
                info_to_web(progress_percentage, current_time, total_duration)
        if not self._closed:
            self._progress_after_id = self.after(500, self.update_video_progress)


def openMediaPlayer(
    fenetre: tk.Misc,
    url: str,
    media_type: str | None,
    cache: bool | None,
    output_dir: str | Path | None = None,
) -> None:
    set_root(fenetre)
    target_dir = Path(output_dir) if output_dir is not None else (BASE_DIR / "cache")
    threading.Thread(
        target=openMediaPlayerTread,
        args=(fenetre, url, media_type, cache, target_dir),
        daemon=True,
    ).start()


def cacher(should_hide: bool) -> None:
    def _do():
        if app is not None and not app._closed:
            if should_hide:
                app.withdraw()
            else:
                app.deiconify()

    _run_on_ui(_do)


def play() -> None:
    _run_on_ui(lambda: app.play_video() if app is not None and not app._closed else None)


def pause() -> None:
    _run_on_ui(lambda: app.pause_video() if app is not None and not app._closed else None)


def stop() -> None:
    _run_on_ui(lambda: app.stop() if app is not None and not app._closed else None)


def volume(new_volume: int) -> None:
    global vol
    vol = max(0, min(100, int(new_volume)))

    def _do():
        if app is not None and not app._closed and app.media_player is not None:
            app.media_player.audio_set_volume(vol)

    _run_on_ui(_do)


def progress(pourcent: float) -> None:
    _run_on_ui(
        lambda: app.set_video_position(pourcent)
        if app is not None and not app._closed
        else None
    )


def close_media() -> None:
    def _do():
        global app
        if app is not None:
            player = app
            app = None
            player.close()

    _run_on_ui(_do)


def openMediaPlayerTread(
    fenetre: tk.Misc,
    url: str,
    media_type: str | None,
    cache: bool | None,
    output_dir: Path | None = None,
) -> None:
    try:
        from pytube.__main__ import YouTube

        if not url:
            print(">>> URL média vide.")
            return

        target_dir = Path(output_dir) if output_dir is not None else (BASE_DIR / "cache")
        target_dir.mkdir(parents=True, exist_ok=True)
        media_filename = "music.mp4"
        media_path = target_dir / media_filename

        yt = YouTube(url)
        stream_query = yt.streams.filter(type=media_type) if media_type else yt.streams
        mp4_streams = list(stream_query.desc())
        if not mp4_streams:
            print(f">>> Aucun flux média trouvé pour '{url}' (type={media_type}).")
            return

        d_video = mp4_streams[-1] if media_type == "video" else mp4_streams[0]
        d_video.download(filename=media_filename, output_path=str(target_dir))
        print(f">>> Média téléchargé : {media_path}")

        def _open_and_play():
            global app
            try:
                with _lock:
                    if app is None or app._closed:
                        app = MediaPlayerApp(fenetre)
                        app.start_progress_loop()
                app.set_file(media_path)
                if cache is not None:
                    if cache:
                        app.withdraw()
                    else:
                        app.deiconify()
            except Exception as ui_err:
                print(f">>> Erreur d'ouverture du lecteur média : {ui_err}")

        set_root(fenetre)
        _run_on_ui(_open_and_play)
    except Exception as error:
        print(f">>> Erreur téléchargement média : {error}")
