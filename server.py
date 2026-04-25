from __future__ import annotations

import json
import socket
import ssl
import subprocess
import threading
import time
from collections import deque
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse


ROOT = Path(__file__).resolve().parent
STATIC_DIR = ROOT / "static"
STATE_LOCK = threading.Lock()
EVENT_CONDITION = threading.Condition()
EVENT_ID = 0
MAX_EVENTS = 60
SERVER_LINKS = {
    "desktop_url": "",
    "mobile_url": "",
    "secure_mobile_url": None,
}

STATE = {
    "auto_type": True,
    "auto_enter": True,
    "last_scan": "",
    "last_scan_at": "",
    "scan_count": 0,
    "history": deque(maxlen=20),
}

EVENTS: deque[dict] = deque(maxlen=MAX_EVENTS)


def push_event(event_type: str, payload: dict) -> None:
    global EVENT_ID
    with EVENT_CONDITION:
        EVENT_ID += 1
        event = {
            "id": EVENT_ID,
            "type": event_type,
            "payload": payload,
            "time": time.time(),
        }
        EVENTS.append(event)
        EVENT_CONDITION.notify_all()


def snapshot_state() -> dict:
    with STATE_LOCK:
        return snapshot_state_unlocked()


def snapshot_state_unlocked() -> dict:
    return {
        "auto_type": STATE["auto_type"],
        "auto_enter": STATE["auto_enter"],
        "last_scan": STATE["last_scan"],
        "last_scan_at": STATE["last_scan_at"],
        "scan_count": STATE["scan_count"],
        "history": list(STATE["history"]),
    }


def iso_now() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S")


def get_local_ip() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def send_text_to_active_window(text: str, press_enter: bool) -> None:
    # Use the clipboard instead of SendKeys text escaping so scanned content
    # stays intact for QR/barcode payloads with symbols.
    ps_script = """
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$shell = New-Object -ComObject WScript.Shell
Set-Clipboard -Value @'
{clipboard_text}
'@
Start-Sleep -Milliseconds 120
$shell.SendKeys('^v')
Start-Sleep -Milliseconds 80
{enter_line}
"""
    enter_line = "$shell.SendKeys('~')" if press_enter else ""
    script = ps_script.format(
        clipboard_text=text.replace("'", "''"),
        enter_line=enter_line,
    )
    subprocess.run(
        [
            "powershell",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ],
        check=True,
        capture_output=True,
        text=True,
    )


class AppHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        cleaned = urlparse(path).path.lstrip("/")
        if not cleaned or cleaned == "desktop":
            cleaned = "desktop.html"
        elif cleaned == "mobile":
            cleaned = "mobile.html"
        return str((STATIC_DIR / cleaned).resolve())

    def log_message(self, fmt: str, *args) -> None:
        print(f"[{iso_now()}] {self.address_string()} - {fmt % args}")

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/state":
            self.respond_json(snapshot_state())
            return
        if parsed.path == "/api/info":
            self.respond_json(SERVER_LINKS)
            return
        if parsed.path == "/api/events":
            self.handle_sse(parsed)
            return
        return super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length else b"{}"
        content_type = self.headers.get("Content-Type", "")

        if "application/json" in content_type:
            payload = json.loads(raw.decode("utf-8"))
        else:
            payload = {k: v[0] for k, v in parse_qs(raw.decode("utf-8")).items()}

        if parsed.path == "/api/config":
            with STATE_LOCK:
                if "auto_type" in payload:
                    STATE["auto_type"] = bool(payload["auto_type"])
                if "auto_enter" in payload:
                    STATE["auto_enter"] = bool(payload["auto_enter"])
                state = snapshot_state_unlocked()
            push_event("config", state)
            self.respond_json(state)
            return

        if parsed.path == "/api/scan":
            text = str(payload.get("text", "")).strip()
            source = str(payload.get("source", "mobile"))
            if not text:
                self.respond_json({"ok": False, "error": "Empty scan"}, status=400)
                return

            with STATE_LOCK:
                STATE["last_scan"] = text
                STATE["last_scan_at"] = iso_now()
                STATE["scan_count"] += 1
                STATE["history"].appendleft(
                    {
                        "text": text,
                        "source": source,
                        "at": STATE["last_scan_at"],
                    }
                )
                auto_type = STATE["auto_type"]
                auto_enter = STATE["auto_enter"]
                state = snapshot_state_unlocked()

            result = {"typed": False, "error": None}
            if auto_type:
                try:
                    send_text_to_active_window(text, auto_enter)
                    result["typed"] = True
                except Exception as exc:  # pragma: no cover - environment dependent
                    result["error"] = str(exc)

            event_payload = {
                "text": text,
                "source": source,
                "typed": result["typed"],
                "error": result["error"],
                "state": state,
            }
            push_event("scan", event_payload)
            self.respond_json({"ok": True, **event_payload})
            return

        self.respond_json({"ok": False, "error": "Not found"}, status=404)

    def respond_json(self, payload: dict, status: int = 200) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def handle_sse(self, parsed) -> None:
        query = parse_qs(parsed.query)
        last_id = int(query.get("last_id", ["0"])[0])
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "keep-alive")
        self.end_headers()

        try:
            self.wfile.write(
                f"data: {json.dumps({'type': 'state', 'payload': snapshot_state()})}\n\n".encode(
                    "utf-8"
                )
            )
            self.wfile.flush()
            while True:
                with EVENT_CONDITION:
                    events = [event for event in EVENTS if event["id"] > last_id]
                    if not events:
                        EVENT_CONDITION.wait(timeout=15)
                        events = [event for event in EVENTS if event["id"] > last_id]
                    if not events:
                        self.wfile.write(b": keep-alive\n\n")
                        self.wfile.flush()
                        continue

                for event in events:
                    last_id = event["id"]
                    self.wfile.write(f"id: {event['id']}\n".encode("utf-8"))
                    self.wfile.write(f"data: {json.dumps(event)}\n\n".encode("utf-8"))
                    self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            return


def serve_http(server: ThreadingHTTPServer) -> None:
    server.serve_forever()


def main() -> None:
    host = "0.0.0.0"
    http_port = 8765
    https_port = 8766
    server = ThreadingHTTPServer((host, http_port), AppHandler)
    ip = get_local_ip()
    SERVER_LINKS["desktop_url"] = f"http://{ip}:{http_port}/"
    SERVER_LINKS["mobile_url"] = f"http://{ip}:{http_port}/mobile"

    cert_dir = ROOT / "certs"
    cert_file = cert_dir / "cert.pem"
    key_file = cert_dir / "key.pem"
    https_server = None
    if cert_file.exists() and key_file.exists():
        https_server = ThreadingHTTPServer((host, https_port), AppHandler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(certfile=str(cert_file), keyfile=str(key_file))
        https_server.socket = context.wrap_socket(https_server.socket, server_side=True)
        SERVER_LINKS["secure_mobile_url"] = f"https://{ip}:{https_port}/mobile"

    print(f"Local PC page: http://127.0.0.1:{http_port}/")
    print(f"Phone scan page: {SERVER_LINKS['mobile_url']}")
    if SERVER_LINKS["secure_mobile_url"]:
        print(f"Secure phone scan page: {SERVER_LINKS['secure_mobile_url']}")
    else:
        print("Secure phone scan page: not enabled yet")
        print("Run .\\create-local-cert.ps1 once to enable camera access on phones.")
    print("Keep the textbox active on your PC before scanning.")

    if https_server:
        threading.Thread(target=serve_http, args=(server,), daemon=True).start()
        https_server.serve_forever()
    else:
        server.serve_forever()


if __name__ == "__main__":
    main()
