import json
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from app import Handler, ThreadingHTTPServer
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
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                for origin, status in [('https://example.org', 403), ('null', 403),
                                       ('http://127.0.0.1:%d' % server.server_port, 200)]:
                    conn = HTTPConnection(*server.server_address)
                    conn.request('POST', '/api', json.dumps(dict(op='save', rev=0, data=self.data)),
                                 {'Origin': origin, 'Content-Type': 'application/json'})
                    self.assertEqual(conn.getresponse().status, status)
                    conn.close()
            finally:
                server.shutdown()
