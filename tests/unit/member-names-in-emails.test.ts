import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// A name on a screen or in an email comes from server/members/name.ts, which
// shows the preferred first name. Joining the columns by hand shows the full
// first name, which is private.
const JOINED = /\.firstName\}\s+\$\{[\w.]+\.lastName\}/;
// The joiners left: the private full name for forgetting a member, seed data, and a name read from an import file before the member exists.
const ALLOWED = [
  "server/members/name.ts",
  "server/members/forget.ts",
  "server/db/seed.ts",
  "app/(app)/(shell)/members/import/read-csv.ts",
];

it("no file builds a member's name from the name columns", () => {
  const files = globSync("{server,lib,app}/**/*.{ts,tsx}")
    .map((p) => p.replaceAll("\\", "/"))
    .filter((p) => !ALLOWED.includes(p));
  const found = files.filter((file) => JOINED.test(readFileSync(file, "utf8")));
  expect(found, "use memberName from server/members/name.ts").toEqual([]);
});
