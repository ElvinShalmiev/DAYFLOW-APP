"""A versioned workspace document with optimistic concurrency control."""
import hashlib
import hmac
import json
import secrets

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import re
import sqlite3
from contextlib import closing
from datetime import date, datetime
from pathlib import Path
from uuid import uuid4

LIMIT = 16 * 1024 * 1024
EMPTY = dict(version=1, tasks=[], events=[], notes={}, days=[0,1,2,3,4], name="", dark=False)


def require(ok):
    if not ok:
        raise ValueError("Invalid workspace")


def day(value):
    require(type(value) is str and date.fromisoformat(value).isoformat() == value)


def string(value, length=10000):
    require(type(value) is str and len(value) <= length and "\0" not in value)


def validate(data):
    require(type(data) is dict and data.keys() == EMPTY.keys())
    for key, default in EMPTY.items():
        require(type(data[key]) is type(default))
    require(data["version"] == 1)
    string(data["name"], 60)
    days = data["days"]
    require(days and all(type(i) is int and 0 <= i <= 6 for i in days))
    require(len(set(days)) == len(days))
    for d, note in data["notes"].items():
        day(d)
        string(note)
    ids = set()
    for t in data["tasks"]:
        require(type(t) is dict and set(t) == set(
            "id title description notes category priority created scheduled original done count carried".split()))
        for k in ("created", "scheduled", "original"):
            day(t[k])
        if t["done"] is not None:
            day(t["done"])
        string(t["id"], 36)
        require(re.fullmatch("[a-f0-9-]{36}", t["id"]) and t["id"] not in ids)
        ids.add(t["id"])
        string(t["title"], 240)
        require(t["title"].strip() and t["priority"] in ("Low","Normal","High"))
        string(t["category"], 60)
        string(t["notes"])
        string(t["description"])
        require(type(t["count"]) is int and 0 <= t["count"] <= 4000000)
        require(type(t["carried"]) is bool)
    require(len(data["events"]) <= 120002)
    for e in data["events"]:
        require(type(e) is dict and set(e) == {"day","id","title","kind"})
        day(e["day"])
        string(e["title"], 240)
        string(e["id"], 36)
        require(re.fullmatch("[a-f0-9-]{36}", e["id"]))
        require(e["kind"] in ("created","planned","completed","reopened","carried","forwarded","removed"))
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    require(len(raw.encode()) <= LIMIT)
    return raw


class Conflict(Exception):
    pass


BACKUP_NAME = re.compile(r"[0-9]{8}-[0-9]{6}-[a-f0-9]{10}\.sqlite")
ITERATIONS = 600_000


def derive(password, salt):
    require(type(password) is str and 0 < len(password) <= 256)
    master = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    # Separate authentication and data keys. Neither is the stored verifier.
    key = hmac.digest(master, b"DAYFLOW/data/v2", "sha256")
    verifier = hmac.digest(master, b"DAYFLOW/login/v2", "sha256")
    return key, verifier


def seal(key, rev, raw):
    nonce = secrets.token_bytes(12)
    aad = f"DAYFLOW/workspace/v2/{rev}".encode()
    return nonce + AESGCM(key).encrypt(nonce, raw.encode(), aad)


def unseal(key, rev, body):
    require(type(body) is bytes and 28 <= len(body) <= LIMIT + 28)
    try:
        return AESGCM(key).decrypt(
            body[:12], body[12:], f"DAYFLOW/workspace/v2/{rev}".encode()
        )
    except InvalidTag:
        raise ValueError("Workspace authentication failed") from None


def connect(path, mode="ro"):
    require(path.is_file() and not path.is_symlink())
    db = sqlite3.connect(path.as_uri() + "?mode=" + mode, uri=True)
    db.execute("PRAGMA trusted_schema=OFF")
    return db


def version(path):
    with closing(connect(path)) as db:
        n = db.execute("PRAGMA user_version").fetchone()[0]
        require(n in (1, 2))
        return n


class Store:
    """The database holds the salt and verifier. Session keys live only in RAM."""

    def __init__(self, root):
        root = Path(root).absolute()
        self.path = root / "dayflow.sqlite"
        self.backups = root / "backups"
        for folder in (root, self.backups):
            require(not folder.is_symlink())
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        require(not self.path.is_symlink())
        self.schema = version(self.path) if self.path.exists() else None
        if self.schema is None and any(self.backups.glob("*.sqlite")):
            raise ValueError("Missing workspace with existing backups")
        if self.schema == 2:
            with closing(connect(self.path)) as db:
                self.salt, self.verifier = self.parameters(db)

    @staticmethod
    def parameters(db):
        row = db.execute("SELECT salt, verifier FROM vault WHERE id=1").fetchone()
        require(row and all(type(x) is bytes for x in row))
        require(len(row[0]) == 16 and len(row[1]) == 32)
        return row

    def backup_paths(self):
        return sorted(p for p in self.backups.glob("*.sqlite")
                      if BACKUP_NAME.fullmatch(p.name) and not p.is_symlink() and p.is_file())

    def initialize(self, password):
        require(self.schema in (None, 1))
        require(len(password.strip()) >= 14)
        salt = secrets.token_bytes(16)
        key, verifier = derive(password, salt)
        if self.schema is None:
            # Exclusive creation avoids overwriting a second launcher's database.
            self.path.touch(mode=0o600, exist_ok=False)
        self._encrypt_file(self.path, self.schema or 0, key, salt, verifier)
        self.salt, self.verifier, self.schema = salt, verifier, 2
        return key

    def _encrypt_file(self, path, expected, key, salt, verifier):
        # Each conversion is atomic. Validate and decrypt the result before commit.
        with closing(connect(path, "rw")) as db, db:
            db.execute("PRAGMA secure_delete=ON")
            db.execute("BEGIN IMMEDIATE")
            require(db.execute("PRAGMA user_version").fetchone()[0] == expected)
            if expected == 0:
                db.execute("CREATE TABLE workspace(id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER, body BLOB)")
                db.execute("INSERT INTO workspace VALUES(1,0,?)", (seal(key, 0, validate(EMPTY)),))
                original = EMPTY
            else:
                require(db.execute("SELECT count(*) FROM workspace").fetchone()[0] == 1)
                rev, raw = db.execute("SELECT rev,body FROM workspace WHERE id=1").fetchone()
                original = json.loads(raw)
                db.execute("UPDATE workspace SET body=? WHERE id=1",
                           (seal(key, rev, validate(original)),))
            db.execute("CREATE TABLE vault(id INTEGER PRIMARY KEY CHECK(id=1), salt BLOB, verifier BLOB)")
            db.execute("INSERT INTO vault VALUES(1,?,?)", (salt, verifier))
            db.execute("PRAGMA user_version=2")
            require(self.read(db, key)[1] == original)

    def migrate_backup(self, path, key):
        require(path.parent == self.backups and BACKUP_NAME.fullmatch(path.name))
        with closing(connect(self.path)) as db:
            self.read(db, key)
        self._encrypt_file(path, 1, key, self.salt, self.verifier)

    def unlock(self, password):
        key, verifier = derive(password, self.salt)
        return key if hmac.compare_digest(verifier, self.verifier) else None

    @staticmethod
    def read(db, key):
        require(db.execute("PRAGMA user_version").fetchone()[0] == 2)
        row = db.execute("SELECT rev,body FROM workspace WHERE id=1").fetchone()
        require(row and type(row[0]) is int and row[0] >= 0)
        rev, body = row
        data = json.loads(unseal(key, rev, body))
        validate(data)
        return rev, data

    def backup(self):
        name = datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid4().hex[:10] + ".sqlite"
        target = self.backups / name
        target.touch(mode=0o600, exist_ok=False)
        with closing(connect(self.path)) as src, closing(connect(target, "rw")) as dest:
            src.backup(dest)

    def run(self, key, op="load", rev=None, data=None):
        with closing(connect(self.path, "rw")) as db, db:
            if op != "load":
                db.execute("BEGIN IMMEDIATE")
            current, state = self.read(db, key)
            if op != "load" and (type(rev) is not int or rev != current):
                raise Conflict
            if op == "backup":
                self.backup()
            elif op in ("save", "import", "restore"):
                if op == "restore":
                    require(type(data) is str and BACKUP_NAME.fullmatch(data))
                    with closing(connect(self.backups / data)) as src:
                        _, data = self.read(src, key)
                body = validate(data)
                if op != "save":
                    self.backup()
                current += 1
                db.execute("UPDATE workspace SET rev=?,body=? WHERE id=1",
                           (current, seal(key, current, body)))
                state = data
            else:
                require(op == "load")
            return dict(rev=current, data=state,
                        backups=[p.name for p in reversed(self.backup_paths())])
