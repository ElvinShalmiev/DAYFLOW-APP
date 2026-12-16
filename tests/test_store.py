import json
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from app import Sessions, SALT, Handler, ThreadingHTTPServer
from database import Store, Conflict


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = tmp.name
        self.store = Store(self.path)
        self.data = self.store.run()['data']

    def test_empty(self):
        self.assertEqual(self.data['tasks'], [])

    def test_restart_and_stale_write(self):
        self.data['name'] = 'Example'
        self.store.run('save', 0, self.data)
        self.assertEqual(Store(self.path).run()['data'], self.data)
        self.assertRaises(Conflict, self.store.run, 'save', 0, self.data)

    def test_restore_and_import(self):
        name = self.store.run('backup', 0)['backups'][0]
        self.data['name'] = 'Changed'
        self.store.run('import', 0, self.data)
        restored = self.store.run('restore', 1, name)
        self.assertEqual(restored['data']['name'], '')
        self.assertEqual(len(restored['backups']), 3)

    def test_invalid(self):
        for changes in [dict(days=[]), dict(tasks=[{}]), dict(version=2),
                        dict(notes={'invalid': 'test'}), dict(events=[None])]:
            self.assertRaises(ValueError, self.store.run, 'import', 0, dict(self.data, **changes))
        self.assertRaises(ValueError, self.store.run, 'restore', 0, '../dayflow.sqlite')
        self.assertEqual(self.store.run()['rev'], 0)

    def test_origin(self):
        with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
            server.store = self.store
            server.sessions = Sessions()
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
        import hashlib
        import secrets
        from unittest.mock import patch
        password = secrets.token_hex(16)
        auth = Sessions(hashlib.pbkdf2_hmac('sha256', password.encode(), SALT, 600000))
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
