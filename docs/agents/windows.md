# Working on Windows

- **Python:** if `python3` isn't found or opens the Microsoft Store, use `py -3` (or `python`) for the agency's Python scripts.
- **Python output encoding:** set `PYTHONUTF8=1` when running the agency's Python scripts, `run_checks.py` included, in Git Bash `PYTHONUTF8=1 py -3 <script>`, in PowerShell `$env:PYTHONUTF8=1; py -3 <script>`. Without it, Python reads command output in the Windows code page, and characters that tests print, such as "✓", crash the script.
- **Git Bash rewrites paths:** set `MSYS_NO_PATHCONV=1` for any git command that takes a `ref:path` argument, for example `MSYS_NO_PATHCONV=1 git show origin/main:src/app/page.tsx`. Without it, Git Bash turns the path into a Windows path and the command fails or reads the wrong file.
- **Stopping a local server:** stop only the process listening on its port, never a broad kill (the permission check refuses those):
  - PowerShell: `Stop-Process -Id (Get-NetTCPConnection -LocalPort 3000 -State Listen).OwningProcess`
  - Git Bash or CMD: `netstat -ano | findstr :3000`, then `taskkill /PID <pid> /F`
- **Memory:** on machines under 12 GB, run heavy checks only through the agency plugin's `run_checks.py` (`agency:build-ticket` has the command), which runs them one at a time.
