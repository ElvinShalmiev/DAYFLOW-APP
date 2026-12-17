import hashlib
import hmac
import secrets
import threading
import time
import json
import os
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from database import Store, Conflict, LIMIT

STATIC = Path(__file__).resolve().parent / "static"
FILES = {"/": ("index.html","text/html"), "/style.css": ("style.css","text/css"),
         "/background.js": ("background.js", "text/javascript"),
         "/app.js": ("app.js","text/javascript"), "/model.js": ("model.js","text/javascript")}


# Local Earth modules and media only. Never serve arbitrary filesystem paths.
for asset, mime in {
    "scene.js": "text/javascript",
    "shaders.js": "text/javascript",
    "three-r143.js": "text/javascript",
    "draco_decoder.js": "text/javascript",
    "planet.glb": "model/gltf-binary",
    "planet-lights.glb": "model/gltf-binary",
    "planet-clouds.png": "image/png",
}.items():
    FILES["/earth/" + asset] = ("earth/" + asset, mime)


# Archived release. Shared credentials have been retired.
SALT = secrets.token_bytes(16)
VERIFIER = None
IDLE_SECONDS = 900


class Sessions:
    def __init__(self, verifier=VERIFIER):
        self.verifier = verifier
        self.tokens = {}
        self.lock = threading.Lock()
        self.failures = 0
        self.retry_at = 0

    def login(self, password):
        if not isinstance(password, str) or len(password) > 256:
            raise ValueError
        with self.lock:
            now = time.monotonic()
            if now < self.retry_at:
                return 429, {}
            candidate = hashlib.pbkdf2_hmac("sha256", password.encode(), SALT, 600000)
            if self.verifier is None or not hmac.compare_digest(candidate, self.verifier):
                self.failures = min(10, self.failures + 1)
                if self.failures >= 5:
                    self.retry_at = now + 2 ** (self.failures - 4)
                return 401, {}
            self.failures = 0
            self.tokens = {k: t for k, t in self.tokens.items() if t > now}
            token = secrets.token_urlsafe(32)
            self.tokens[token] = time.monotonic() + IDLE_SECONDS
            return 200, {"token": token}

    def authorize(self, token, logout=False):
        with self.lock:
            now = time.monotonic()
            if self.tokens.get(token, 0) <= now:
                self.tokens.pop(token, None)
                return False
            if logout:
                del self.tokens[token]
            else:
                self.tokens[token] = now + IDLE_SECONDS
            return True


class Handler(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass

    @property
    def host(self):
        return "127.0.0.1:%d" % self.server.server_port

    def reply(self, body, mime="application/json"):
        self.send_response(200)
        if mime.startswith(("text/", "application/json")):
            mime += "; charset=utf-8"
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        cache = "private, no-cache" if self.path.startswith("/earth/") else "no-store"
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        # r143 decodes GLB image blobs and builds a local Draco worker.
        self.send_header("Content-Security-Policy", (
            "default-src 'self'; connect-src 'self' blob:; img-src 'self' blob: data:; "
            "worker-src blob:; frame-ancestors 'none'; object-src 'none'; "
            "base-uri 'none'; form-action 'none'"
        ))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get("Host") != self.host or self.path not in FILES:
            return self.send_error(404)
        name, mime = FILES[self.path]
        self.reply((STATIC/name).read_bytes(), mime)

    def do_POST(self):
        if (self.path not in ("/api", "/unlock", "/logout", "/activity") or self.headers.get("Host") != self.host or
                self.headers.get("Origin") != "http://" + self.host or
                self.headers.get("Content-Type") != "application/json"):
            return self.send_error(403)
        if self.path != "/unlock":
            token = self.headers.get("X-Dayflow-Session")
            if not self.server.sessions.authorize(token, self.path == "/logout"):
                return self.send_error(401)
            if self.path != "/api":
                return self.reply(b"{}")
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 < n <= LIMIT + 1024:
                return self.send_error(413)
            if self.path == "/unlock" and n > 2048:
                return self.send_error(413)
            args = json.loads(self.rfile.read(n).decode())
            if not isinstance(args, dict):
                return self.send_error(400)
            if self.path == "/unlock":
                status, result = self.server.sessions.login(args.get("password"))
                if status != 200:
                    return self.send_error(status)
            else:
                result = self.server.store.run(**args)
            self.reply(json.dumps(result, ensure_ascii=False).encode())
        except Conflict:
            self.send_error(409)
        except (ValueError, TypeError, KeyError, RecursionError, OverflowError):
            self.send_error(400)
        except (sqlite3.Error, OSError):
            self.send_error(500)


if __name__ == "__main__":
    if os.name == "posix":
        os.umask(0o077)
    with ThreadingHTTPServer(("127.0.0.1", 8765), Handler) as server:
        server.sessions = Sessions()
        server.store = Store(Path.home()/".dayflow")
        print("Open http://127.0.0.1:8765   Ctrl+C to stop")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
