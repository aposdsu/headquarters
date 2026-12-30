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
          !/^\s*(\/\/|\*|\/\*)/.test(line) &&
          new RegExp(DESKTOP_ONLY).test(line) &&
          /@both(?![\w-])/.test(line),
      ),
  );
  expect(twice).toEqual([]);
});

// A skip for a size that covers a whole test is a mark now: a spec off the
// unsorted list that still skips itself on one size would run at no size.
const SIZE_SKIP =
  /test\.(?:skip|fixme)\(\s*[^,)\n]*(?:isPhone|onPhone|isWide|isDesktop|isMobile|viewport|project\.name)/;

it("has no sorted spec that skips itself for a size", () => {
  const skipping = specs.filter(
    (file) =>
      !UNSORTED_SPECS.includes(file) &&
      SIZE_SKIP.test(readFileSync(`${SPECS}/${file}`, "utf8")),
  );
  expect(
    skipping,
    `These specs skip themselves for a size: ${skipping.join(", ")}. Use { tag: "@desktop" } (desktop only) or { tag: "@both" } on the test or describe instead of test.skip, or put a spec you haven't sorted yet on the list in tests/support/unsorted-specs.ts.`,
  ).toEqual([]);
});
