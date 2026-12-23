// The nightly backup's database step, checked in the workflow file's text.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("the backup workflow gives psql its variables on standard input, since psql leaves them as typed in a -c command", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/backup.yml", import.meta.url),
    "utf8",
  );
  expect(workflow).toMatch(/insert into backups .*:'key'/);
  // Joins lines that continue with a backslash, so a command is one line.
  const commands = workflow.replace(/\\\r?\n\s*/g, " ").split("\n");
  const broken = commands.filter((c) => /psql .*\s-c\s.*:'\w+'/.test(c));
  expect(broken).toEqual([]);
});
