import { afterEach, beforeEach, expect, it } from "vitest";
import { allIn, mapIn } from "@/server/in-turn.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(async () => {
  await t.close();
});

/** Two steps that each wait a tick, noting when they start and finish. */
function noted() {
  const log: string[] = [];
  const step = (name: string) => async () => {
    log.push(`start ${name}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    log.push(`end ${name}`);
    return name;
  };
  return { log, step };
}

it("starts every step at once when given the pool, and keeps their order", async () => {
  const { log, step } = noted();
  const results = await allIn(t.db, [step("a"), step("b")]);
  expect(results).toEqual(["a", "b"]);
  expect(log.slice(0, 2)).toEqual(["start a", "start b"]);
});

it("runs one step after another when given a transaction", async () => {
  const { log, step } = noted();
  const results = await t.db.transaction((tx) =>
    allIn(tx, [step("a"), step("b")]),
  );
  expect(results).toEqual(["a", "b"]);
  expect(log).toEqual(["start a", "end a", "start b", "end b"]);
});

it("maps every item at once when given the pool, and keeps their order", async () => {
  const { log, step } = noted();
  const results = await mapIn(t.db, ["a", "b"], (name) => step(name)());
  expect(results).toEqual(["a", "b"]);
  expect(log.slice(0, 2)).toEqual(["start a", "start b"]);
});

it("maps one item after another when given a transaction", async () => {
  const { log, step } = noted();
  const results = await t.db.transaction((tx) =>
    mapIn(tx, ["a", "b"], (name) => step(name)()),
  );
  expect(results).toEqual(["a", "b"]);
  expect(log).toEqual(["start a", "end a", "start b", "end b"]);
});

it("runs the real queries of a transaction without two at once", async () => {
  await t.db.transaction((tx) =>
    allIn(tx, [
      async () => tx.execute("select 1"),
      async () => tx.execute("select 2"),
    ]),
  );
});
