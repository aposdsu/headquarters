// The text of the background work's entry files, for tests that check the
// real daily sweep is wired to a piece of work its own test can't observe.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Every entry file under server/jobs/work, joined: so moving work between files changes nothing. */
export function jobWorkSource(): string {
  const dir = join(root, "server/jobs/work");
  return readdirSync(dir)
    .filter((n) => n.endsWith(".ts") && !n.endsWith(".generated.ts"))
    .sort()
    .map((n) => readFileSync(join(dir, n), "utf8"))
    .join("\n");
}

/** One feature switch's own file. */
export function featureSource(name: string): string {
  return readFileSync(
    join(root, "server/features/entries", `${name}.ts`),
    "utf8",
  );
}
