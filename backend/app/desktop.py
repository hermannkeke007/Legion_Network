"""NetPulse native Windows desktop application launcher (pywebview + embedded FastAPI)."""

from __future__ import annotations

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

    try:
        webview.start(debug=False)
    except KeyboardInterrupt:
        request_shutdown("Ctrl+C")
    finally:
        request_shutdown("Arret final")
        os._exit(0)


if __name__ == "__main__":
    main()
