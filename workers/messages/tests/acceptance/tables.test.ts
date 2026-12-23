// The object's tables, and what it keeps of HQ's settings.
import { evictDurableObject, reset, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callPath } from "../../../../lib/messages/contract.ts";
import { runSteps, type StepsOf } from "../../src/steps.ts";
import {
  chapter,
  closeTabs,
  connect,
  everything,
  groupState,
  inObject,
  makeChat,
  putMember,
  person,
  putSettings,
  sendCommand,
  signed,
} from "./service.ts";

declare global {
  interface ImportMeta {
    glob<T>(pattern: string, options: { eager: true }): Record<string, T>;
  }
}

beforeEach(reset);
afterEach(closeTabs);

/** Every table step the service's own files declare. */
function declaredSteps(): { name: string; sql: string }[] {
  const modules = import.meta.glob<Record<string, unknown>>(
    "../../src/**/*.ts",
    { eager: true },
  );
  const owners = new Set<StepsOf>();
  for (const module of Object.values(modules)) {
    for (const value of Object.values(module)) {
      const owner = value as Partial<StepsOf> | null;
      if (typeof owner?.name === "string" && owner.steps) {
        owners.add(owner as StepsOf);
      }
    }
  }
  return [...owners].flatMap((owner) =>
    Object.entries(owner.steps ?? {}).map(([step, sql]) => ({
      name: `${owner.name}/${step}`,
      sql,
    })),
  );
}

/** A step's statements. A trigger's body holds semicolons of its own. */
const statements = (sql: string) =>
  (
    sql
      .replace(/--[^\n]*/g, "")
      .match(/\s*CREATE\s+TRIGGER\b[\s\S]*?;\s*END\b|[^;]+/gi) ?? []
  )
    .map((one) => one.trim())
    .filter(Boolean);

const stepRows = () =>
  inObject((state) =>
    state.storage.sql
      .exec<{ name: string; ran_at: number }>(
        "SELECT name, ran_at FROM steps ORDER BY name",
      )
      .toArray(),
  );

const schema = () =>
  inObject((state) =>
    state.storage.sql
      .exec<{ type: string; name: string; sql: string | null }>(
        "SELECT type, name, sql FROM sqlite_master ORDER BY name",
      )
      .toArray(),
  );

describe("The object's tables", () => {
  it("Confirm the first request makes every table, each named step run once, by changes that only add", async () => {
    await putMember(person());

    const tables = (await schema())
      .filter((one) => one.type === "table")
      .map((one) => one.name);
    for (const table of [
      "members",
      "chats",
      "seats",
      "messages",
      "due",
      "settings",
      "steps",
    ]) {
      expect(tables).toContain(table);
    }

    const declared = declaredSteps();
    expect(declared.length).toBeGreaterThan(0);
    const ran = await stepRows();
    const names = ran.map((row) => row.name);
    for (const { name, sql } of declared) {
      expect(names.filter((one) => one === name)).toEqual([name]);
      for (const statement of statements(sql)) {
        expect(statement, name).toMatch(
          /^(CREATE\s+(UNIQUE\s+)?(TABLE|INDEX|TRIGGER)|ALTER\s+TABLE\s+\S+\s+ADD|INSERT)\b/i,
        );
      }
    }

    await evictDurableObject(chapter());
    await putMember(person());
    expect(await stepRows(), "nothing runs twice").toEqual(ran);
  });

  it("Confirm an object that wakes with older tables runs the step it hadn't, once, before its first request", async () => {
    await putMember(person());
    const made = (sql: string) =>
      statements(sql).map((one) =>
        one.match(
          /^CREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX)\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)/i,
        ),
      );
    // A step that only makes tables or indexes can be taken back out whole, when
    // no other step adds a column, an index or a trigger to what it makes.
    const declared = declaredSteps();
    const step = [...declared].reverse().find((one) => {
      const names = made(one.sql);
      return (
        names.every(Boolean) &&
        !declared.some(
          (other) =>
            other.name !== one.name &&
            names.some((found) =>
              new RegExp(`\\b${found![2]}\\b`, "i").test(other.sql),
            ),
        )
      );
    });
    expect(step, "a step that makes a table or an index").toBeDefined();
    const before = await schema();
    const ran = await stepRows();

    await inObject((state) => {
      for (const found of made(step!.sql).reverse()) {
        state.storage.sql.exec(`DROP ${found![1]} IF EXISTS "${found![2]}"`);
      }
      state.storage.sql.exec("DELETE FROM steps WHERE name = ?", step!.name);
    });
    expect(await schema()).not.toEqual(before);
    await evictDurableObject(chapter());
    await putMember(person());

    expect(await schema()).toEqual(before);
    const after = await stepRows();
    expect(after.map((row) => row.name)).toEqual(ran.map((row) => row.name));
    expect(after.filter((row) => row.name !== step!.name)).toEqual(
      ran.filter((row) => row.name !== step!.name),
    );
  });

  it("Confirm two parts that each add a step both get theirs, whichever lands first", async () => {
    const core: StepsOf = {
      name: "made-up-core",
      steps: { table: "CREATE TABLE made_up (id TEXT PRIMARY KEY)" },
    };
    const first: StepsOf = {
      name: "made-up-first",
      steps: {
        column: "ALTER TABLE made_up ADD COLUMN first INTEGER DEFAULT 1",
      },
    };
    const second: StepsOf = {
      name: "made-up-second",
      steps: {
        column: "ALTER TABLE made_up ADD COLUMN second INTEGER DEFAULT 2",
      },
    };

    for (const [order, owners] of [
      ["first-lands-first", [first]],
      ["second-lands-first", [second]],
    ] as const) {
      const object = env.CHAPTER.getByName(order);
      await runInDurableObject(object, (_, state) => {
        const { storage } = state;
        runSteps(storage, [core]);
        storage.sql.exec("INSERT INTO made_up (id) VALUES ('kept')");
        runSteps(storage, [core, ...owners]);
        // The other lands, ahead of it in the list, as a sorted list can put it.
        runSteps(storage, [core, first, second]);
        runSteps(storage, [core, first, second]);

        expect(
          storage.sql.exec("SELECT * FROM made_up").toArray(),
          order,
        ).toEqual([{ id: "kept", first: 1, second: 2 }]);
        expect(
          storage.sql
            .exec<{ name: string }>(
              "SELECT name FROM steps WHERE name LIKE 'made-up-%' ORDER BY name",
            )
            .toArray()
            .map((row) => row.name),
          order,
        ).toEqual([
          "made-up-core/table",
          "made-up-first/column",
          "made-up-second/column",
        ]);
      });
    }
  });
});

describe("Settings from HQ", () => {
  it("Confirm the newest settings are kept and older ones change nothing", async () => {
    const kept = async () => JSON.stringify((await everything()).settings);
    const newer = {
      version: 7,
      appUrl: "http://newer.made-up.test",
      appName: "Newer Made Up Name",
    };
    expect(await putSettings(newer)).toEqual({ version: 7 });
    const before = (await everything()).settings;

    const older = {
      version: 3,
      appUrl: "http://older.made-up.test",
      appName: "Older Made Up Name",
    };
    expect(await putSettings(older), "told which it holds").toEqual({
      version: 7,
    });
    expect((await everything()).settings).toEqual(before);
    expect(await kept()).toContain(newer.appName);
    expect(await kept()).not.toContain(older.appName);

    await evictDurableObject(chapter());
    expect(await putSettings(older)).toEqual({ version: 7 });

    expect(
      await putSettings({ version: 9, appName: "Newest Made Up Name" }),
    ).toEqual({ version: 9 });
    expect(await kept()).toContain("Newest Made Up Name");
    expect(await kept()).not.toContain(newer.appName);
  });
});

describe("A state from HQ that comes late", () => {
  it("Confirm an older version of a chat changes nothing", async () => {
    const [a, b] = [person("Made Up A"), person("Made Up B")];
    const outsider = person("Made Up Outsider");
    await putMember(outsider);
    const chatId = await makeChat([a, b], { version: 5 });
    const before = await everything();

    // The same version again counts as held too.
    for (const version of [4, 5]) {
      const response = await signed("PUT", callPath("chat", chatId), {
        state: groupState([a, outsider], {
          version,
          name: "Older Made Up Group",
          takesMessages: false,
        }),
        lines: [],
      });
      expect(response.status).toBe(200);
      expect(await response.json(), "told which it holds").toEqual({
        version: 5,
      });
      expect(await everything(), `version ${version}`).toEqual(before);
    }

    const writer = await connect(a);
    const reader = await connect(b);
    const stranger = await connect(outsider);
    const command = sendCommand(chatId, "Still the two of us");
    expect(await writer.ask(command)).toMatchObject({ type: "sent" });
    await reader.next("message");
    expect(await stranger.ask(sendCommand(chatId, "Let me in"))).toMatchObject({
      type: "refused",
      why: "not-found",
    });
    expect(stranger.messages()).toEqual([]);
  });

  it("Confirm an older version of a member changes nothing", async () => {
    const [a, b] = [person("Made Up A"), person("Made Up B")];
    const chatId = await makeChat([a, b]);
    expect(await putMember(a, { version: 6 })).toEqual({ version: 6 });
    const before = await everything();

    for (const version of [2, 6]) {
      expect(
        await putMember(a, {
          version,
          name: "Older Made Up Name",
          mayUse: false,
          maySend: false,
        }),
        "told which it holds",
      ).toEqual({ version: 6 });
      expect(await everything(), `version ${version}`).toEqual(before);
    }

    const writer = await connect(a);
    expect(
      await writer.ask(sendCommand(chatId, "I can still write")),
    ).toMatchObject({ type: "sent" });
  });
});
