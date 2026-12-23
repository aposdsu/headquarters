import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { runSteps } from "../../src/steps.ts";

const inObject = <T>(name: string, run: (state: DurableObjectState) => T) =>
  runInDurableObject(env.CHAPTER.getByName(name), (_, state) => run(state));

const ran = (state: DurableObjectState) =>
  state.storage.sql
    .exec<{ name: string }>("SELECT name FROM steps ORDER BY name")
    .toArray()
    .map((row) => row.name)
    .filter((name) => name.startsWith("made-up/"));

it("runs each step once", () =>
  inObject("once", (state) => {
    const part = { name: "made-up", steps: { table: "CREATE TABLE t (a)" } };
    runSteps(state.storage, [part]);
    runSteps(state.storage, [part]);
    expect(ran(state)).toEqual(["made-up/table"]);
  }));

it("keeps nothing of a step that fails partway, so it runs whole the next time", () =>
  inObject("partway", (state) => {
    const steps = (second: string) => [
      { name: "made-up", steps: { table: `CREATE TABLE t (a); ${second}` } },
    ];
    expect(() => runSteps(state.storage, steps("CREATE nonsense"))).toThrow();
    expect(ran(state)).toEqual([]);
    runSteps(state.storage, steps("CREATE INDEX by_a ON t (a)"));
    expect(ran(state)).toEqual(["made-up/table"]);
  }));
