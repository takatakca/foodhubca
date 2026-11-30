import json
import socket
import ssl
import sys
import threading
import time
from collections import Counter
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


runtime = Path(sys.argv[1])
counts: Counter[tuple[str, str]] = Counter()
ledger_lock = threading.Lock()


class Kitchen(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        status = 404
        message = ""
        title = ""
        html = False
        scenario, mode = (runtime / "scenario").read_text().strip().split()
        with ledger_lock:
            counts[scenario, path] += 1
            attempt = counts[scenario, path]
            if path == "/kitchen":
                html = True
                if mode == "retry" and attempt == 1:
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
        self.send_header("Content-Type", "text/html" if html else "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def do_POST(self):
        scenario = (runtime / "scenario").read_text().strip().split()[0]
        with ledger_lock:
            self.record(scenario, urlsplit(self.path).path, 405)
        self.send_error(405)

    def record(self, scenario, path, status):
        # Query strings can contain installation identifiers. Keep only paths and traffic semantics.
        native = self.headers.get("User-Agent", "").startswith("FoodHubTablet/")
        entry = dict(scenario=scenario, path=path, status=status, method=self.command, native=native, at=time.monotonic())
        with (runtime / "ledger.jsonl").open("a") as ledger:
            ledger.write(json.dumps(entry) + "\n")


server = ThreadingHTTPServer(("127.0.0.1", 18443), Kitchen)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.minimum_version = ssl.TLSVersion.TLSv1_2
context.load_cert_chain(runtime / "server.crt", runtime / "server.key")
server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
server.serve_forever()
