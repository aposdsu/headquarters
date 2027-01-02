#!/usr/bin/env bash
# Stop hook: if code changed, don't let the agent finish until lint and typecheck pass.
# Not the tests: with many sessions on one machine they overload it, and CI runs them.
# Commands come from agency.json. Empty commands are skipped.
# Lint and typecheck hold 2 to 3 GB each, so they run through the agency plugin's run_checks.py, in its
# line for them, one at a time on this computer. This hook doesn't wait in that line: when another check is
# running or waiting there, or the checks would run past the hook's time limit, the stop goes ahead with a note.
set -uo pipefail
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0

# Avoid loops: Claude Code sets stop_hook_active when a Stop hook already blocked once.
input="$(cat)"
if printf '%s' "$input" | grep -q '"stop_hook_active": *true'; then exit 0; fi

# Only check when there are uncommitted changes outside docs.
changed="$(git status --porcelain 2>/dev/null | awk '{print $2}' | grep -v -E '^(docs/|.*\.md$)' || true)"
[ -z "$changed" ] && exit 0

[ -f agency.json ] || exit 0
# On Windows, python3 can be a shortcut to the Store that only prints a message.
for python in python3 python py; do
  if "$python" -c 'import sys; sys.exit(sys.version_info < (3, 10))' >/dev/null 2>&1; then
    PYTHONUTF8=1 exec "$python" - <<'PY'
import contextlib
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

BUDGET_SECONDS = 560  # Claude Code stops the hook at 600


def go_ahead(why: str, checks: str = "Lint and typecheck") -> None:
    print(json.dumps({"systemMessage": f"{checks} didn't run before this stop: {why}. "
                      f"Run {'them' if ' and ' in checks else 'it'} through run_checks.py before pushing."}))
    sys.exit(0)


def scripts() -> Path:
    """The agency plugin's scripts folder. A project's own hook isn't told where its plugins are."""
    config = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
    try:
        installs = json.loads((config / "plugins" / "installed_plugins.json").read_text(encoding="utf-8"))
        installs = installs["plugins"]["agency@kingsley-plugins"]
    except (OSError, ValueError, KeyError, TypeError):
        installs = []
    # Old per-worktree installs stay listed, with versions that have no check line: take the newest.
    for install in sorted(installs, key=lambda install: install.get("lastUpdated") or "", reverse=True):
        folder = Path(install.get("installPath") or "") / "scripts"
        if install.get("installPath") and (folder / "run_checks.py").is_file():
            return folder
    go_ahead("the agency plugin's run_checks.py wasn't found")


def busy(key: str) -> str | None:
    """What's running or waiting in this check's line, or None when the line is free."""
    line = run_checks.MachineLock(name=run_checks.LINES[key])
    try:
        pid = run_checks.holder(line.path.read_text(encoding="utf-8"))
        if pid is not None and run_checks.running(pid) and time.time() - line.path.stat().st_mtime < 3 * 3600:
            return line.said_by(line.path)
    except FileNotFoundError:
        pass
    # "~" sorts after every ticket, so this is everyone waiting.
    if line.queue.is_dir() and (waiting := line.ahead_of(line.queue / "~")):
        return line.said_by(waiting[0])
    return None


def stop(process: subprocess.Popen, key: str) -> None:
    """Stop run_checks.py and the check it started, and give back its place in the line."""
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], capture_output=True)
    else:
        os.killpg(process.pid, signal.SIGTERM)
    process.wait()
    lock = run_checks.MachineLock(name=run_checks.LINES[key]).path
    with contextlib.suppress(OSError):
        if run_checks.holder(lock.read_text(encoding="utf-8")) == process.pid:
            run_checks.remove(lock)


started = time.monotonic()
folder = scripts()
sys.path.insert(0, str(folder))
import run_checks  # noqa: E402

commands = json.loads(Path("agency.json").read_text(encoding="utf-8")).get("commands", {})
keys = [key for key in ("lint", "typecheck") if commands.get(key)]
for done, key in enumerate(keys):
    left = " and ".join(keys[done:]).capitalize()
    try:
        other = busy(key)
    except Exception as error:
        go_ahead(f"the check line couldn't be read ({type(error).__name__}: {error})", left)
    if other:
        go_ahead(f"another check is in the line for {key} ({other}), and this hook doesn't wait for it", left)
    launched = time.time()
    process = subprocess.Popen([sys.executable, str(folder / "run_checks.py"), key], stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
                               start_new_session=os.name != "nt")
    try:
        output, _ = process.communicate(timeout=BUDGET_SECONDS - (time.monotonic() - started))
    except subprocess.TimeoutExpired:
        stop(process, key)
        go_ahead(f"{key} was still going after {BUDGET_SECONDS} seconds, waiting its turn included", left)
    if process.returncode:
        # run_checks.py prints only a failure's last lines, and keeps all of them in this log.
        log = Path(".agency/logs") / f"{key}.log"
        if log.is_file() and log.stat().st_mtime >= launched:
            output = log.read_text(encoding="utf-8", errors="replace") + f"\n(All of it is in {log.as_posix()})"
        tail = "\n".join(output.splitlines()[-40:])
        sys.stderr.write(f"{key} failed. Fix it before finishing.\n\n{tail}\n")
        sys.exit(2)
PY
  fi
done
echo '{"systemMessage": "Lint and typecheck did not run before this stop: they need Python 3.10 or later, and none was found."}'
exit 0
