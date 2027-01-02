// Acceptance tests for the backup workflow (static checks on the workflow
// file; no YAML parser is installed as a direct dependency, so these read the
// text). R2's 30-day lifecycle rule can't be checked in code: it is set in
// Cloudflare and checked by hand.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../", import.meta.url);
const file = new URL(".github/workflows/backup.yml", root);
const text = () => {
  expect(existsSync(file), ".github/workflows/backup.yml exists").toBe(true);
  return readFileSync(file, "utf8");
};

const SECRETS = [
  "BACKUP_DATABASE_URL",
  "BACKUP_PASSPHRASE",
  "R2_ACCOUNT_ID",
  "BACKUP_R2_BUCKET",
  "BACKUP_R2_ACCESS_KEY_ID",
  "BACKUP_R2_SECRET_ACCESS_KEY",
];

describe("Backup workflow", () => {
  it("Confirm the workflow runs nightly on a schedule and can be started by hand", () => {
    const t = text();
    expect(t).toMatch(/^\s*schedule:/m);
    expect(t).toMatch(/^\s*-\s*cron:\s*\S+/m);
    expect(t).toMatch(/^\s*workflow_dispatch:/m);
  });

  it("Confirm the workflow makes the dump, uploads it to R2 and records it in the backups table", () => {
    const t = text();
    expect(t).toContain("scripts/backup/make.sh");
    expect(t).toMatch(/aws s3 cp/);
    expect(t).toMatch(/--endpoint-url/);
    expect(t).toMatch(/psql/);
    expect(t).toMatch(/\bbackups\b/);
  });

  it("Confirm the workflow downloads the object back and restores it into a Postgres service as the nightly restore check", () => {
    const t = text();
    expect(t).toContain("scripts/backup/restore.sh");
    expect(t).toMatch(/^\s*services:/m);
    expect(t).toMatch(/image:\s*(\S+\/)?postgres(:|\s|$)/m);
  });

  it("Confirm nothing is uploaded as an Actions artifact", () => {
    expect(text()).not.toMatch(/upload-artifact|actions\/upload-/);
  });

  it("Confirm the workflow reads the six backup secrets by name", () => {
    const t = text();
    for (const name of SECRETS) {
      expect(t, name).toMatch(new RegExp(`secrets\\.${name}\\b`));
    }
  });

  it("Confirm secrets reach steps only through env, never inside a run script", () => {
    const lines = text().split("\n");
    for (const line of lines) {
      if (!/secrets\./.test(line)) continue;
      expect(line).toMatch(
        /^\s+[A-Z][A-Z0-9_]*:\s*\$\{\{\s*secrets\.[A-Z0-9_]+\s*\}\}\s*$/,
      );
    }
    // No expression of any kind inside a run script block.
    let indent = -1;
    for (const line of lines) {
      const m = line.match(/^(\s*)(?:-\s*)?run:\s*[|>]/);
      if (m) {
        indent = m[1].length;
        continue;
      }
      if (indent >= 0) {
        if (line.trim() === "" || line.search(/\S/) > indent) {
          expect(line).not.toMatch(/\$\{\{/);
        } else indent = -1;
      }
    }
  });

  it("Confirm the workflow never turns on command tracing", () => {
    expect(text()).not.toMatch(/set\s+-\w*x|xtrace|ACTIONS_STEP_DEBUG/);
  });

  it("Confirm the nightly run uses production's own scripts, and a run by hand the branch chosen", () => {
    // The scripts read and write production's database, and the default branch
    // can be ahead of what production runs.
    const t = text().replaceAll("\r\n", "\n");
    const checkout = t
      .split(/^(?= {6}- )/m)
      .find((step) => step.includes("actions/checkout@"));
    const ref = checkout?.match(/^ +ref:\s*(.+)$/m)?.[1].trim() ?? "";
    const checkedOut = (event_name: string) => {
      const github = {
        event_name,
        ref: "refs/heads/chosen",
        ref_name: "chosen",
        sha: "chosen-commit",
      };
      return ref.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expr: string) =>
        String(new Function("github", `return (${expr});`)(github) ?? ""),
      );
    };
    expect(["main", "refs/heads/main"]).toContain(checkedOut("schedule"));
    expect(["", "chosen", "refs/heads/chosen", "chosen-commit"]).toContain(
      checkedOut("workflow_dispatch"),
    );
  });

  it("Confirm the README documents the restore steps", () => {
    const readme = readFileSync(new URL("README.md", root), "utf8");
    expect(readme).toContain("scripts/backup/restore.sh");
  });
});
