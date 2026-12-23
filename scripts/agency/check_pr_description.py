"""Fail the PR if its description doesn't follow agency:write-pr.

Required: Summary (1-3 sentences), Changes (each file marked added/modified/deleted/renamed),
Test plan (manual cases start with "Confirm" and have "Expected:").
Optional, only when they apply: Screenshots, Rollout and rollback, Notes.
No section may be filler ("None", "N/A").
"""
import os
import re
import sys

REQUIRED = ["Summary", "Changes", "Test plan"]
OPTIONAL = ["Screenshots", "Rollout and rollback", "Notes"]

body = os.environ.get("PR_BODY", "") or ""
body = re.sub(r"<!--.*?-->", "", body, flags=re.S)  # drop template hints

sections, current = {}, None
for line in body.splitlines():
    m = re.match(r"^##\s+(.+?)\s*$", line)
    if m:
        current = m.group(1)
        sections[current] = []
    elif current:
        sections[current].append(line)
text = {k: "\n".join(v).strip() for k, v in sections.items()}

errors = []
for name in REQUIRED:
    if name not in text:
        errors.append(f"Missing section: ## {name}")
    elif not text[name] or re.fullmatch(r"[\s\-|]*", text[name]):
        errors.append(f"Section is empty: ## {name}")

for name, content in text.items():
    if name not in REQUIRED + OPTIONAL:
        errors.append(f"Unexpected section: ## {name} (allowed extras: {', '.join(OPTIONAL)})")
    if re.fullmatch(r"(none|n/?a|nothing|-)\.?", content.strip(), flags=re.I):
        errors.append(f"## {name} only says '{content.strip()}'. Delete the section instead")

# Every PR closes a ticket, so the tracker keeps the history of the work.
if not re.search(r"\b(close[sd]?|fix(e[sd])?|resolve[sd]?|part of)\s+#\d+", body, flags=re.I):
    errors.append("No ticket named: add a line 'Closes #<ticket>' (or 'Part of #<ticket>' for one of several PRs)")

# The line naming the ticket ("Part of #12, #34.") isn't one of the three sentences.
TICKET_LINE = re.compile(
    r"(?:^|(?<=[.!?]\s))(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|part of):?[ \t]+#\d+"
    r"(?:[ \t]*(?:,|&|\band\b)[ \t]*#\d+)*\.?(?=\s|$)", re.I | re.M)
summary = TICKET_LINE.sub("", text.get("Summary", "")).strip()
if summary and len(re.findall(r"[.!?](\s|$)", summary)) > 3:
    errors.append("Summary is longer than 3 sentences")

changes = text.get("Changes", "")
if changes and not re.search(r"\((added|modified|deleted|renamed)", changes, flags=re.I):
    errors.append("Changes doesn't mark files as (added), (modified), (deleted) or (renamed)")

plan = text.get("Test plan", "")
if plan:
    cases = re.split(r"^###\s+", plan, flags=re.M)[1:]
    if not cases and "Automated" not in plan:
        errors.append("Test plan has no automated results and no manual cases (### Confirm ...)")
    for case in cases:
        title = case.splitlines()[0].strip()
        if not title.startswith("Confirm "):
            errors.append(f"Manual case heading doesn't start with 'Confirm': '{title[:60]}'")
        if not re.search(r"^\s*1\.\s+\S", case, flags=re.M):
            errors.append(f"Case '{title[:50]}' has no numbered steps")
        if "Expected:" not in case:
            errors.append(f"Case '{title[:50]}' has no 'Expected:'")
    if re.search(r"\b(as above|same as (before|above)|repeat (the )?steps)\b", plan, flags=re.I):
        errors.append("A test case refers to another case; repeat the steps instead")

if errors:
    print("PR description needs work:\n- " + "\n- ".join(errors))
    sys.exit(1)
print("PR description looks complete.")
