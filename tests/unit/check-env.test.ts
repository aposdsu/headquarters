import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";

// The command that says which variables a developer still has to set, run in a
// made-up project. It must never print a value.

const VALUE = "made-up-secret-value";
const EXAMPLE = `# Where the made-up service is
FIRST=
SECOND=

# Optional: a made-up extra
THIRD=
FOURTH=

# Another feature uses the same one
FIRST=
`;

// Windows has "python", and a "python3" that only opens its store.
const python = ["python3", "python"].find((command) =>
  /^Python 3/.test(
    spawnSync(command, ["--version"], { encoding: "utf8" }).stdout ?? "",
  ),
);

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true });
});

function check(files: Record<string, string | Buffer>) {
  const project = mkdtempSync(join(tmpdir(), "check-env-"));
  folders.push(project);
  mkdirSync(join(project, "scripts/agency"), { recursive: true });
  const script = join(project, "scripts/agency/check_env.py");
  cpSync("scripts/agency/check_env.py", script);
  for (const [name, text] of Object.entries({
    ".env.example": EXAMPLE,
    ...files,
  }))
    writeFileSync(join(project, name), text);

  if (!python) throw new Error("Install Python 3 to run this test.");
  const { status, stdout, stderr } = spawnSync(python, [script], {
    encoding: "utf8",
  });
  expect(stdout + stderr).not.toContain(VALUE);
  return {
    passes: status === 0,
    missing: [...stdout.matchAll(/^MISSING (\w+)\s*$/gm)].map(([, n]) => n),
    says: stdout,
  };
}

test("variables set in .env.local count as set", () => {
  const result = check({ ".env.local": `FIRST=${VALUE}\nSECOND="${VALUE}"\n` });
  expect(result).toMatchObject({ passes: true, missing: [] });
});

test("variables can be split between .env and .env.local", () => {
  const result = check({
    ".env": `FIRST=${VALUE}\n`,
    ".env.local": `SECOND=${VALUE}\n`,
  });
  expect(result).toMatchObject({ passes: true, missing: [] });
});

test(".env.local wins over .env, even when it's empty there", () => {
  const both = `FIRST=${VALUE}\nSECOND=${VALUE}\n`;
  expect(check({ ".env": both, ".env.local": "SECOND=\n" })).toMatchObject({
    passes: false,
    missing: ["SECOND"],
  });
  expect(
    check({ ".env": "FIRST=\nSECOND=\n", ".env.local": both }),
  ).toMatchObject({ passes: true, missing: [] });
});

test("every variable under an Optional comment is optional, and one listed twice counts once", () => {
  const result = check({});
  expect(result).toMatchObject({ passes: false, missing: ["FIRST", "SECOND"] });
  expect(result.says).toContain("FOURTH (optional)");
  expect(result.says).toContain("2 required variable(s) missing");
});

test("a variable optional for one feature and required by another is required", () => {
  const optionalFirst = "# Optional\nFIRST=\n\n# Needed\nFIRST=\n";
  const requiredFirst = "# Needed\nFIRST=\n\n# Optional\nFIRST=\n";
  for (const example of [optionalFirst, requiredFirst]) {
    const result = check({ ".env.example": example });
    expect(result).toMatchObject({ passes: false, missing: ["FIRST"] });
    expect(result.says).toContain("1 required variable(s) missing");
  }
});

test("a file that isn't UTF-8 is still read", () => {
  const result = check({
    ".env.local": Buffer.from(
      `# caf\u00e9\nFIRST=${VALUE}\nSECOND=${VALUE}\n`,
      "latin1",
    ),
  });
  expect(result).toMatchObject({ passes: true, missing: [] });
});

test.each([
  ["a byte order mark at the start", `\uFEFFFIRST=${VALUE}`, true],
  ["export in front", `export FIRST=${VALUE}`, true],
  ["a # inside the value", `FIRST=${VALUE}#1`, true],
  ["only a comment after the equals sign", "FIRST= # ask for it", false],
  ["empty quotes and a comment", 'FIRST="" # ask for it', false],
  ["a quoted value and a comment", `FIRST="${VALUE}" # note`, true],
])("reads %s as the app does", (_, line, isSet) => {
  const result = check({ ".env.local": `${line}\nSECOND=${VALUE}\n` });
  expect(result.missing).toEqual(isSet ? [] : ["FIRST"]);
});
