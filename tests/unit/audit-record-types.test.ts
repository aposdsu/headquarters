import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { AUDIT_TYPES, typeOf } from "../../server/audit-kinds.ts";

const serverDir = path.join(import.meta.dirname, "../../server");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return full.endsWith(".ts") ? [full] : [];
  });
}

/** Every record type an action writes as a string, including either side of a ternary. */
function writtenRecordTypes(): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of sourceFiles(serverDir)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/\brecordType:\s*([^,;{}]*)/g)) {
      const value = match[1]!;
      // A parameter's type ("group" | "position") isn't written to the log.
      if (value.includes("|")) continue;
      // Either side of a ternary counts; what it tests doesn't.
      const written = value.includes("?")
        ? value.slice(value.indexOf("?"))
        : value;
      if (!value.includes("?") && !value.trim().startsWith('"')) continue;
      for (const literal of written.matchAll(/"([^"]+)"/g)) {
        found.set(literal[1]!, path.relative(serverDir, file));
      }
    }
  }
  return found;
}

it("every record type the server writes to the audit log has a Type in the log's filter", () => {
  const covered = new Set(AUDIT_TYPES.flatMap((t) => [...t.recordTypes]));
  const missing = [...writtenRecordTypes()]
    .filter(([type]) => !covered.has(type))
    .map(([type, file]) => `${type} (${file})`);
  expect(missing).toEqual([]);
});

it("an entry about a service account is filed under the Service account type", () => {
  expect(typeOf({ action: "x", recordType: "service-account" })?.label).toBe(
    "Service account",
  );
});
