"""Report which variables from .env.example are missing. Never prints values.

Usage: python3 scripts/agency/check_env.py [VAR ...]
With names, checks only those (for example the ones the feature you are working on needs).
A variable counts as set if it's in the environment or has a non-empty value in .env
or .env.local, where the app reads .env.local first.
Exit code 1 if any required variable is missing.
"""
import os
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
example = root / ".env.example"
if not example.exists():
    print("No .env.example yet. Nothing to check.")
    sys.exit(0)

# utf-8-sig, because Notepad can start a file with a byte order mark.
required, optional = [], []
comment = ""
for line in example.read_text(encoding="utf-8-sig").splitlines():
    if line.startswith("#"):
        comment = line
    elif not line.strip():
        # A comment covers every variable below it, up to a blank line.
        comment = ""
    elif m := re.match(r"^([A-Z][A-Z0-9_]*)=", line):
        # A variable can be listed under more than one feature. It counts once.
        if m.group(1) not in required + optional:
            (optional if "optional" in comment.lower() else required).append(m.group(1))

local = {}
# In this order, so .env.local's value wins, as it does for the app.
for name in (".env", ".env.local"):
    env_file = root / name
    if not env_file.exists():
        continue
    for line in env_file.read_text(encoding="utf-8-sig").splitlines():
        m = re.match(r"^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$", line)
        if m:
            value = m.group(2).strip()
            if value[:1] not in ("'", '"'):
                # Outside quotes, a # starts a comment.
                value = re.sub(r"(^|\s)#.*$", "", value).strip()
            local[m.group(1)] = value.strip('"').strip("'")

wanted = set(sys.argv[1:]) or set(required + optional)
def is_set(name):
    return bool(os.environ.get(name) or local.get(name))

missing_req = [n for n in required if n in wanted and not is_set(n)]
missing_opt = [n for n in optional if n in wanted and not is_set(n)]

for n in sorted(wanted & set(required + optional)):
    print(f"{'ok     ' if is_set(n) else 'MISSING'} {n}{'' if n in required else ' (optional)'}")
if missing_req:
    print(f"\n{len(missing_req)} required variable(s) missing. Add each one to .env.local (development values only), or in Vercel under Settings > Environment Variables.")
    sys.exit(1)
print("\nAll required variables are set.")
