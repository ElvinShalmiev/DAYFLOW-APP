import json
import secrets
import sqlite3
from pathlib import Path
from contextlib import closing
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from app import Sessions, Handler, ThreadingHTTPServer
from database import Store, Conflict


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = tmp.name
        self.store = Store(self.path)
        self.password = secrets.token_urlsafe(24)
        self.key = self.store.initialize(self.password)
        self.data = self.run_store()['data']

    def run_store(self, *args):
        return self.store.run(self.key, *args)

    def test_empty(self):
        self.assertEqual(self.data['tasks'], [])

    def test_restart_and_stale_write(self):
        self.data['name'] = 'Example'
        self.run_store('save', 0, self.data)
        self.assertEqual(Store(self.path).run(self.key)['data'], self.data)
        self.assertRaises(Conflict, self.run_store, 'save', 0, self.data)

    def test_restore_and_import(self):
        name = self.run_store('backup', 0)['backups'][0]
        self.data['name'] = 'Changed'
        self.run_store('import', 0, self.data)
        restored = self.run_store('restore', 1, name)
        self.assertEqual(restored['data']['name'], '')
        self.assertEqual(len(restored['backups']), 3)

    def test_invalid(self):
        for changes in [dict(days=[]), dict(tasks=[{}]), dict(version=2),
                        dict(notes={'invalid': 'test'}), dict(events=[None])]:
            self.assertRaises(ValueError, self.run_store, 'import', 0, dict(self.data, **changes))
        self.assertRaises(ValueError, self.run_store, 'restore', 0, '../dayflow.sqlite')
        self.assertEqual(self.run_store()['rev'], 0)

    def test_origin(self):
        with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
            server.store = self.store
            server.sessions = Sessions(self.store)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                for origin, status in [('https://example.org', 403), ('null', 403),
                                       ('http://127.0.0.1:%d' % server.server_port, 401)]:
                    conn = HTTPConnection(*server.server_address)
                    conn.request('POST', '/api', json.dumps(dict(op='save', rev=0, data=self.data)),
                                 {'Origin': origin, 'Content-Type': 'application/json'})
                    self.assertEqual(conn.getresponse().status, status)
                    conn.close()
            finally:
                server.shutdown()

    def test_sessions(self):
        from unittest.mock import patch
        password = self.password
        auth = Sessions(self.store)
        self.assertEqual(auth.login(password + 'x')[0], 401)
        with patch("app.time.monotonic", return_value=0) as clock:
            token = auth.login(password)[1]['token']
            self.assertFalse(auth.authorize('bad'))
            clock.return_value = 899
            self.assertTrue(auth.authorize(token))
            clock.return_value = 1799
            self.assertFalse(auth.authorize(token))
            token = auth.login(password)[1]['token']
            self.assertTrue(auth.authorize(token, logout=True))
            self.assertFalse(auth.authorize(token))

    def test_protected_storage(self):
        marker = 'Private synthetic workspace'
        self.data['name'] = marker
        self.run_store('save', 0, self.data)
        self.run_store('backup', 1)
        for path in [self.store.path, *self.store.backup_paths()]:
            raw = path.read_bytes()
            self.assertNotIn(marker.encode(), raw)
            self.assertNotIn(self.password.encode(), raw)
            self.assertNotIn(self.key, raw)
        reopened = Store(self.path)
        self.assertIsNone(reopened.unlock(self.password + 'x'))
        self.assertEqual(reopened.run(reopened.unlock(self.password))['data'], self.data)
        with closing(sqlite3.connect(self.store.path)) as db, db:
            db.execute('UPDATE workspace SET rev=rev+1')
        with self.assertRaises(ValueError):
            self.run_store()

    def test_protect_legacy_and_backups(self):
        root = Path(self.path) / 'legacy'
        root.mkdir()
        (root / 'backups').mkdir()
        dbfile = root / 'dayflow.sqlite'
        backup = root / 'backups' / '20260101-010101-0123456789.sqlite'
        self.data['name'] = 'Previous synthetic data'
        for file in (dbfile, backup):
            with closing(sqlite3.connect(file)) as db, db:
                db.execute('CREATE TABLE workspace(id INTEGER PRIMARY KEY, rev INTEGER, body TEXT)')
                db.execute('INSERT INTO workspace VALUES(1,7,?)', (json.dumps(self.data),))
                db.execute('PRAGMA user_version=1')
        store = Store(root)
        self.assertEqual(store.schema, 1)
        key = store.initialize(self.password)
        store.migrate_backup(backup, key)
        self.assertEqual(store.run(key)['rev'], 7)
        self.assertEqual(store.run(key, 'restore', 7, backup.name)['data'], self.data)
        for file in (dbfile, backup):
            self.assertNotIn(self.data['name'].encode(), file.read_bytes())
        with self.assertRaises(ValueError):
            Store(root).initialize(self.password)

    def test_invalid_legacy_is_never_reset(self):
        root = Path(self.path) / 'invalid'
        root.mkdir()
        file = root / 'dayflow.sqlite'
        with closing(sqlite3.connect(file)) as db, db:
            db.execute('CREATE TABLE workspace(id INTEGER PRIMARY KEY, rev INTEGER, body TEXT)')
            db.execute("INSERT INTO workspace VALUES(1,3,'{}')")
            db.execute('PRAGMA user_version=1')
        before = file.read_bytes()
        with self.assertRaises(ValueError):
            Store(root).initialize(self.password)
        self.assertEqual(file.read_bytes(), before)
