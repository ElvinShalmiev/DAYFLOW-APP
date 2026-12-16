"""A versioned workspace document with optimistic concurrency control."""
import json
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


class Store:
    def __init__(self, root):
        root = Path(root)
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.backups = root / "backups"
        self.backups.mkdir(mode=0o700, exist_ok=True)
        self.path = root / "dayflow.sqlite"
        exists = self.path.exists()
        with closing(sqlite3.connect(self.path)) as db, db:
            if not exists:
                db.execute("BEGIN IMMEDIATE")
                db.execute("CREATE TABLE workspace(id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER, body TEXT)")
                db.execute("INSERT INTO workspace VALUES(1,0,?)", (validate(EMPTY),))
                db.execute("PRAGMA user_version=1")
            self.read(db)

    @staticmethod
    def read(db):
        require(db.execute("PRAGMA user_version").fetchone()[0] == 1)
        rev, body = db.execute("SELECT rev,body FROM workspace WHERE id=1").fetchone()
        data = json.loads(body)
        validate(data)
        return rev, data

    def backup(self):
        name = datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid4().hex[:10] + ".sqlite"
        with closing(sqlite3.connect(self.path)) as src, closing(sqlite3.connect(self.backups/name)) as dest:
            src.backup(dest)

    def run(self, op="load", rev=None, data=None):
        with closing(sqlite3.connect(self.path)) as db, db:
            if op != "load":
                db.execute("BEGIN IMMEDIATE")
            current, state = self.read(db)
            if op != "load" and rev != current:
                raise Conflict
            if op == "backup":
                self.backup()
            elif op in ("save","import","restore"):
                if op == "restore":
                    require(type(data) is str and re.fullmatch(r"\d{8}-\d{6}-[a-f0-9]{10}\.sqlite", data))
                    path = self.backups/data
                    require(path.is_file() and not path.is_symlink())
                    with closing(sqlite3.connect(path.as_uri()+"?mode=ro", uri=True)) as src:
                        _, data = self.read(src)
                body = validate(data)
                if op != "save":
                    self.backup()
                current += 1
                db.execute("UPDATE workspace SET rev=?,body=? WHERE id=1", (current, body))
                state = data
            else:
                require(op == "load")
            return dict(rev=current, data=state, backups=sorted(
                (p.name for p in self.backups.glob("*.sqlite")), reverse=True))
