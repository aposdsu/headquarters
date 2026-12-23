import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  classProblems,
  CONFIG,
  parseConfig,
  type ChangedFile,
  type Config,
} from "../../scripts/check-messages-classes.ts";

const live = { type: "durable-object", storage: "sqlite" };
const base: Config = {
  name: "made-up",
  exports: { Chapter: live, Reader: live },
  env: { dev: {} },
};
const withClasses = (exports: Config["exports"], more = {}): Config => ({
  ...base,
  ...more,
  exports,
});
const changed = (path: string, status = "M"): ChangedFile => ({ status, path });
const config = changed(CONFIG);
const added = withClasses({ ...base.exports, Extra: live });
const INDEX = "workers/messages/src/index.ts";

describe("a change to the messages service's object classes", () => {
  it("passes other changes when no class changes", () => {
    const after = { ...base, compatibility_date: "2027-01-01" };
    expect(
      classProblems(base, after, [config, changed(INDEX)], ["+code();"]),
    ).toEqual([]);
  });

  it.each([
    ["added", added],
    [
      "deleted",
      withClasses({
        Chapter: live,
        Reader: { type: "durable-object", state: "deleted" },
      }),
    ],
    [
      "renamed",
      withClasses({
        Chapter: live,
        Reader: { type: "durable-object", state: "renamed" },
        LinkReader: live,
      }),
    ],
    [
      "added to one copy only",
      { ...base, env: { dev: { exports: added.exports } } },
    ],
  ])("passes a class %s on its own", (_what, after) => {
    const files = [
      config,
      changed(INDEX),
      changed("workers/messages/src/extra.ts", "A"),
      changed("workers/messages/src/reader.ts", "D"),
      changed("workers/messages/tests/unit/extra.test.ts", "A"),
      changed("workers/messages/load/wrangler.jsonc"),
      changed("app/page.tsx"),
      changed("docs/services.md"),
    ];
    const lines = [
      '-export { Reader } from "./reader.ts";',
      '+export { Extra } from "./extra.ts";',
    ];
    expect(classProblems(base, after, files, lines)).toEqual([]);
  });

  it.each([
    ["workers/messages/src/object.ts", "M"],
    ["workers/messages/src/parts/polls.ts", "A"],
    ["workers/messages/pnpm-lock.yaml", "M"],
    ["lib/messages/contract.ts", "M"],
    ["lib/links/address.ts", "A"],
  ])(
    "fails a class that comes with %s, and says to split it",
    (path, status) => {
      const problems = classProblems(
        base,
        added,
        [config, changed(path, status)],
        [],
      );
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("Split it");
      expect(problems[0]).toContain("Extra");
      expect(problems[0]).toContain(path);
    },
  );

  it("fails a class that comes with other code in index.ts", () => {
    const lines = ['+export { Extra } from "./extra.ts";', "+  refuse(404);"];
    expect(
      classProblems(base, added, [config, changed(INDEX)], lines).join(),
    ).toContain(INDEX);
  });

  it("fails a class that comes with another setting, in either copy", () => {
    for (const after of [
      { ...added, compatibility_date: "2027-01-01" },
      { ...added, env: { dev: { r2_buckets: [] } } },
    ]) {
      expect(classProblems(base, after, [config], []).join()).toContain(
        "settings that aren't about classes",
      );
    }
  });

  it("fails a class taken out with nothing to say it's gone", () => {
    const after = withClasses({ Chapter: live });
    expect(classProblems(base, after, [config], []).join()).toContain(
      '"state": "deleted"',
    );
  });

  it("lets the line that says a class is gone come out with anything", () => {
    const before = withClasses({
      Chapter: live,
      Reader: { type: "durable-object", state: "deleted" },
    });
    const after = withClasses({ Chapter: live });
    expect(
      classProblems(
        before,
        after,
        [config, changed("lib/messages/may.ts")],
        [],
      ),
    ).toEqual([]);
  });
});

it("gives the previews' copy everything the live copy has", () => {
  const settings = parseConfig(readFileSync(CONFIG, "utf8")) as Config & {
    secrets: unknown;
  };
  expect(settings.env?.dev).toEqual({
    durable_objects: settings.durable_objects,
    r2_buckets: settings.r2_buckets?.map((bucket) => ({
      ...bucket,
      bucket_name: `${bucket.bucket_name}-dev`,
    })),
    secrets: settings.secrets,
  });
});
