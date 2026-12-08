"""NetPulse native Windows desktop application launcher (pywebview + embedded FastAPI)."""

from __future__ import annotations

import base64
import ctypes
import os
import signal
import socket
import sys
import threading
import time
import urllib.request
from pathlib import Path

import uvicorn
import webview

# Ensure backend directory is importable when launched from any cwd
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import app  # noqa: E402

_CF_UNICODETEXT = 13
_GMEM_MOVEABLE = 0x0002


def _win_clipboard_get() -> str:
    """Read UTF-16 text from the Windows clipboard using 64-bit safe Win32 ctypes."""
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    user32.OpenClipboard.argtypes = [ctypes.c_void_p]
    user32.OpenClipboard.restype = ctypes.c_bool
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = ctypes.c_bool
    user32.IsClipboardFormatAvailable.argtypes = [ctypes.c_uint]
    user32.IsClipboardFormatAvailable.restype = ctypes.c_bool
    user32.GetClipboardData.argtypes = [ctypes.c_uint]
    user32.GetClipboardData.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.restype = ctypes.c_bool

    opened = False
    for _ in range(5):
        if user32.OpenClipboard(None):
            opened = True
            break
        time.sleep(0.015)
    if not opened:
        return ""
    try:
        if not user32.IsClipboardFormatAvailable(_CF_UNICODETEXT):
            return ""
        handle = user32.GetClipboardData(_CF_UNICODETEXT)
        if not handle:
            return ""
        ptr = kernel32.GlobalLock(handle)
        if not ptr:
            return ""
        try:
            return ctypes.wstring_at(ptr)
        finally:
            kernel32.GlobalUnlock(handle)
    except Exception:
        return ""
    finally:
        user32.CloseClipboard()


def _win_clipboard_set(text: str) -> bool:
    """Write UTF-16 text to the Windows clipboard using 64-bit safe Win32 ctypes."""
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    user32.OpenClipboard.argtypes = [ctypes.c_void_p]
    user32.OpenClipboard.restype = ctypes.c_bool
    user32.EmptyClipboard.argtypes = []
    user32.EmptyClipboard.restype = ctypes.c_bool
    user32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]
    user32.SetClipboardData.restype = ctypes.c_void_p
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = ctypes.c_bool
    kernel32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.restype = ctypes.c_bool
    kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
    kernel32.GlobalFree.restype = ctypes.c_void_p

    raw = (text + "\x00").encode("utf-16-le")
    opened = False
    for _ in range(5):
        if user32.OpenClipboard(None):
            opened = True
            break
        time.sleep(0.015)
    if not opened:
        return False
    hmem = None
    try:
        user32.EmptyClipboard()
        hmem = kernel32.GlobalAlloc(_GMEM_MOVEABLE, len(raw))
        if not hmem:
            return False
        ptr = kernel32.GlobalLock(hmem)
        if not ptr:
            kernel32.GlobalFree(hmem)
            return False
        try:
            ctypes.memmove(ptr, raw, len(raw))
        finally:
            kernel32.GlobalUnlock(hmem)
        if not user32.SetClipboardData(_CF_UNICODETEXT, hmem):
            kernel32.GlobalFree(hmem)
            return False
        # Ownership of hmem transfers to Windows on success
        return True
    except Exception:
        if hmem:
            try:
                kernel32.GlobalFree(hmem)
            except Exception:
                pass
        return False
    finally:
        user32.CloseClipboard()


def find_available_port(preferred: int = 8000) -> int:
    for port in [preferred, 8001, 8002, 8080, 0]:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
                return sock.getsockname()[1]
            except OSError:
                continue
    return preferred


def wait_for_server(port: int, timeout: float = 15.0) -> bool:
    deadline = time.time() + timeout
    url = f"http://127.0.0.1:{port}/api/health"
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.15)
    return False


class EmbeddedServer:
    def __init__(self, port: int) -> None:
        self.port = port
        self.config = uvicorn.Config(
            app,
            host="127.0.0.1",
            port=port,
            log_level="warning",
        )
        self.server = uvicorn.Server(self.config)
        # Prevent uvicorn from installing its own signal handlers in a worker thread
        self.server.install_signal_handlers = lambda: None
        self.thread = threading.Thread(target=self.server.run, daemon=True, name="netpulse-uvicorn")

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self.server.should_exit = True
        self.thread.join(timeout=3.0)


def main() -> None:
    port = find_available_port(8000)
    url = f"http://127.0.0.1:{port}"

    print("=====================================================")
    print("  Legion_Network — Application Bureau (Supervision)")
    print("=====================================================")
    print(f"  Serveur local : {url}")
    print("  Fermeture     : Ctrl+C (ici ou dans la fenetre) ou X")
    print("=====================================================", flush=True)

    srv = EmbeddedServer(port)
    srv.start()

    if not wait_for_server(port):
        print("[ERREUR] Le serveur local n'a pas demarre a temps.", file=sys.stderr)
        sys.exit(1)

    window_holder: dict[str, webview.Window | None] = {"win": None}
    shutting_down = threading.Event()

    def request_shutdown(reason: str = "shutdown") -> None:
        if shutting_down.is_set():
            return
        shutting_down.set()
        print(f"\n[Legion_Network] Fermeture propre ({reason})...", flush=True)
        win = window_holder.get("win")
        if win is not None:
            try:
                win.destroy()
            except Exception:
                pass
        srv.stop()

    class DesktopBridge:
        def quit(self) -> dict[str, bool]:
            threading.Thread(target=request_shutdown, args=("Ctrl+C / Quitter",), daemon=True).start()
            return {"closing": True}

        def is_desktop(self) -> bool:
            return True

        def read_clipboard(self) -> str:
            if os.name != "nt":
                return ""
            return _win_clipboard_get()

        def write_clipboard(self, text: str) -> bool:
            if os.name != "nt":
                return False
            return _win_clipboard_set(text or "")

        def save_text_file(self, filename: str, content: str) -> dict[str, object]:
            win = window_holder.get("win")
            safe_name = os.path.basename(filename or "export.csv")
            ext = Path(safe_name).suffix.lower()
            if ext == ".csv":
                file_types = ("Fichiers CSV (*.csv)", "Tous les fichiers (*.*)")
            elif ext == ".svg":
                file_types = ("Images SVG (*.svg)", "Tous les fichiers (*.*)")
            elif ext == ".cfg":
                file_types = ("Configurations (*.cfg;*.txt)", "Tous les fichiers (*.*)")
            else:
                file_types = ("Fichiers texte (*.txt)", "Tous les fichiers (*.*)")

            target_path: str | None = None
            if win is not None:
                try:
                    dialog_type = getattr(getattr(webview, "FileDialog", None), "SAVE", webview.SAVE_DIALOG)
                    selected = win.create_file_dialog(
                        dialog_type,
                        directory=str(Path.home() / "Downloads"),
                        save_filename=safe_name,
                        file_types=file_types,
                    )
                    if isinstance(selected, (list, tuple)):
                        target_path = str(selected[0]) if selected else None
                    elif isinstance(selected, str) and selected.strip():
                        target_path = selected.strip()
                    else:
                        return {"saved": False, "cancelled": True}
                except Exception:
                    target_path = None

            if not target_path:
                dl_dir = Path.home() / "Downloads"
                dl_dir.mkdir(parents=True, exist_ok=True)
                target_path = str(dl_dir / safe_name)

            try:
                Path(target_path).write_text(content, encoding="utf-8")
                return {"saved": True, "path": target_path}
            except Exception as exc:
                return {"saved": False, "error": str(exc)}

        def save_binary_file(self, filename: str, base64_data: str) -> dict[str, object]:
            win = window_holder.get("win")
            safe_name = os.path.basename(filename or "rapport.pdf")
            ext = Path(safe_name).suffix.lower()
            if ext == ".pdf":
                file_types = ("Fichiers PDF (*.pdf)", "Tous les fichiers (*.*)")
            elif ext == ".png":
                file_types = ("Images PNG (*.png)", "Tous les fichiers (*.*)")
            elif ext == ".zip":
                file_types = ("Archives ZIP (*.zip)", "Tous les fichiers (*.*)")
            elif ext == ".legionbak":
                file_types = ("Sauvegarde chiffrée Legion (*.legionbak)", "Tous les fichiers (*.*)")
            else:
                file_types = ("Tous les fichiers (*.*)",)

            target_path: str | None = None
            if win is not None:
                try:
                    dialog_type = getattr(getattr(webview, "FileDialog", None), "SAVE", webview.SAVE_DIALOG)
                    selected = win.create_file_dialog(
                        dialog_type,
                        directory=str(Path.home() / "Downloads"),
                        save_filename=safe_name,
                        file_types=file_types,
                    )
                    if isinstance(selected, (list, tuple)):
                        target_path = str(selected[0]) if selected else None
                    elif isinstance(selected, str) and selected.strip():
                        target_path = selected.strip()
                    else:
                        return {"saved": False, "cancelled": True}
                except Exception:
                    target_path = None

            if not target_path:
                dl_dir = Path.home() / "Downloads"
                dl_dir.mkdir(parents=True, exist_ok=True)
                target_path = str(dl_dir / safe_name)

            try:
                raw = base64.b64decode(base64_data)
                Path(target_path).write_bytes(raw)
                return {"saved": True, "path": target_path}
            except Exception as exc:
                return {"saved": False, "error": str(exc)}

    # Hook Windows Console Ctrl+C / Ctrl+Break so Ctrl+C works immediately even while GUI loop runs
    if os.name == "nt":
        HANDLER_ROUTINE = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_ulong)

        def _win_ctrl_handler(ctrl_type: int) -> bool:
            # 0 = CTRL_C_EVENT, 1 = CTRL_BREAK_EVENT, 2 = CTRL_CLOSE_EVENT
            if ctrl_type in (0, 1, 2):
                threading.Thread(target=request_shutdown, args=("Ctrl+C",), daemon=True).start()
                return True
            return False

        _ctrl_handler_ref = HANDLER_ROUTINE(_win_ctrl_handler)
        ctypes.windll.kernel32.SetConsoleCtrlHandler(_ctrl_handler_ref, True)

    signal.signal(signal.SIGINT, lambda _s, _f: request_shutdown("Ctrl+C"))

    bridge = DesktopBridge()
    win = webview.create_window(
        title="Legion_Network — Supervision IT & Réseau",
        url=url,
        width=1380,
        height=860,
        min_size=(1024, 660),
        background_color="#020617",
        js_api=bridge,
    )
    window_holder["win"] = win
    win.events.closed += lambda: request_shutdown("Fenetre fermee")

    webview.settings["ALLOW_DOWNLOADS"] = True

    try:
        webview.start(debug=False)
    except KeyboardInterrupt:
        request_shutdown("Ctrl+C")
    finally:
        request_shutdown("Arret final")
        os._exit(0)


if __name__ == "__main__":
    main()
