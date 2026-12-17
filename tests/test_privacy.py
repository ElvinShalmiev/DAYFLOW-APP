import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from privacy import check_file, check_bytes


class Privacy(unittest.TestCase):
    def test_release_allowlist(self):
        root = Path(__file__).resolve().parents[1]
        for line in (root / ".gitignore").read_text().splitlines():
            if line.startswith("!/") and not line.endswith("/"):
                filename = line[2:]
                check_file(filename, (root / filename).read_bytes())

    def test_private_patterns(self):
        with self.assertRaises(ValueError):
            check_bytes(b"private" + b"@" + b"example.org")
        with self.assertRaises(ValueError):
            check_bytes(b'ghp_' + secrets.token_hex(18).encode())
        with self.assertRaises(ValueError):
            check_bytes(b'"' + secrets.token_hex(32).encode() + b'"')
        with self.assertRaises(ValueError):
            check_file("tasks.sqlite", b"")
        with self.assertRaises(ValueError):
            check_file("static/app.js", b'    name: "Private",')

    @unittest.skipUnless(shutil.which('git'), 'Git is unavailable')
    def test_hooks_without_committing(self):
        with tempfile.TemporaryDirectory() as root:
            env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
            env.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)
            def call(*args):
                return subprocess.run(args, cwd=root, env=env, capture_output=True)
            self.assertEqual(call('git', 'init', '-q').returncode, 0)
            script = Path(__file__).resolve().parents[1] / 'privacy.py'
            self.assertEqual(call(sys.executable, '-IB', str(script), '--install').returncode, 0)
            guard = str(Path(root) / '.git/hooks/dayflow-privacy.py')
            self.assertEqual(call(sys.executable, '-IB', guard).returncode, 0)
            env['GIT_AUTHOR_EMAIL'] = 'private' + '@' + 'example.org'
            self.assertNotEqual(call(sys.executable, '-IB', guard).returncode, 0)
            del env['GIT_AUTHOR_EMAIL']
            secret = 'ghp_' + secrets.token_hex(18)
            (Path(root) / 'example.js').write_text(secret)
            self.assertEqual(call('git', 'add', 'example.js').returncode, 0)
            result = call(sys.executable, '-IB', guard)
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn(secret.encode(), result.stderr + result.stdout)
