import type { Area, Line } from "../line.ts";
import type { World } from "../world.ts";

// What's outside the chapter: the system admin, HQ's own jobs, and what answers
// anyone.

/** The system admin alone: not even a member who's an admin. */
const systemAdmin = (
  input: (w: World) => unknown,
  rest: Partial<Line> = {},
): Line => ({
  who: "System admin",
  input,
  allowed: ["system-admin"],
  refused: ["admin", "plain", "signed-out"],
  ...rest,
});
const status = (answer: unknown) => (answer as Response).status;

/** What HQ's schedule sends, signed with the key only it and HQ have. */
const scheduled: Line = {
  who: "HQ's own schedule, by its signature; no sign-in",
  input: () => ({
    body: {},
    headers: { "upstash-signature": "fake-valid-signature" },
  }),
  allowed: ["signed-out"],
  refused: ["signed-out", "admin", "system-admin"].map((as) => ({
    as: as as "admin",
    input: () => ({ body: {}, headers: { "upstash-signature": "forged" } }),
  })),
};

const emailLink = (w: World, member: string) =>
  w.unsubscribe(member, "event-reminder");
const byEmailLink = (as: "param" | "input"): Line => {
  const wrap = (token: string) =>
    as === "param" ? { params: { token } } : token;
  return {
    who: "whoever has the link from the email; no sign-in",
    input: (w) => wrap(emailLink(w, w.people.plain)),
    allowed: ["signed-out"],
    refused: [
      {
        as: "plain",
        input: (w) => wrap(`${emailLink(w, w.people.plain)}x`),
      },
    ],
  };
};

export default {
  "/system/admins/actions.makeAdmin": systemAdmin(about("plain")),
  "/system/admins/actions.dropAdmin": systemAdmin(about("other"), {
    given: (w) =>
      w.db.insert(w.tables.admins).values({ memberId: w.people.other }),
  }),
  "/system/admins/actions.allowSwitches": systemAdmin(about("admin")),
  "/system/admins/actions.stopSwitches": systemAdmin(about("admin"), {
    given: (w) =>
      w.db.insert(w.tables.systemGrants).values({
        memberId: w.people.admin,
        permission: "change-feature-switches",
      }),
  }),
  "/system/admins/actions.resetTwoStep": systemAdmin(about("admin")),
  "/system/error-check/actions.throwInAction": systemAdmin(() => undefined, {
    call: async () => {
      const { throwInAction } =
        await import("@/app/(app)/system/error-check/actions.ts");
      return throwInAction().then(
        () => "nothing",
        () => "threw",
      );
    },
    saysYes: (answer) => answer === "threw",
  }),
  "/system/files/actions.deleteFiles": systemAdmin(
    () => ({
      fileIds: [],
      keys: ["made-up"],
    }),
    { stopsLater: true },
  ),
  "/system/settings/actions.saveAdvisor": systemAdmin(() => ({
    email: "advisor@example.test",
  })),
  "/system/settings/actions.saveAlert": systemAdmin(() => ({
    meter: "database-hours",
    on: false,
    first: 50,
    second: null,
    pace: false,
    me: true,
    advisor: false,
    memberIds: [],
  })),
  "/system/settings/actions.saveMessages": systemAdmin(() => ({
    mostPeople: 40,
  })),
  "/system/settings/actions.saveUploadFolder": systemAdmin(
    () => ({ folderId: "made-up-folder" }),
    { stopsLater: true },
  ),
  "/system/settings/actions.saveUploads": systemAdmin(async () => {
    const { UPLOAD_DEFAULTS } = await import("@/lib/uploads.ts");
    return UPLOAD_DEFAULTS;
  }),
  "/system/settings/two-step/actions.saveTwoStep": systemAdmin(() => ({
    everyone: "optional",
    admins: "optional",
    app: true,
    email: true,
  })),
  "POST /api/error-check": systemAdmin(() => ({ body: { kind: "route" } }), {
    call: async (_w, _asker, input) => {
      const { POST } = await import("@/app/api/error-check/route.ts");
      const { body } = input as { body: unknown };
      return POST(
        new Request("http://localhost:3000/api/error-check", {
          method: "POST",
          body: JSON.stringify(body),
        }),
      ).catch(() => "threw");
    },
    saysYes: (answer) => answer === "threw",
  }),

  "POST /api/jobs/deliver": scheduled,
  "POST /api/jobs/sweep": scheduled,

  "/unsubscribe/[token]/actions.turnOffEmails": byEmailLink("input"),
  "/unsubscribe/[token]/actions.turnEmailsBackOn": byEmailLink("input"),
  "POST /unsubscribe/[token]/one-click": byEmailLink("param"),
  "GET /unsubscribe/[token]/one-click": {
    who: "no sign-in",
    input: () => ({ params: { token: "made-up" } }),
    allowed: ["signed-out"],
  },

  // Better Auth's own sign-in, sign-out and account pages.
  "GET /api/auth/[...all]": {
    who: "no sign-in",
    input: () => ({ params: { all: "ok" } }),
    allowed: ["signed-out"],
  },
  "POST /api/auth/[...all]": {
    who: "no sign-in",
    input: () => ({ params: { all: "sign-out" }, body: {} }),
    allowed: ["signed-out"],
  },
  "GET /session-ended": { who: "no sign-in", allowed: ["signed-out"] },
  "GET /health": { who: "no sign-in", allowed: ["signed-out"] },
  "GET /api/version": { who: "no sign-in", allowed: ["signed-out"] },
  "GET /icons/[name]": {
    who: "no sign-in",
    input: () => ({ params: { name: "any-192.png" } }),
    allowed: ["signed-out"],
  },
  "GET /api/email-state": { who: "no sign-in", allowed: ["signed-out"] },
  "GET /api/google-sign-in": { who: "no sign-in", allowed: ["signed-out"] },
  "GET /blog-public/feed.xml": { who: "no sign-in", allowed: ["signed-out"] },
  "GET /blog-public/posts.json": { who: "no sign-in", allowed: ["signed-out"] },
  "GET /blog-public/media/[name]": {
    who: "no sign-in",
    given: async (w) => {
      const { publicImageKey } = await import("@/server/blog/public-files.ts");
      w.r2.put(
        publicImageKey("0123456789abcdef0123456789abcdef.webp"),
        new Uint8Array(1),
      );
    },
    input: () => ({
      params: { name: "0123456789abcdef0123456789abcdef.webp" },
    }),
    allowed: ["signed-out"],
  },
  "GET /design/[[...path]]": {
    who: "whoever has the design file's password; no sign-in",
    input: () => ({
      headers: { authorization: `Basic ${btoa("client:made-up")}` },
    }),
    allowed: ["signed-out"],
    refused: [
      {
        as: "admin",
        input: () => ({
          headers: { authorization: `Basic ${btoa("client:wrong")}` },
        }),
      },
    ],
  },
  "GET /test/whoami": {
    who: "anyone on a test server, and nobody in the live app",
    input: () => ({}),
    call: async (_w, _asker, input) => {
      const { GET } = await import("@/app/test/whoami/route.ts");
      process.env.APP_TEST_PAGES = (input as { on?: true }).on ? "1" : "";
      try {
        return await GET();
      } finally {
        delete process.env.APP_TEST_PAGES;
      }
    },
    allowed: [{ as: "signed-out", input: () => ({ on: true }) }],
    refused: ["signed-out", "admin"],
    saysYes: (answer) => status(answer) === 200,
  },
} satisfies Area;

function about(person: "plain" | "other" | "admin") {
  return (w: World) => ({ memberId: w.people[person] });
}
