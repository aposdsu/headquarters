// Acceptance tests for the app's lists: feature switches, background work,
// menu entries and the proxy's not-found rules. There is no screen, so these
// are Vitest tests.
//
// Two jobs. First, the lists are pinned as they were before each moved to one
// file per feature (tests/acceptance/fixtures/app-lists-before.json, plus the
// literals below), so moving them changes nothing a member sees. Background
// work is the exception to an exact match: what was there must stay, and a
// feature that adds a job or a daily task edits nothing here.
// Second, the new shape is pinned: one file per entry in a folder, the list
// built from the folder, and `pnpm lists` (scripts/lists.ts) keeping the built
// index files in step.
//
// Public surface these tests build to (nothing else is assumed):
//
//   server/features/list.ts  FEATURES (same objects, fields and order), Feature,
//     isFeature, reachedSignedOut, featureForPath.
//     Each switch is one file, server/features/entries/<name>.ts.
//   server/menu.ts  every export it had, and MENU (the groups in order, each
//     with its heading and entries). Entries are files under server/menu-entries/.
//   server/jobs/handlers.ts  handlers, dailyTasks. Entries are files under
//     server/jobs/work/.
//   proxy.ts  proxy, config. Its not-found rules are files under
//     server/route-rules/.
//   scripts/lists.ts  `node scripts/lists.ts` writes the built index files next
//     to each folder; `--check` exits non-zero with a message naming
//     `pnpm lists` when one is missing or out of date; `--root <dir>` works on
//     another copy of the tree.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

/** The entry files directly in a folder (absolute paths), not the built index. */
function sourceFiles(folder: string): string[] {
  const dir = join(root, folder);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (e) =>
        e.isFile() &&
        e.name.endsWith(".ts") &&
        !e.name.endsWith(".generated.ts"),
    )
    .map((e) => join(dir, e.name));
}

type Before = {
  features: { name: string; paths: string[]; covers: string }[];
  menu: unknown;
  buildMenu: Record<string, unknown>;
  menuPageGroups: Record<string, unknown>;
  signedInPaths: Record<string, boolean>;
};
const savedBefore: Before = JSON.parse(
  readFileSync(
    join(root, "tests/acceptance/fixtures/app-lists-before.json"),
    "utf8",
  ),
);

const ALL = {
  isAdmin: true,
  can: () => true,
  isOn: () => true,
  canSeeSystemPage: true,
  canChangeSwitches: true,
  editsCalendars: true,
  seesBudgets: true,
};
const NOBODY = { isAdmin: false, can: () => false, isOn: () => true };
const SETTINGS = {
  order: ["/store", "/members", "/events", "/closing-queue"],
  hidden: ["/leaderboards", "/files", "/free-time"],
  links: [{ id: "1", name: "Chapter site", url: "https://example.org" }],
};
const NO_SETTINGS = { order: [], hidden: [], links: [] };
// JSON drops undefined fields, as the saved lists did.
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
// Pages added since the lists moved are pinned by their own tests. System and
// Feature switches left the members' and admins' menu: DESIGN.md gives them to
// the system admin's own menu (SYSTEM_MENU), so they are left out of the
// comparison with the old menu.
const ADDED_PAGES = ["/messages", "/message-reports"];
const MOVED_TO_SYSTEM_MENU = ["/system", "/system/feature-switches"];
const asBefore = (x: unknown) =>
  JSON.parse(
    JSON.stringify(x, (_key, value) =>
      Array.isArray(value)
        ? value.filter(
            (entry) =>
              !ADDED_PAGES.includes(entry?.href) &&
              !MOVED_TO_SYSTEM_MENU.includes(entry?.href),
          )
        : value,
    ),
  );
// The saved menu is compared with the same two pages left out.
const before: Before = asBefore(savedBefore);

describe("Feature switches are the same list as before", () => {
  it("Confirm the feature switches are the same switches with the same fields, whatever their order", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    // Switches added since the lists moved are pinned by their own tests.
    const added = ["calendar-sharing", "start-a-term"];
    // The page now groups them by area, so the order, "area" and "notReady"
    // are pinned by the Feature switches page tests; here every switch keeps
    // its name, label, paths and signed-out flag, and its description, except
    // that four now say "the app" where they said "HQ".
    const reworded = [
      "notifications",
      "push-notifications",
      "google-calendars",
      "apoonline-import",
    ];
    const now = plain(FEATURES)
      .filter((f: { name: string }) => !added.includes(f.name))
      .map((f: Record<string, unknown>) => {
        const rest = { ...f };
        delete rest.area;
        delete rest.notReady;
        return rest;
      });
    const byName = (a: { name: string }, b: { name: string }) =>
      a.name.localeCompare(b.name);
    const then = before.features.map((f) =>
      reworded.includes(f.name)
        ? { ...f, covers: f.covers.replace(/\bHQ\b/g, "the app") }
        : f,
    );
    expect([...now].sort(byName)).toEqual([...then].sort(byName));
  });

  it("Confirm each feature still finds its paths, signed-out reach and names", async () => {
    const { FEATURES, featureForPath, isFeature, reachedSignedOut } =
      await load("@root/server/features/list.ts");
    for (const f of before.features) expect(isFeature(f.name)).toBe(true);
    expect(isFeature("not-a-switch")).toBe(false);
    expect(featureForPath("/admin/audit")).toBe("audit-log");
    expect(featureForPath("/members/family-tree/families")).toBe("family-tree");
    expect(featureForPath("/members/removed")).toBe("remove-members");
    expect(featureForPath("/events/sample")).toBe("events");
    expect(featureForPath("/events/sample/check-in")).toBe("check-in");
    expect(featureForPath("/events/sample/carpools")).toBe("carpools");
    expect(featureForPath("/tasks")).toBeNull();
    expect(featureForPath("/tasks/sample/form")).toBe("form-builder");
    expect(featureForPath("/reports/progress")).toBe("reports");
    expect(featureForPath("/reports/custom")).toBe("report-builder");
    expect(featureForPath("/money/budgets")).toBe("ledger");
    expect(featureForPath("/test/feature-switch")).toBe("calendar-reading");
    expect(featureForPath("/")).toBeNull();
    const signedOut = (FEATURES as { name: string; signedOut?: true }[])
      .filter((f) => f.signedOut)
      .map((f) => f.name);
    expect([...signedOut].sort()).toEqual(
      [
        "force-password-reset",
        "two-step-sign-in",
        "invitations",
        "check-in",
      ].sort(),
    );
    for (const name of signedOut) expect(reachedSignedOut(name)).toBe(true);
    expect(reachedSignedOut("audit-log")).toBe(false);
  });
});

describe("The menu is the same as before", () => {
  it("Confirm the menu's groups and entries are the same, in the same order", async () => {
    const { MENU } = await load("@root/server/menu.ts");
    expect(asBefore(MENU)).toEqual(before.menu);
  });

  it("Confirm a member with full access sees the same menu, and so do the other cases", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const { fullAccess, withoutMembersPage, noPermissions, chapterSettings } =
      before.buildMenu;
    expect(asBefore(buildMenu(ALL))).toEqual(fullAccess);
    expect(
      asBefore(buildMenu({ ...ALL, isOn: (f: string) => f !== "roster" })),
    ).toEqual(withoutMembersPage);
    expect(asBefore(buildMenu(NOBODY))).toEqual(noPermissions);
    expect(asBefore(buildMenu(ALL, SETTINGS))).toEqual(chapterSettings);
    expect(asBefore(buildMenu({ ...ALL, setupPending: true }))).toEqual(
      before.buildMenu.setupPending,
    );
  });

  it("Confirm the Menu settings page lists the same pages in the same order", async () => {
    const { menuPageGroups } = await load("@root/server/menu.ts");
    expect(asBefore(menuPageGroups(() => true, NO_SETTINGS))).toEqual(
      before.menuPageGroups.plain,
    );
    expect(asBefore(menuPageGroups(() => true, SETTINGS))).toEqual(
      before.menuPageGroups.arranged,
    );
    expect(
      asBefore(menuPageGroups((f: string) => f !== "roster", NO_SETTINGS)),
    ).toEqual(before.menuPageGroups.withoutMembersPage);
  });

  it("Confirm the same addresses count as signed-in pages", async () => {
    const { isSignedInPath } = await load("@root/server/menu.ts");
    for (const [path, expected] of Object.entries(before.signedInPaths)) {
      expect(isSignedInPath(path), path).toBe(expected);
    }
  });

  it("Confirm every menu page is a file under server/menu-entries", async () => {
    const files = sourceFiles("server/menu-entries");
    expect(files.length).toBeGreaterThan(0);
    const text = files.map((f) => readFileSync(f, "utf8")).join("\n");
    const { MENU } = await load("@root/server/menu.ts");
    for (const group of MENU)
      for (const item of group.items)
        expect(text, `${item.label} ${item.href}`).toContain(
          JSON.stringify(item.href),
        );
  });
});

describe("Background work is the same as before", () => {
  it("Confirm the same kinds of job are handled", async () => {
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    expect(Object.keys(handlers)).toEqual(
      expect.arrayContaining([
        "announcement-post",
        "attendance-task-notice",
        "backup-overdue-email",
        "bounce-check",
        "database-hours-alert",
        "dues-reminder",
        "email-change-confirm",
        "email-change-notice",
        "email-changed",
        "event-cancelled-email",
        "event-changed-notice",
        "event-reminder",
        "google-calendar",
        "google-calendar-delete",
        "google-calendar-name",
        "google-calendar-revoke",
        "google-calendar-sharing",
        "google-event",
        "google-event-attendees",
        "group-email",
        "invitations-open",
        "invite-email",
        "invite-email-batch",
        "member-event-copies",
        "member-event-copy",
        "notification-email",
        "password-reset-email",
        "push",
        "shared-file-thumbnail",
        "spot-opened",
        "stored-file-delete",
        "subscribed-calendar-read",
        "sweep-schedule",
        "task-due",
        "task-overdue",
        "two-step-code-email",
        "usage-alert",
        "weekly-events",
      ]),
    );
    for (const handler of Object.values(handlers))
      expect(typeof handler).toBe("function");
  });

  it("Confirm the daily sweep still runs every task it ran before", async () => {
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    // How many tasks each of these files had. Counted by file, so a task one
    // of them loses isn't made up for by another feature's new one.
    const had: Record<string, number> = {
      backups: 1,
      "behind-notices": 1,
      bounces: 1,
      "calendar-reading": 1,
      "close-reminders": 1,
      "database-hours": 1,
      "dues-tasks": 1,
      "google-calendars": 1,
      "late-fees": 1,
      "meter-alerts": 1,
      notifications: 1,
      storage: 2,
      "subscribed-calendars": 1,
      "weekly-events": 1,
    };
    for (const [file, count] of Object.entries(had)) {
      const work = (await load(`@root/server/jobs/work/${file}.ts`)).default;
      expect(work.daily?.length ?? 0, file).toBeGreaterThanOrEqual(count);
    }
    // And the sweep runs every task of every file.
    let declared = 0;
    for (const path of sourceFiles("server/jobs/work")) {
      const file = relative(root, path).replaceAll("\\", "/");
      declared += (await load(`@root/${file}`)).default.daily?.length ?? 0;
    }
    expect(dailyTasks).toHaveLength(declared);
    for (const task of dailyTasks) expect(typeof task).toBe("function");
  });

  it("Confirm each piece of background work is a file under server/jobs/work", () => {
    expect(sourceFiles("server/jobs/work").length).toBeGreaterThan(0);
  });
});

// The matcher as it was: the catch-all first, then each feature's paths.
const OLD_MATCHER = [
  "/((?!_next/static|_next/image|api/|favicon.ico).*)",
  "/setup/:path*",
  "/settings/chapter/:path*",
  "/settings/google-calendar/:path*",
  "/notifications/:path*",
  "/settings/notifications/:path*",
  "/members/:path*",
  "/members/invitations/:path*",
  "/members/import/:path*",
  "/members/update/:path*",
  "/members/removed/:path*",
  "/members/family-tree/:path*",
  "/profile/:path*",
  "/settings/chapter/profile-fields/:path*",
  "/free-time/:path*",
  "/calendar/:path*",
  "/requirements/:path*",
  "/admin/audit/:path*",
  "/groups/:path*",
  "/reset-required/:path*",
  "/invite/:path*",
  "/welcome/:path*",
  "/permissions/:path*",
  "/two-step/:path*",
  "/settings/account/two-step/:path*",
  "/events/:path+",
  "/closing-queue/:path*",
  "/events/:part/check-in/:path*",
  "/events/:part/carpools/:path*",
  "/check-in/:path*",
  "/settings/chapter/check-in/:path*",
  "/settings/chapter/calendars/:path*",
  "/settings/chapter/calendars/subscribe/:path*",
  "/settings/chapter/calendars/subscribed/:path*",
  "/settings/chapter/events/:path*",
  "/reports/:path*",
  "/reports/progress/:path*",
  "/reports/attendance/:path*",
  "/reports/member-details/:path*",
  "/reports/custom/:path*",
  "/reports/new/:path*",
  "/reports/:path+",
  "/announcements/:path*",
  "/owe/:path*",
  "/money/:path*",
  "/money/budgets/:path*",
  "/store/:path*",
  "/files/:path*",
  "/leaderboards/:path*",
  "/group-email/:path*",
  "/tasks/:path+",
  "/tasks/:part/form/:path*",
  "/tasks/:part/answer/:path*",
];

describe("The proxy sees the same requests as before", () => {
  const origin = "http://localhost:3000";
  const urls = (() => {
    const out = new Set<string>([
      "/",
      "/about",
      "/privacy",
      "/help",
      "/design",
      "/design/file",
      "/sign-in",
      "/search",
      "/menu",
      "/settings",
      "/system",
      "/system/sign-in",
      "/api/auth/sign-in/email",
      "/api/anything",
      "/_next/static/chunks/app.js",
      "/_next/image?url=%2Flogo.png&w=64&q=75",
      "/_next/image",
      "/favicon.ico",
      "/favicon.ico/extra",
    ]);
    for (const f of before.features)
      for (const p of f.paths) {
        const page = p.replaceAll("*", "sample");
        out.add(page);
        out.add(`${page}/sample`);
        out.add(`${page}/sample/deeper`);
      }
    return [...out];
  })();

  it("Confirm every feature's paths, and a page under each, still reach the proxy", async () => {
    const { unstable_doesMiddlewareMatch } =
      await import("next/experimental/testing/server");
    const { config } = await load("@root/proxy.ts");
    for (const f of before.features)
      for (const p of f.paths) {
        const page = p.replaceAll("*", "sample");
        for (const path of [page, `${page}/sample`]) {
          expect(
            unstable_doesMiddlewareMatch({ config, url: origin + path }),
            path,
          ).toBe(true);
        }
      }
  });

  it("Confirm built files, images, the icon and the sign-in API still skip the proxy", async () => {
    const { unstable_doesMiddlewareMatch } =
      await import("next/experimental/testing/server");
    const { config } = await load("@root/proxy.ts");
    for (const path of [
      "/api/auth/sign-in/email",
      "/api/anything",
      "/_next/static/chunks/app.js",
      "/_next/image?url=%2Flogo.png&w=64&q=75",
      "/favicon.ico",
    ]) {
      expect(
        unstable_doesMiddlewareMatch({ config, url: origin + path }),
        path,
      ).toBe(false);
    }
  });

  it("Confirm every address matches the proxy exactly as it did before", async () => {
    const { unstable_doesMiddlewareMatch } =
      await import("next/experimental/testing/server");
    const { config } = await load("@root/proxy.ts");
    for (const path of urls) {
      expect(
        unstable_doesMiddlewareMatch({ config, url: origin + path }),
        path,
      ).toBe(
        unstable_doesMiddlewareMatch({
          config: { matcher: OLD_MATCHER },
          url: origin + path,
        }),
      );
    }
  });

  it("Confirm a gone notification still answers 404 from the proxy", async () => {
    const { NextRequest } = await import("next/server");
    const proxyModule = await load("@root/proxy.ts");
    const response = await proxyModule.proxy(
      new NextRequest(`${origin}/notifications/gone`, {
        headers: { cookie: "better-auth.session_token=x" },
      }),
    );
    expect(response.status).toBe(404);
  });

  it("Confirm the not-found rules are one file each under server/route-rules", () => {
    // Notification gone, feature gate, requirements gate, events gate and
    // group email gate.
    expect(sourceFiles("server/route-rules").length).toBeGreaterThanOrEqual(5);
  });
});

describe("Each feature switch is its own file", () => {
  it("Confirm there is one file per switch under server/features/entries, named after it", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    const files = sourceFiles("server/features/entries").map((f) =>
      f.replace(/^.*[\\/]/, "").replace(/\.ts$/, ""),
    );
    expect(files.sort()).toEqual(
      FEATURES.map((f: { name: string }) => f.name).sort(),
    );
    for (const name of files) {
      const text = readFileSync(
        join(root, "server/features/entries", `${name}.ts`),
        "utf8",
      );
      expect(text, name).toContain(`"${name}"`);
    }
  });
});

// The four folders, with a file of each already there to copy from.
const FOLDERS = [
  { folder: "server/features/entries", example: "audit-log.ts" },
  { folder: "server/menu-entries", example: null },
  { folder: "server/jobs/work", example: null },
  { folder: "server/route-rules", example: null },
] as const;

// The folders of each feature of Messages: what it sends, what the service does
// with it, and what the screens show. Only the screens' may hold components.
const PART_FOLDERS = [
  { folder: "lib/messages/parts", file: "added-by-test.ts" },
  { folder: "workers/messages/src/parts", file: "added-by-test.ts" },
  { folder: "app/(app)/(shell)/messages/_parts", file: "added-by-test.ts" },
  { folder: "app/(app)/(shell)/messages/_parts", file: "added-by-test.tsx" },
] as const;

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

function lists(rootDir: string, ...flags: string[]) {
  return spawnSync(
    process.execPath,
    ["scripts/lists.ts", ...flags, "--root", rootDir],
    { cwd: root, encoding: "utf8" },
  );
}

/** A copy of the four folders (and what is built next to them) to change freely. */
function copyOfTree(): string {
  const dir = mkdtempSync(join(tmpdir(), "hq-lists-"));
  scratch.push(dir);
  for (const rel of [
    "server/features",
    "server/menu-entries",
    "server/jobs",
    "server/route-rules",
    ...PART_FOLDERS.map(({ folder }) => folder),
  ]) {
    if (existsSync(join(root, rel)))
      cpSync(join(root, rel), join(dir, rel), {
        recursive: true,
        filter: (src) => !/node_modules/.test(src),
      });
  }
  return dir;
}

function generatedFiles(dir: string): string[] {
  const found: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".generated.ts")) found.push(p);
    }
  };
  walk(dir);
  return found;
}

describe("`pnpm lists` builds each list from its folder", () => {
  it("Confirm the check passes on the real tree once the lists are built", () => {
    const run = spawnSync(process.execPath, ["scripts/lists.ts", "--check"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(run.stderr + run.stdout).not.toMatch(/Cannot find|ERR_/);
    expect(run.status).toBe(0);
  });

  it("Confirm the check fails and says to run `pnpm lists` when a built file is missing", () => {
    const dir = copyOfTree();
    expect(lists(dir).status).toBe(0);
    const built = generatedFiles(dir);
    expect(built.length).toBeGreaterThanOrEqual(4);
    expect(lists(dir, "--check").status).toBe(0);
    rmSync(built[0]!);
    const run = lists(dir, "--check");
    expect(run.status).not.toBe(0);
    expect(run.stderr + run.stdout).toContain("pnpm lists");
  });

  it("Confirm the check fails and says to run `pnpm lists` when no built file exists", () => {
    const dir = copyOfTree();
    for (const f of generatedFiles(dir)) rmSync(f);
    const run = lists(dir, "--check");
    expect(run.status).not.toBe(0);
    expect(run.stderr + run.stdout).toContain("pnpm lists");
  });

  it.each(FOLDERS)(
    "Confirm a file added to $folder appears in its list after `pnpm lists`, with no other file edited",
    ({ folder, example }) => {
      const dir = copyOfTree();
      expect(lists(dir).status).toBe(0);
      expect(lists(dir, "--check").status).toBe(0);
      const snapshot = new Map<string, string>();
      const walk = (d: string) => {
        for (const e of readdirSync(d, { withFileTypes: true })) {
          const p = join(d, e.name);
          if (e.isDirectory()) walk(p);
          else if (!e.name.endsWith(".generated.ts"))
            snapshot.set(p, readFileSync(p, "utf8"));
        }
      };
      walk(dir);

      const target = join(dir, folder);
      const from =
        example ??
        readdirSync(target).find(
          (n) => n.endsWith(".ts") && !n.endsWith(".generated.ts"),
        )!;
      expect(from, `${folder} has a file to copy`).toBeTruthy();
      writeFileSync(
        join(target, "added-by-test.ts"),
        readFileSync(join(target, from), "utf8"),
      );

      // Out of date now.
      const stale = lists(dir, "--check");
      expect(stale.status).not.toBe(0);
      expect(stale.stderr + stale.stdout).toContain("pnpm lists");

      expect(lists(dir).status).toBe(0);
      expect(lists(dir, "--check").status).toBe(0);
      const mentions = generatedFiles(dir).filter((f) =>
        readFileSync(f, "utf8").includes("added-by-test"),
      );
      expect(
        mentions.map((f) => relative(dir, f)),
        "a built file lists the new one",
      ).toHaveLength(1);
      // Nothing else was edited by hand or by the generator.
      for (const [p, text] of snapshot)
        expect(readFileSync(p, "utf8"), relative(dir, p)).toBe(text);
    },
  );

  it.each(PART_FOLDERS)(
    "Confirm $file added to $folder, empty until then, appears in its list after `pnpm lists`, with no other file edited",
    ({ folder, file }) => {
      const dir = copyOfTree();
      const target = join(dir, folder);
      rmSync(target, { recursive: true, force: true });
      expect(lists(dir).status).toBe(0);
      expect(lists(dir, "--check").status).toBe(0);
      const others = () =>
        readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((e) => e.isFile() && !e.name.endsWith(".generated.ts"))
          .map((e) => join(e.parentPath, e.name))
          .sort()
          .map((path) => [path, readFileSync(path, "utf8")]);
      const before = others();

      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, file), "export default {};\n");
      const stale = lists(dir, "--check");
      expect(stale.status).not.toBe(0);
      expect(stale.stderr + stale.stdout).toContain("pnpm lists");

      const built = lists(dir);
      expect(built.status).toBe(0);
      const mentions = generatedFiles(dir).filter((f) =>
        readFileSync(f, "utf8").includes(`./${file}"`),
      );
      expect(mentions.map((f) => dirname(f))).toEqual([target]);
      expect(others().filter(([path]) => path !== join(target, file))).toEqual(
        before,
      );
    },
  );
});
