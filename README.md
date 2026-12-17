# DAYFLOW

A personal daily planner with a local Python server, an encrypted SQLite workspace and an optional browser-only version. The 3D Earth, Three.js, Draco and all media are bundled locally. Day-to-day use requires no internet connection.

## Start the private Python app

Use Python 3.10+ with SQLite, a current Chrome, Edge or Firefox, and the Python `cryptography` library. Extract the project into a new folder. Stop any older DAYFLOW server first. Neither the project folder nor Git should contain your workspace.

### Ubuntu

Run these commands in the extracted folder. Python's venv support may need the Ubuntu package `python3-venv`.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
sh start.sh
```

### Windows

Open PowerShell in the extracted folder. Install Python with its launcher if needed.

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\start.bat
```

The pip step downloads the library and its dependencies once. On an offline machine, use a trusted matching wheel directory and add `--no-index --find-links PATH_TO_WHEELS` to the pip command. If your system Python already has the library, the launchers can use it without a virtual environment.

1. On first launch create a **new, unique passphrase of at least 14 characters** in your private terminal. Typing is hidden. Keep it in a password manager. Never put it in a command line, repository, issue or chat.
2. Visit **http://127.0.0.1:8765/** and unlock with that passphrase. Keep the terminal open. Repeat only the launcher step on subsequent days. Ctrl+C stops the server.
3. Refresh, log out in Settings or leave the tab inactive for 15 minutes to lock it. Sessions are per tab. A server restart invalidates all session tokens.

**There is no default password, password recovery service or back door.** Keep an independently encrypted export and its passphrase safe. A SQLite backup requires the original workspace password. A portable export uses a separate passphrase you choose when exporting.

## Upgrading an existing workspace

The local data directory is `~/.dayflow` on Ubuntu or `%USERPROFILE%\.dayflow` on Windows. Before upgrading, stop all older copies and preserve a private recovery copy on an encrypted disk. Never place it inside this project. The new local app detects the previous SQLite format and asks you to type `ENCRYPT` before converting the database in place. It asks separately before converting recognized legacy backups. Review both prompts. Each file is converted in its own transaction, and the converted contents are checked before commit. If interrupted, restart and complete any pending conversions.

Declining backup conversion leaves those backups unencrypted and unusable for direct restore until you finish conversion. Unrecognized files, old exports, manual copies and filesystem remnants are not automatically erased. Do not run older app versions against converted data. If setup reports a problem, keep the entire private folder and investigate before retrying. The app never intentionally resets an unreadable database.

## Browser version and moving your work

Use the original trusted HTTPS origin and browser profile. Static sites cannot provide server-side authentication. Each browser profile creates its own passphrase and workspace. This passphrase is independent of the Python app. Close old tabs before upgrading. On first use, the browser offers to encrypt existing legacy tasks if present. Use a private device and do this promptly. Legacy data had no cryptographic access control, so anyone with access to that profile could claim it before you.

Browser data stays in that browser's IndexedDB. Clearing site data, private browsing, storage eviction or switching origins can lose access. Other scripts on the same origin, compromised site code or browser extensions can read an unlocked workspace or capture a passphrase. Use the offline Python app for sensitive work.

- To move from the previous Pages version, use its **Export JSON** on a trusted device, protect that plaintext file, then choose **Settings → Import backup** in the private Python app. Import replaces the current workspace after confirmation. It does not merge. The Python app first makes a protected safety backup.
- In this release use **Settings → Export encrypted**. Keep the downloaded `.dayflow` file and its separate passphrase safe. It works in the Python app and in an empty browser workspace. Verify a restore before retiring older copies.
- The browser stores theme, motion, transparency and layout preferences separately in localStorage. Exports do not include these preferences.

## Storage and recovery

The local server listens only on IPv4 loopback. Do not expose it via a proxy or public interface. A unique random salt and a verifier are stored in the private SQLite database. PBKDF2-HMAC-SHA256 with 600,000 iterations derives independent authentication and encryption keys using separate HMAC labels. AES-256-GCM authenticates the workspace payload with a fresh nonce on each write. The app encrypts task contents, not SQLite headers, filenames, file sizes or revision numbers. The browser uses Web Crypto with PBKDF2 and AES-256-GCM. Use disk encryption and a private OS account as well.

- **Settings → Create backup** creates a local encrypted SQLite copy in the private backups folder. Keep copies on a separate, protected device. To restore an app-created backup with the same key, put the file under its original name in that folder and use its Restore button. A safety backup is made first.
- For standalone recovery, stop the server, preserve the original private directory separately and place a known good protected SQLite backup in a fresh private directory under the name `dayflow.sqlite`. Restart with the password associated with that backup. Never delete the original directory during recovery.
- Backups are retained until manually retired. Deleted task titles remain in historical events. Use one editing tab. Stale writes are rejected. Keep below 16 MiB and about 120,000 events.

## Daily use

1. In Settings, enter your preferred name and select working days. Sunday through Thursday is the default. The moon button switches themes.
2. Press Enter in quick add. Click a title or its options to edit, reorder within the group, schedule, or delete. Valid edits save after 600 ms. Done saves immediately. Name and review notes save on leaving the field. Wait for saves before closing the tab.
3. Toggle the checkbox to finish a task. Expand Completed to reopen. Finishing early moves a task to today. Reopening an older completion creates a new plan for today while preserving the old completion.
4. Plan Tomorrow opens the next working day. Use the same action in task details to move one task. Use the date field for other days. Press / to search across dates, including description, notes and category. Use the priority dropdown to narrow results.
5. End of Day opens History at today. Pick any date in the calendar to review its plan, completed items, creations, incoming and outgoing tasks. Click a historical title to access the current task if it still exists. Historical event titles are snapshots. Deleting a task retains historical activity. No daily closing step is necessary.

The browser checks its local date on startup, focus, visibility changes and every 30 seconds. On a configured working day each unfinished overdue task advances in place once per missed working day, including today. Each move records outgoing and incoming events. Friday and Saturday are skipped by default. A task from Thursday therefore rolls once on Sunday and twice by Monday. No automatic changes occur on days off. Missed holidays follow the configured weekday rules. There is no holiday calendar. Current weekday settings apply to missed days.

Daily completion is completed tasks divided by the day's plan. Moving a task out of today's or a future plan removes it from that denominator. Later rollovers leave previous dates intact.

## Earth background and appearance

Use Settings → Appearance to adjust the theme, background motion, glass opacity and layout. Static freezes the shader. Reduced also suppresses interface animations. The OS reduced-motion setting takes precedence. Appearance preferences persist in this browser separately from your workspace and JSON backups.

The fixed Earth canvas follows native document scroll. Short views stay at the opening horizon. Longer task lists move the globe left, right and back to centre. The canvas never handles clicks or wheel gestures. The renderer pauses when the tab is hidden. If WebGL, WebP or a required asset fails, the interface remains usable over a solid space colour.

Serve the application with the Python launcher or an HTTP(S) static server. The renderer uses ES modules and fetches the original GLB models, cloud texture and decoder from the same origin. Keep the entire `static/earth/` directory with the app. There is no runtime CDN or build step. `static/background.js` owns the lifecycle, `earth/scene.js` holds the scene and motion settings, and `earth/shaders.js` holds the GLSL. See `earth/NOTICE.txt` for third-party sources and licences.

Use the flag and calendar next to quick add to set priority and schedule. On larger screens the sidebar calendar opens a daily review. On narrow displays use History and its date picker.

## Git privacy

The application works without Git. The optional command below configures a neutral name and a reserved non-deliverable email alias **only in this clone**. It installs local pre-commit and commit-message checks. Review `privacy.py` before running it. Existing unrelated hooks are preserved. Re-install protections in every new clone. On Windows use `py -3` instead of `python3`.

```sh
python3 -IB privacy.py --install
```

In GitHub Settings → Emails enable private email and protection against pushes exposing your email. These options do not sanitize previous commits. The local alias is not linked to a GitHub account. A GitHub-provided private address can still link the account to a commit. The guard checks common email and credential patterns. It is not a substitute for manual review. Run `python3 -IB privacy.py` to scan the staged index.

### Preparing a new private GitLab repository

For a fresh source ZIP only, run `git init -b main` before installing the local guard. Protect the local alias before your first commit. Review staged content locally. Do not publish existing history, archives or personal data without a separate privacy review.

```sh
git add .gitignore README.md CHANGELOG.md app.py database.py privacy.py requirements.txt static tests index.html start.sh start.bat
git diff --cached --stat
python3 -IB privacy.py
git commit -m "Initialize private DAYFLOW workspace"
git remote add gitlab https://gitlab.com/YOUR_NAMESPACE/dayflow.git
git push -u gitlab main
```

Use only a reviewed, approved private destination. For later updates back up first, stop the server, pull only from your trusted remote with `git pull --ff-only`, review any dependency changes and restart. Serve only the contents of `static/` for a static site. Never publish the entire working directory.

## Verification

Run `python3 -B -m unittest discover -s tests -v` and `node tests/test_model.js`. The optional browser tests require Playwright and Chromium. Node 22+ is only used for model tests. The tests use generated credentials and isolated temporary data.
