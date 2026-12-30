import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { DESKTOP_ONLY } from "../../scripts/live-on-changed.ts";
import { UNSORTED_SPECS } from "../support/unsorted-specs.ts";

const SPECS = "tests/acceptance";
const specs = readdirSync(SPECS).filter((file) => file.endsWith(".spec.ts"));

it("lists only specs that exist, once each", () => {
  expect(
    UNSORTED_SPECS.filter((file) => !existsSync(`${SPECS}/${file}`)),
  ).toEqual([]);
  expect(new Set(UNSORTED_SPECS).size).toBe(UNSORTED_SPECS.length);
});

it("has no test marked for desktop alone and for both", () => {
  const twice = specs.filter((file) =>
    readFileSync(`${SPECS}/${file}`, "utf8")
      .split("\n")
      .some(
        (line) =>
          new RegExp(DESKTOP_ONLY).test(line) && /@both(?![\w-])/.test(line),
      ),
  );
  expect(twice).toEqual([]);
});

it("has a size mark on every spec that isn't on the unsorted list", () => {
  const unmarked = specs.filter(
    (file) =>
      !UNSORTED_SPECS.includes(file) &&
      !/@(desktop|both|phone)(?![\w-])/.test(
        readFileSync(`${SPECS}/${file}`, "utf8"),
      ),
  );
  expect(
    unmarked,
    `These specs have no size mark: ${unmarked.join(", ")}. Put { tag: "@phone" }, { tag: "@desktop" } or { tag: "@both" } on their tests or describes, or a spec you haven't sorted yet on the list in tests/support/unsorted-specs.ts.`,
  ).toEqual([]);
});
