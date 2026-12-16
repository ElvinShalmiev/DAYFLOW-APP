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


class Handler(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass

    @property
    def host(self):
        return "127.0.0.1:%d" % self.server.server_port

    def reply(self, body, mime="application/json"):
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get("Host") != self.host or self.path not in FILES:
            return self.send_error(404)
        name, mime = FILES[self.path]
        self.reply((STATIC/name).read_bytes(), mime)

    def do_POST(self):
        if (self.path != "/api" or self.headers.get("Host") != self.host or
                self.headers.get("Origin") != "http://" + self.host or
                self.headers.get("Content-Type") != "application/json"):
            return self.send_error(403)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 < n <= LIMIT + 1024:
                return self.send_error(413)
            args = json.loads(self.rfile.read(n).decode())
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
        server.store = Store(Path.home()/".dayflow")
        print("Open http://127.0.0.1:8765   Ctrl+C to stop")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
