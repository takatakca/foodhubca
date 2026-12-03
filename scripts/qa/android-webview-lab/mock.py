import json
import secrets
import socket
import ssl
import sys
import threading
import time
from collections import Counter
from html import escape
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


runtime = Path(sys.argv[1])
origin = sys.argv[2] if len(sys.argv) > 2 else "https://10.0.2.2:18443"
counts: Counter[tuple[str, str]] = Counter()
ledger_lock = threading.Lock()
# The fixture's kitchen lookup happens on the server. The UI only receives an opaque session.
sessions = {secrets.token_urlsafe(24): kitchen for kitchen in ("A", "B")}
cookie_name = "fixture_tablet"
tablet_a_cookie = next(token for token, kitchen in sessions.items() if kitchen == "A")
heartbeat_path = "/api/foodhub/devices/heartbeat"
# Set a path-scoped witness synchronously when the real component asks the browser for a battery.
# The pending promise never supplies a reading. The app still uses the browser's normal fetch.
pending_battery = """<script>
Object.defineProperty(navigator, 'getBattery', { value() {
  document.cookie = 'fixture_battery_read=1; Secure; SameSite=Strict; Path=/api/foodhub/devices/heartbeat';
  return new Promise(() => {});
} });
</script>"""


class Kitchen(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        status = 404
        message = ""
        title = ""
        html = False
        javascript = False
        set_tablet_cookie = False
        scenario, mode = (runtime / "scenario").read_text().strip().split()
        with ledger_lock:
            counts[scenario, path] += 1
            attempt = counts[scenario, path]
            if path == "/kitchen":
                html = True
                if mode == "enrolled":
                    set_tablet_cookie = True
                    status, title = 200, "Synthetic enrolled tablet"
                elif mode == "foreign":
                    status, title = 200, "Synthetic other site"
                    # srcdoc in a sandbox without allow-same-origin has an opaque origin.
                    source = """<script>if (window.origin === 'null') { fetch('/fixture/other-site-loaded', {mode:'no-cors', credentials:'omit'}); }</script>"""
                    message = f'<iframe sandbox="allow-scripts" srcdoc="{escape(source, quote=True)}"></iframe>'
                elif mode == "retry" and attempt == 1:
                    status, title = 503, "Synthetic unavailable"
                elif mode == "offline":
                    status = 0
                elif mode == "auth":
                    status, title = 401, "Synthetic sign in"
                elif mode == "subresource":
                    status, title = 200, "Synthetic kitchen with image"
                    message = 'Synthetic kitchen with image<img src="/status.png" alt="Fixture">'
                else:
                    status, title = 200, "Synthetic kitchen ready"
                    if scenario in ("before-503", "after-503") and (runtime / "heartbeat.js").is_file():
                        message = pending_battery + '<div id="tablet"></div><script defer src="/fixture/heartbeat.js"></script>'
            elif path == "/fixture/heartbeat.js" and scenario in ("before-503", "after-503") and (runtime / "heartbeat.js").is_file():
                status, javascript = 200, True
                message = (runtime / "heartbeat.js").read_text()
            elif path == "/fixture/other-site-loaded" and mode == "foreign":
                status = 204
            elif path == "/kitchen/new":
                html = True
                status, title = 200, "Synthetic replacement ready"
            elif path == "/status.png":
                status = 503
            elif path == "/api/foodhub/kitchen/print-queue":
                status = 401
                message = '{"error":"Synthetic session unavailable"}'
            self.record(scenario, path, status)
        if status == 0:
            self.connection.shutdown(socket.SHUT_RDWR)
            return
        if html:
            display_name = escape(title)
            message = f"<!doctype html><html><title>{display_name}</title><h1>{message or display_name}</h1></html>"
        encoded = message.encode()
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        if set_tablet_cookie:
            self.send_header("Set-Cookie", f"{cookie_name}={tablet_a_cookie}; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Strict")
        self.send_header("Content-Type", "text/html" if html else "text/javascript" if javascript else "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def do_POST(self):
        scenario = (runtime / "scenario").read_text().strip().split()[0]
        path = urlsplit(self.path).path
        status = 405
        payload = None
        if path == heartbeat_path:
            status = 403
            if self.kitchen() and self.headers.get("Origin") == origin:
                status = 400
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    payload = json.loads(self.rfile.read(length)) if 0 < length <= 1024 else None
                except (ValueError, UnicodeError):
                    payload = None
                if (isinstance(payload, dict) and payload.get("screen") == "console"
                        and isinstance(payload.get("visible"), bool) and isinstance(payload.get("soundOn"), bool)
                        and {"battery", "charging"} <= payload.keys()):
                    status = 200
        with ledger_lock:
            self.record(scenario, path, status, payload)
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"ok": status == 200}).encode())

    def kitchen(self):
        cookies = SimpleCookie(self.headers.get("Cookie", ""))
        return sessions.get(cookies[cookie_name].value) if cookie_name in cookies else None

    def record(self, scenario, path, status, payload=None):
        # Query strings can contain installation identifiers. Keep only paths and traffic semantics.
        agent = self.headers.get("User-Agent", "")
        entry = dict(scenario=scenario, path=path, status=status, method=self.command,
                     native=agent.startswith("FoodHubTablet/"), tablet_page=" FoodHubTablet/" in agent,
                     kitchen=self.kitchen(), at=time.monotonic())
        if path == heartbeat_path and isinstance(payload, dict):
            marker = SimpleCookie(self.headers.get("Cookie", "")).get("fixture_battery_read")
            entry["battery_requested"] = marker is not None and marker.value == "1"
            entry["battery_unknown"] = all(key in payload and payload[key] is None for key in ("battery", "charging"))
        with (runtime / "ledger.jsonl").open("a") as ledger:
            ledger.write(json.dumps(entry) + "\n")


server = ThreadingHTTPServer(("127.0.0.1", 18443), Kitchen)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.minimum_version = ssl.TLSVersion.TLSv1_2
context.load_cert_chain(runtime / "server.crt", runtime / "server.key")
server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
server.serve_forever()
