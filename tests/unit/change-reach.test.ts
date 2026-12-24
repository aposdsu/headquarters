import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EVERY_REQUEST, mapEntry, reachIn } from "@/scripts/change-reach.ts";
import { closest, picked, pickNotice, planQueue } from "@/scripts/e2e-specs.ts";

// Which browser specs can notice a change, in a small made-up app.

const FILES: Record<string, string> = {
  "app/layout.tsx": `import "./globals.css";`,
  "app/globals.css": "",
  "app/(app)/(shell)/layout.tsx": `import { Shell } from "@/app/(app)/_shell/shell";`,
  "app/(app)/_shell/shell.tsx": `import { Button } from "@/components/button";`,
  "app/(app)/_shell/say.ts": `"use server"; import { queue } from "@/server/jobs/outbox.ts";`,
  "app/(app)/_shell/nav.tsx": `import { menu } from "@/server/menu.ts";`,
  "app/(app)/_shell/load.ts": `import { count } from "@/server/tasks.ts";`,
  "app/(app)/(shell)/page.tsx": "",
  "app/(app)/(shell)/events/page.tsx": `import { save } from "./actions";`,
  "app/(app)/(shell)/events/actions.ts": `"use server"; import { saveEvent } from "@/server/actions/events.ts";`,
  "app/(app)/(shell)/events/[id]/page.tsx": `import { Map } from "@/components/map";`,
  "app/(app)/(shell)/tasks/page.tsx": `import { list } from "@/server/tasks.ts";`,
  "app/(app)/(shell)/new/page.tsx": "",
  "app/(app)/(shell)/files/page.tsx": "",
  "app/(app)/(shell)/store/page.tsx": "",
  "app/(app)/(shell)/money/page.tsx": "",
  "app/(app)/(shell)/settings/chapter/general/page.tsx": "",
  "app/(app)/(shell)/settings/chapter/layout.tsx": "",
  "app/(app)/(shell)/tasks/new/page.tsx": "",
  "app/api/jobs/route.ts": `import { sweep } from "@/server/sweep.ts";`,
  "components/button.tsx": "",
  "components/map.tsx": "",
  "content/privacy.md": "",
  "server/actions/events.ts": `import type { Task } from "../tasks.ts"; import { schema } from "../db/schema.ts"; import type { Clock } from "../clock.ts"; import { now } from "../clock.ts";`,
  "server/clock.ts": "",
  "server/auth.ts": `import { count } from "./tasks.ts"; import { hash } from "./hash.ts";`,
  "server/db/schema.ts": "",
  "server/hash.ts": "",
  "server/menu.ts": `import entries from "./entries/index.generated";`,
  "server/entries/one.ts": "",
  "server/sweep.ts": "",
  "server/jobs/outbox.ts": `const { deliverHere } = await import("./deliver-here.ts");`,
  "server/jobs/deliver-here.ts": `import { work } from "./handlers.ts";`,
  "server/jobs/handlers.ts": `import list from "./work/index.generated.ts";`,
  "server/jobs/work/send.ts": "",
  "app/(app)/_shell/connect.ts": `import { outsideFetch } from "@/server/mocks/outside.ts";`,
  "server/mocks/outside.ts": `const { mocks } = await import("./here.ts");`,
  "server/mocks/here.ts": `import { work } from "../jobs/handlers.ts"; import { gmail } from "./gmail.ts";`,
  "server/mocks/gmail.ts": "",
  "tests/acceptance/sending.spec.ts": `import { work } from "../../server/jobs/handlers.ts";`,
  "server/tasks.ts": "",
  "server/unused.ts": "",
  "scripts/recover.ts": `import { schema } from "../server/db/schema.ts";`,
  "scripts/seed.ts": "",
  "playwright.config.ts": `const servers = ["node tests/support/fake-google.ts"];`,
  "public/icon.svg": "",
  "tests/support/fake-google.ts": "",
  "tests/support/test.ts": "",
  "tests/support/db.ts": "",
  "tests/support/service-answers/drive/full.json": "{}",
  "tests/support/service-answers/push/gone.json": "{}",
  "tests/support/fake-push.ts": "read(`service-answers/push/${name}.json`);",
  "tests/unit/drive.test.ts": `import full from "../support/service-answers/drive/full.json";`,
  "tests/acceptance/push.spec.ts": `import { push } from "../support/fake-push";`,
  "tests/unit/tasks.test.ts": `import { list } from "@/server/tasks.ts";`,
  "tests/acceptance/tasks.test.ts": "",
  "tests/acceptance/event-helpers.ts":
    "export const open = (id) => page.goto(`/events/${id}`);",
  "tests/acceptance/events.spec.ts": `import { test } from "../support/test"; import { open } from "./event-helpers";`,
  "tests/acceptance/carpools.spec.ts": `import { open } from "./event-helpers";`,
  "tests/acceptance/tasks.spec.ts": `await page.goto("/tasks");`,
  "tests/acceptance/tasks.alone.spec.ts": "",
  "tests/acceptance/tables.spec.ts": `const PAGES = ["/tasks?tab=done", "/files"];`,
  "tests/acceptance/files.spec.ts": "",
  "tests/acceptance/places.ts": `export const CHAPTER = "/settings/chapter"; export const PLACES = { more: "/files" };`,
  "tests/acceptance/imported.spec.ts":
    'import { CHAPTER as IN } from "./places"; await page.goto(`${IN}/general`);',
  "tests/acceptance/joined.spec.ts": `import { PLACES } from "./places"; const at = PLACES.more; await page.goto(at + "?tab=1");`,
  "tests/acceptance/each.spec.ts":
    'const AT = "/settings"; for (const name of ["general", "money"]) await page.goto(`${AT}/chapter/${name}`);',
  "tests/acceptance/unknown.spec.ts":
    "const open = (list) => page.goto(`${list}/new`);",
  "tests/acceptance/clicked.spec.ts": String.raw`await expect(page).toHaveURL(/\/chapter\/general$/);`,
  "tests/acceptance/project-setup.spec.ts": "",
  "tests/acceptance/home.spec.ts": `await page.goto("/");`,
  "tests/acceptance/home-asked.spec.ts": `const HOME = "/"; await page.goto(HOME + "?next=1");`,
  "tests/acceptance/through-home.spec.ts": `expect(link).toBe("/"); await page.goto(base);`,
  "tests/acceptance/stored.spec.ts": "const key = `${kind}/${id}`;",
};
const MAP = {
  "app/(app)/(shell)/.": ["files"],
  "app/(app)/(shell)/events": ["events"],
  "app/(app)/(shell)/tasks": ["tasks"],
  "app/(app)/(shell)/files": ["files"],
  "app/(app)/(shell)/settings": [],
  "app/(app)/(shell)/store": [],
  "app/(app)/(shell)/money": [],
  "app/api/jobs": [],
  "server/auth.ts": ["files"],
  "content/privacy.md": ["files"],
};
const reach = reachIn(
  { files: Object.keys(FILES), read: (file) => FILES[file]! },
  MAP,
);
const runs = (file: string) => {
  const { specs } = reach(file);
  return specs === "all"
    ? "all"
    : specs.map((s) => s.slice("tests/acceptance/".length, -".spec.ts".length));
};

describe("which browser specs can notice a change", () => {
  it.each([
    ["a job", "server/sweep.ts"],
    ["a script", "scripts/recover.ts"],
    ["another workflow", ".github/workflows/backup.yml"],
    ["a test without a browser", "tests/unit/tasks.test.ts"],
    ["one in the acceptance folder", "tests/acceptance/tasks.test.ts"],
    ["a helper only those use", "tests/support/db.ts"],
    ["a server file nothing uses", "server/unused.ts"],
    ["the docs", "docs/brief.md"],
    ["a spec that's gone", "tests/acceptance/old.spec.ts"],
    ["a server file that's gone", "server/old.ts"],
  ])("is none for %s", (_what, file) => {
    expect(runs(file)).toEqual([]);
  });

  it("is the specs listed for a page's folder, and the ones that open its address", () => {
    expect(runs("app/(app)/(shell)/tasks/page.tsx")).toEqual([
      "tables",
      "tasks.alone",
      "tasks",
    ]);
    // Its address is written in a helper, with the id filled in.
    expect(runs("app/(app)/(shell)/events/[id]/page.tsx")).toEqual([
      "carpools",
      "events",
    ]);
  });

  it("fills in the constants an address is built from, and reads where a click leads", () => {
    const general = "app/(app)/(shell)/settings/chapter/general/page.tsx";
    // Imported under another name, from a list, and from an expected address.
    expect(runs(general)).toEqual(["clicked", "each", "imported"]);
    // A layout is around every page under it.
    expect(runs("app/(app)/(shell)/settings/chapter/layout.tsx")).toEqual(
      runs(general),
    );
    // A property of a constant, with more joined on.
    expect(runs("app/(app)/(shell)/files/page.tsx")).toContain("joined");
  });

  it("takes an address it can't work out for any that ends the same way, but a word isn't an id", () => {
    expect(runs("app/(app)/(shell)/tasks/new/page.tsx")).toContain("unknown");
    expect(runs("app/(app)/(shell)/events/[id]/page.tsx")).not.toContain(
      "unknown",
    );
  });

  it("ignores a type's import, whatever is on its line, and keeps the real one beside it", () => {
    expect(runs("server/clock.ts")).toEqual(["events"]);
    expect(runs("server/tasks.ts")).not.toContain("events");
  });

  it("counts Home for the specs that open it outright, and not for the ones that pass through", () => {
    expect(runs("app/(app)/(shell)/page.tsx")).toEqual([
      "files",
      "home-asked",
      "home",
    ]);
  });

  it("doesn't take a storage key for an address that could be anything", () => {
    for (const page of ["events/[id]", "tasks", "files"])
      expect(runs(`app/(app)/(shell)/${page}/page.tsx`)).not.toContain(
        "stored",
      );
  });

  it("runs the specs that read or run a file no page is made of", () => {
    expect(runs("scripts/check-address.ts")).toEqual(["project-setup"]);
  });

  it("runs a job's own specs, though any page can have HQ do it once QStash is down", () => {
    expect(runs("server/jobs/work/send.ts")).toEqual(["sending"]);
    expect(runs("server/jobs/work/gone.ts")).toEqual(["sending"]);
    for (const shared of ["deliver-here", "outbox"])
      expect(runs(`server/jobs/${shared}.ts`)).toBe("all");
  });

  it("runs no spec for a mock, which only the dev site's check turns on, but all for what loads them", () => {
    for (const mock of ["here", "gmail"])
      expect(runs(`server/mocks/${mock}.ts`)).toEqual([]);
    expect(runs("server/mocks/outside.ts")).toBe("all");
  });

  it("runs no spec for a service's recorded answer, until something a spec uses reads it", () => {
    const answers = "tests/support/service-answers";
    expect(runs(`${answers}/drive/full.json`)).toEqual([]);
    expect(runs(`${answers}/new-service/ok.json`)).toEqual([]);
    expect(runs(`${answers}/push/gone.json`)).toBe("all");
    // One that's been taken out is missed by the same readers.
    expect(runs(`${answers}/push/old.json`)).toBe("all");
  });

  it("treats one taken out of a gathered folder as if it were still there", () => {
    expect(runs("server/entries/one.ts")).toBe("all");
    expect(runs("server/entries/gone.ts")).toBe("all");
  });

  it("follows a file to every page made of it, through server actions too", () => {
    expect(runs("server/actions/events.ts")).toEqual(["events"]);
    expect(runs("components/map.tsx")).toEqual(["carpools", "events"]);
  });

  it("judges a file that sign-in also uses by its own pages, and by sign-in's specs", () => {
    // The events import only a type of it, which isn't there when they run.
    expect(runs("server/tasks.ts")).toEqual([
      "files",
      "tables",
      "tasks.alone",
      "tasks",
    ]);
  });

  it("runs the specs that import a helper", () => {
    expect(runs("tests/acceptance/event-helpers.ts")).toEqual([
      "carpools",
      "events",
    ]);
    expect(runs("tests/acceptance/files.spec.ts")).toEqual(["files"]);
  });

  it("takes a file that isn't imported from the map", () => {
    expect(runs("content/privacy.md")).toEqual(["files"]);
  });

  it.each([
    ["the database's tables", "server/db/schema.ts"],
    ["a migration", "drizzle/20261223000000_x.sql"],
    ["sign-in", "server/auth.ts"],
    ["a file only sign-in uses", "server/hash.ts"],
    ["the proxy", "proxy.ts"],
    ["the shell's layout", "app/(app)/(shell)/layout.tsx"],
    ["the page for what isn't there", "app/not-found.tsx"],
    ["the styles", "app/globals.css"],
    ["a component in the shell", "components/button.tsx"],
    ["the packages", "pnpm-lock.yaml"],
    ["Next's config", "next.config.ts"],
    ["Playwright's config", "playwright.config.ts"],
    ["the checks' own workflow", ".github/workflows/ci.yml"],
    ["a helper every spec shares", "tests/support/test.ts"],
    ["a server the browser tests start", "tests/support/fake-google.ts"],
    ["the seed", "scripts/seed.ts"],
  ])("is all of them for %s", (_what, file) => {
    expect(runs(file)).toBe("all");
  });

  it("is all of them for a page the map doesn't list, and says so", () => {
    expect(reach("app/(app)/(shell)/new/page.tsx")).toMatchObject({
      specs: "all",
      unmapped: "app/(app)/(shell)/new",
    });
  });

  it("is all of them for a file it can't place, which the run names", () => {
    const strange = ["public/icon.svg", "infra/thing.tf"].map(reach);
    expect(strange).toMatchObject([
      { specs: "all", unplaced: true },
      { specs: "all", unplaced: true },
    ]);
    expect(pickNotice(strange)).toContain("public/icon.svg, infra/thing.tf");
  });

  it("knows the real files every page goes through, and the map has specs for each", () => {
    // Without them, a fault in a file one of these uses could pick no spec.
    const map = JSON.parse(readFileSync(".github/e2e-map.json", "utf8"));
    for (const file of EVERY_REQUEST) {
      expect(existsSync(file), file).toBe(true);
      expect(map[mapEntry(file, map) ?? ""], file).not.toHaveLength(0);
    }
  });
});

describe("what a run does with them", () => {
  const spec = (name: string) => `tests/acceptance/${name}.spec.ts`;

  it("puts the changes together, and says why nothing or everything runs", () => {
    const [none, some, all] = [
      "scripts/recover.ts",
      "server/actions/events.ts",
      "proxy.ts",
    ].map(reach);
    expect(picked([none!])).toEqual([]);
    expect(pickNotice([none!])).toMatch(/^No browser test can notice/);
    expect(picked([none!, some!, some!])).toEqual([spec("events")]);
    expect(pickNotice([none!, some!])).toBeNull();
    expect(picked([some!, all!])).toBe("all");
    expect(pickNotice([some!, all!])).toContain("proxy.ts");
  });

  it("puts the specs closest to the change first, for a pull request that can't run them all", () => {
    const by = (specs: "all" | string[]) => ({ file: "", why: "", specs });
    // "a" is all one file reaches, and "c" is reached by two.
    expect(
      closest([by(["a"]), by(["b", "c", "d"]), by(["c", "d"]), by("all")]),
    ).toEqual(["a", "c", "d", "b"]);
  });

  it("gives the queue all that was picked, and every spec once that's most of them", () => {
    const tests = {
      [spec("a")]: 600,
      [spec("b.alone")]: 300,
      [spec("c")]: 2400,
    };
    const few = [spec("b.alone"), spec("a")];
    expect(planQueue(few, tests)).toEqual({
      full: false,
      specs: [spec("a"), spec("b.alone")],
      shards: 4,
    });
    expect(planQueue([], {})).toEqual({ full: false, specs: [], shards: 0 });
    const full = { full: true, specs: [], shards: 0 };
    expect(planQueue([...few, spec("c")], tests)).toEqual(full);
    expect(planQueue("all", {})).toEqual(full);
  });
});
