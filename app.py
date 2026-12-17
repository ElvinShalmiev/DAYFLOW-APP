import getpass
import sys
import warnings
import secrets
import threading
import time
import json
import os
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
try:
    from database import Store, Conflict, LIMIT, version
except ModuleNotFoundError as error:
    if error.name != "cryptography":
        raise
    raise SystemExit("DAYFLOW needs the cryptography library. Follow the setup steps in README.md.") from None

STATIC = Path(__file__).resolve().parent / "static"
FILES = {"/": ("index.html","text/html"), "/style.css": ("style.css","text/css"),
         "/vault.js": ("vault.js", "text/javascript"),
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


IDLE_SECONDS = 900


class Sessions:
    def __init__(self, store):
        self.store = store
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
            key = self.store.unlock(password)
            if key is None:
                self.failures = min(10, self.failures + 1)
                if self.failures >= 5:
                    self.retry_at = now + 2 ** (self.failures - 4)
                return 401, {}
            self.failures = 0
            self.expire(time.monotonic())
            token = secrets.token_urlsafe(32)
            self.tokens[token] = (time.monotonic() + IDLE_SECONDS, key)
            return 200, {"token": token}

    def expire(self, now):
        self.tokens = {t: entry for t, entry in self.tokens.items() if entry[0] > now}

    def authorize(self, token, logout=False):
        with self.lock:
            now = time.monotonic()
            self.expire(now)
            if token not in self.tokens:
                return None
            _, key = self.tokens.pop(token)
            if not logout:
                self.tokens[token] = (now + IDLE_SECONDS, key)
            return key


class LocalServer(ThreadingHTTPServer):
    def service_actions(self):
        # Evict inactive keys even if the browser crashed without logging out.
        with self.sessions.lock:
            self.sessions.expire(time.monotonic())


class Handler(BaseHTTPRequestHandler):
    timeout = 10

    def version_string(self):
        return "DAYFLOW"

    def send_error(self, code, message=None, explain=None):
        self.close_connection = True
        self.reply(b'{"error":"Request rejected"}', status=code)

    def log_message(self, *args):
        pass

    @property
    def host(self):
        return "127.0.0.1:%d" % self.server.server_port

    def reply(self, body, mime="application/json", status=200):
        self.send_response(status)
        if mime.startswith(("text/", "application/json")):
            mime += "; charset=utf-8"
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        cache = "private, no-cache" if self.path.startswith("/earth/") else "no-store"
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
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
            key = self.server.sessions.authorize(token, self.path == "/logout")
            if key is None:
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
                result = self.server.store.run(key, **args)
            self.reply(json.dumps(result, ensure_ascii=False).encode())
        except Conflict:
            self.send_error(409)
        except (ValueError, TypeError, KeyError, RecursionError, OverflowError):
            self.send_error(400)
        except (sqlite3.Error, OSError):
            self.send_error(500)


def private_input(label):
    if not sys.stdin.isatty():
        raise ValueError("Interactive terminal required")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        return getpass.getpass(label)


def prepare(root):
    store = Store(root)
    key = None
    if store.schema != 2:
        print("Create a new private DAYFLOW passphrase. Keep it in a password manager.")
        print("There is no password reset. Use at least 14 characters.")
        if store.schema == 1:
            print("Existing workspace detected. Close older versions and keep a private recovery copy.")
            if input("Encrypt this workspace in place? Type ENCRYPT to continue: ") != "ENCRYPT":
                raise SystemExit("Cancelled. Workspace unchanged.")
        while True:
            password = private_input("New passphrase: ")
            if len(password.strip()) < 14 or len(password.encode("utf-16-le")) > 512:
                print("Use 14 to 256 characters.")
            elif password == private_input("Confirm passphrase: "):
                break
            else:
                print("Passphrases do not match.")
        key = store.initialize(password)
        del password
        print("Workspace encrypted.")
    legacy = []
    for path in store.backup_paths():
        try:
            if version(path) == 1:
                legacy.append(path)
        except (ValueError, OSError, sqlite3.Error):
            print("Warning: an unreadable backup could not be checked. Keep it private.")
    if legacy:
        print(f"Found {len(legacy)} unencrypted DAYFLOW backups.")
        if input("Encrypt these backups in place? Type ENCRYPT to continue: ") == "ENCRYPT":
            if key is None:
                key = store.unlock(private_input("Workspace passphrase: "))
            if key is None:
                raise SystemExit("Incorrect passphrase. No backups changed.")
            for path in legacy:
                store.migrate_backup(path, key)
            print("Backups encrypted.")
        else:
            print("Warning: previous backups remain unencrypted. Restart to migrate them.")
    return store


if __name__ == "__main__":
    if os.name == "posix":
        os.umask(0o077)
    try:
        with LocalServer(("127.0.0.1", 8765), Handler) as server:
            server.store = prepare(Path.home() / ".dayflow")
            server.sessions = Sessions(server.store)
            print("Open http://127.0.0.1:8765   Ctrl+C to stop")
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except (sqlite3.Error, OSError, ValueError, EOFError, getpass.GetPassWarning):
        raise SystemExit("Could not start securely. Use a private terminal, check the port and workspace, "
                         "and preserve the database and backups. No automatic reset was performed.")
