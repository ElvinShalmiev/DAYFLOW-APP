# DAYFLOW

Offline daily planner for one person. Requires Python 3.10+ with SQLite and a current Chrome, Edge or Firefox. No pip install, internet connection or account required.

## Run locally

Extract the ZIP first or clone the repository. Open a terminal in the project folder.

- Ubuntu: run `sh start.sh` or `python3 app.py`.
- Windows: double-click `start.bat` or run `py -3 app.py`. Install Python with its launcher if neither py nor python is available.
- Visit **http://127.0.0.1:8765/** in your browser. Keep the terminal running. Use Ctrl+C to stop. Repeat after restarting your computer.

GitHub Pages starts empty and saves tasks and history in IndexedDB in this browser profile. No task data is sent to GitHub. Other sites on the same origin can access browser storage. Clearing site data or closing a private browsing session can erase it. Use Settings → Export JSON for a backup you can import into the Python app. For sensitive tasks use the offline Python app.

## Daily use

1. In Settings, enter your preferred name and select working days. Sunday through Thursday is the default. The moon button switches themes.
2. Press Enter in quick add. Click a title or its options to edit, reorder within the group, schedule, or delete. Valid edits save after 600 ms. Done saves immediately. Name and review notes save on leaving the field. Wait for saves before closing the tab.
3. Toggle the checkbox to finish a task. Expand Completed to reopen. Finishing early moves a task to today. Reopening an older completion creates a new plan for today while preserving the old completion.
4. Plan Tomorrow opens the next working day. Use the same action in task details to move one task. Use the date field for other days. Press / to search across dates, including description, notes and category. Use the priority dropdown to narrow results.
5. End of Day opens History at today. Pick any date in the calendar to review its plan, completed items, creations, incoming and outgoing tasks. Click a historical title to access the current task if it still exists. Historical event titles are snapshots. Deleting a task retains historical activity. No daily closing step is necessary.

The browser checks its local date on startup, focus, visibility changes and every 30 seconds. On a configured working day each unfinished overdue task advances in place once per missed working day, including today. Each move records outgoing and incoming events. Friday and Saturday are skipped by default. A task from Thursday therefore rolls once on Sunday and twice by Monday. No automatic changes occur on days off. Missed holidays follow the configured weekday rules. There is no holiday calendar. Current weekday settings apply to missed days.

Daily completion is completed tasks divided by the day's plan. Moving a task out of today's or a future plan removes it from that denominator. Later rollovers leave previous dates intact.

## Storage and recovery

SQLite stores one versioned workspace document with a revision check. The database lives at ~/.dayflow/dayflow.sqlite on Ubuntu or %USERPROFILE%\.dayflow\dayflow.sqlite on Windows. The backups folder is alongside it. Files are private to the local profile subject to OS permissions. They are **unencrypted**. Use disk encryption and a trusted computer. Other local processes may access the loopback service. Do not expose the port or use a reverse proxy.

- Settings → Create backup makes a timestamped SQLite copy. Copy backups to a safe private device periodically. To restore, return a trusted backup under its original filename to the backups folder, then choose its Restore button and confirm.
- Export JSON saves a portable file in your browser's download location. Import JSON validates the schema and replaces the workspace after confirmation. Import and restore both save a recovery copy first. Neither merges data. Keep exports out of the project.
- If the database cannot open, stop the server, preserve the entire .dayflow directory separately, then copy a known good SQLite backup as dayflow.sqlite into a new .dayflow directory and restart. Never delete the old directory during recovery.

Use one tab for editing. A stale revision is rejected until reload. Each save validates the whole workspace. Designed for small workspaces up to 16 MiB and about 120,000 events. Export before reaching these limits. Backups are retained until manually removed.

## Git and private GitLab

Existing clones already have Git history. For an extracted source archive only:

```sh
git init -b main
git add .gitignore README.md CHANGELOG.md app.py database.py static tests index.html start.sh start.bat
git diff --cached --stat
git commit -m "Initialize DAYFLOW"
```

Create an empty **private** GitLab project without a README. Replace YOUR_NAMESPACE below. Review tracked files before the first push. The separate remote keeps an existing GitHub origin intact.

```sh
git remote add gitlab https://gitlab.com/YOUR_NAMESPACE/dayflow.git
git ls-files
git push -u gitlab main
```

For updates, back up first, stop the server, run `git pull --ff-only gitlab main` (or `git pull --ff-only origin main` for GitHub), then restart. To publish your own updates review `git status`, stage specific source files, commit and run `git push gitlab main`. Git is optional for daily use.

## Verification

- `python3 -m unittest discover -s tests -v` tests storage and HTTP protections. Browser integration runs when Python Playwright and Chromium are installed. Otherwise it skips when Playwright is absent.
- `node tests/test_model.js` uses Node 22+ for deterministic calendar and task tests. Neither Node nor Playwright is needed to run DAYFLOW.

Potential improvements include holiday exceptions, encrypted exports, and incremental storage for larger archives.

## Earth background and appearance

Use Settings → Appearance to adjust the theme, background motion, glass opacity and layout. Static freezes the shader. Reduced also suppresses interface animations. The OS reduced-motion setting takes precedence. Appearance preferences persist in this browser separately from your workspace and JSON backups.

The fixed Earth canvas follows native document scroll. Short views stay at the opening horizon. Longer task lists move the globe left, right and back to centre. The canvas never handles clicks or wheel gestures. The renderer pauses when the tab is hidden. If WebGL, WebP or a required asset fails, the interface remains usable over a solid space colour.

Serve the application with the Python launcher or an HTTP(S) static server. The renderer uses ES modules and fetches the original GLB models, cloud texture and decoder from the same origin. Keep the entire `static/earth/` directory with the app. There is no runtime CDN or build step. `static/background.js` owns the lifecycle, `earth/scene.js` holds the scene and motion settings, and `earth/shaders.js` holds the GLSL. See `earth/NOTICE.txt` for third-party sources and licences.

Use the flag and calendar next to quick add to set priority and schedule. On larger screens the sidebar calendar opens a daily review. On narrow displays use History and its date picker.

## Unlocking DAYFLOW

Open or refresh the page and enter your case-sensitive password. Use Enter or Unlock. Settings → Log out locks the current tab. Each tab locks after 15 minutes without input, including time in the background. A refresh ends the tab session. The theme button is available before unlocking.

The Python app checks a salted PBKDF2-HMAC-SHA256 verifier (600,000 iterations) and delays repeated failures. Each login issues a random in-memory session token. The server enforces idle expiry and requires the token for every workspace operation, including backups. Restarting the server invalidates sessions. This protects the HTTP interface. It does not encrypt the SQLite database or protect files from someone who can access your OS account.

**GitHub Pages provides a visual privacy lock only.** Password verification runs in the browser with Web Crypto before loading IndexedDB. The static site cannot enforce server authentication. Anyone with developer tools, access to the browser profile, or scripts on the same origin can bypass the screen or read unencrypted tasks. Both builds contain salted verifiers that allow offline password guessing. A weak or reused password is risky. Use a private OS account and disk encryption for sensitive work. No plaintext password is bundled or saved by DAYFLOW.
