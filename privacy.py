"""Local guard for new commits. Never display matching values or contact a remote."""
from pathlib import Path
import re
import subprocess
import sys

ALIAS = 'DAYFLOW Maintainer'
ADDRESS = 'dayflow@users.invalid'  # Reserved, non-routable address.
EMAIL = re.compile(rb'(?i)[\w.%+-]+@[\w.-]+\.[a-z]{2,}')
SENSITIVE = re.compile(
    rb'-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|'
    rb'(?<![\w])(?:gh[pousr]_|github_pat_|glpat-|sk_live_|AKIA|xox[baprs]-)[\w-]{14,}|'
    rb'(?i:https?://[^\s/]+@|(?:password|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*["\x27][^"\x27\n]{6,}["\x27])|'
    rb'(?i:["\x27][0-9a-f]{64}["\x27])'
)


def git(*args):
    return subprocess.check_output(['git', *args])


def check_bytes(data):
    if any(m.group() != ADDRESS.encode() for m in EMAIL.finditer(data)):
        raise ValueError('Email address detected')
    if SENSITIVE.search(data):
        raise ValueError('Possible embedded credential or verifier')


def check_identity():
    expected = f'{ALIAS} <{ADDRESS}> '.encode()
    for role in ('GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'):
        if not git('var', role).startswith(expected):
            raise ValueError('Git identity is not the private project alias')


def check_file(name, data):
    check_bytes(name.encode())
    if re.search(r'(^|/)\.env|\.(?:zip|sqlite3?|db|log|pem|key|pyc|dayflow)$', name, re.I):
        raise ValueError('Private or generated file detected')
    check_bytes(data)
    if name in ('app.js', 'static/app.js') and re.search(rb'(?m)^\s*name:\s*"[^"]+",\s*$', data):
        raise ValueError('Review nonempty default name')


def staged():
    check_identity()
    for row in git('ls-files', '-s', '-z').split(b'\0'):
        if not row:
            continue
        attrs, path = row.split(b'\t', 1)
        mode, sha, stage = attrs.split()
        if mode not in (b'100644', b'100755') or stage != b'0':
            raise ValueError('Unexpected link, submodule or unmerged entry')
        check_file(path.decode('utf-8'), git('cat-file', 'blob', sha.decode()))


def install():
    if subprocess.run(['git', 'config', '--get', 'core.hooksPath'],
                      stdout=subprocess.DEVNULL).returncode != 1:
        raise ValueError('Existing hooks path configured. Preserve it and integrate manually.')
    hooks = Path(git('rev-parse', '--absolute-git-dir').decode().strip()) / 'hooks'
    if hooks.is_symlink():
        raise ValueError('Symlinked hooks directory')
    hooks.mkdir(exist_ok=True)
    script = """#!/bin/sh
set -eu
guard="$(dirname "$0")/dayflow-privacy.py"
if command -v python3 >/dev/null 2>&1; then
  exec python3 -IB "$guard" "$@"
else
  exec py -3 -IB "$guard" "$@"
fi
"""
    targets = {'dayflow-privacy.py': Path(__file__).read_bytes(),
               'pre-commit': script.encode(), 'commit-msg': script.encode()}
    for name, data in targets.items():
        path = hooks / name
        if path.is_symlink() or (path.exists() and path.read_bytes() != data):
            raise ValueError('Existing hook found. No hooks overwritten.')
    for name, data in targets.items():
        path = hooks / name
        if not path.exists():
            with path.open('xb') as f:
                f.write(data)
            path.chmod(0o700)
    git('config', '--local', 'user.name', ALIAS)
    git('config', '--local', 'user.email', ADDRESS)
    git('config', '--local', 'user.useConfigOnly', 'true')
    check_identity()
    print('Local commit alias and privacy checks installed.')


if __name__ == '__main__':
    try:
        if sys.argv[1:] == ['--install']:
            install()
        elif len(sys.argv) == 2:
            check_identity()
            check_bytes(Path(sys.argv[1]).read_bytes())
        else:
            staged()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        text = str(error) if type(error) is ValueError else 'Could not complete privacy check'
        raise SystemExit('DAYFLOW: ' + text)
