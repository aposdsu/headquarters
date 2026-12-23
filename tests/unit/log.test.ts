import { DrizzleQueryError } from "drizzle-orm/errors";
import { afterEach, expect, it, vi } from "vitest";
import { reportBlockError } from "@/server/home-block-errors.ts";
import { cleanConsole, describeError, logError } from "@/server/log.ts";

// What the server's log keeps of an error: what failed and where, never the
// values a database query was given.

const NAME = "Quillandra";
const EMAIL = "quillandra@example.org";

function failedQuery() {
  // As node-postgres gives it: the values are in the detail.
  const cause = Object.assign(
    new Error(
      'duplicate key value violates unique constraint "members_email_unique"',
    ),
    {
      code: "23505",
      constraint: "members_email_unique",
      detail: `Key (email)=(${EMAIL}) already exists.`,
    },
  );
  return new DrizzleQueryError(
    'insert into "members" ("first_name", "email") values ($1, $2)',
    // A value with a line of its own that looks like the stack's.
    [NAME, `${EMAIL}\n    at ${NAME}`],
    cause,
  );
}

afterEach(() => vi.restoreAllMocks());

const written = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.flat().join("\n");

function expectClean(text: string) {
  expect(text).toContain('insert into "members"');
  expect(text).toContain("members_email_unique");
  expect(text).toMatch(/\n\s+at .*log\.test\.ts/);
  expect(text).not.toContain(EMAIL);
  expect(text).not.toContain(NAME);
}

it("logs a failed query with where it happened and what caused it, without its values", () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  logError("A daily task failed", failedQuery());
  expect(written(spy)).toMatch(/^A daily task failed: /);
  expectClean(written(spy));
});

it("logs a home block's failure the same way", () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  reportBlockError(failedQuery());
  expectClean(written(spy));
});

it("leaves out a value Postgres quotes in its own message", () => {
  for (const message of [
    `invalid input syntax for type uuid: "${EMAIL}"`,
    `value "${EMAIL}" is out of range for type integer`,
  ]) {
    const text = describeError(new Error(message));
    expect(text).not.toContain(EMAIL);
    expect(text).toContain("type");
  }
});

it("stops when two errors each name the other as their cause", () => {
  const first = new Error("first");
  const second = new Error("second", { cause: first });
  first.cause = second;
  const text = describeError(first);
  expect(text).toContain("Caused by Error: second");
  expect(text.match(/Caused by/g)).toHaveLength(5);
});

it("writes errors that Next.js and packages log the same way, and leaves the rest alone", () => {
  const lines: unknown[][] = [];
  const add = (...args: unknown[]) => void lines.push(args);
  const target = { error: add, warn: add, log: add };
  cleanConsole(target);
  target.error("⨯", failedQuery());
  target.log("Ready", 3000);
  expect(lines[0]![0]).toBe("⨯");
  expectClean(String(lines[0]![1]));
  expect(lines[1]).toEqual(["Ready", 3000]);
});
