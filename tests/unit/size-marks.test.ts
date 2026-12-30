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
