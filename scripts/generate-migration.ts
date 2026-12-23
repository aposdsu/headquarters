// Writes a migration in drizzle/ for the changes to server/db/schema.ts.
// Usage: pnpm db:generate [--name <name>] [--custom]
//
// drizzle-kit diffs the schema against the newest snapshot by name, and refuses
// two snapshots made from the same one, which is what pull requests made side
// by side leave behind. So this builds the schema every migration adds up to
// (scripts/migrations.ts), gives drizzle-kit only that, in a scratch folder,
// and copies what it writes back: the migration, named after the UTC moment
// (YYYYMMDDHHMMSS_name.sql), and its snapshot, with `prevIds` naming the
// snapshots it was made from. drizzle/meta/_journal.json is never changed.

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import config from "../drizzle.config.ts";
import { schemaState, TIMESTAMPED } from "./migrations.ts";

const out = "drizzle";
const { state, leaves } = schemaState(out);

const scratch = mkdtempSync(join(tmpdir(), "drizzle-generate-"));
try {
  mkdirSync(join(scratch, "meta"));
  writeFileSync(
    join(scratch, "meta/_journal.json"),
    JSON.stringify({ version: "7", dialect: config.dialect, entries: [] }),
  );
  writeFileSync(
    join(scratch, "meta/0000_snapshot.json"),
    JSON.stringify({ ...state, id: leaves.at(-1) }),
  );

  // drizzle-kit doesn't export its command line, so find it next to its entry.
  const entry = createRequire(import.meta.url).resolve("drizzle-kit");
  const bin = join(dirname(entry), "bin.cjs");
  execFileSync(
    process.execPath,
    [
      bin,
      "generate",
      `--dialect=${config.dialect}`,
      `--schema=${config.schema}`,
      // drizzle-kit reads the folder as "./" + its path, so it must be relative.
      `--out=${relative(".", scratch)}`,
      "--prefix=timestamp",
      ...process.argv.slice(2),
    ],
    { stdio: "inherit" },
  );

  const written = readdirSync(scratch).find((f) => TIMESTAMPED.test(f));
  if (written) {
    const prefix = written.slice(0, 14);
    const snapshot = JSON.parse(
      readFileSync(join(scratch, `meta/${prefix}_snapshot.json`), "utf8"),
    );
    copyFileSync(join(scratch, written), join(out, written));
    writeFileSync(
      join(out, `meta/${prefix}_snapshot.json`),
      JSON.stringify({ ...snapshot, prevIds: leaves }, null, 2),
    );
    console.log(`Wrote ${out}/${written} and its snapshot.`);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
