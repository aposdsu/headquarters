import { createHash } from "node:crypto";
import { now } from "../../../server/clock.ts";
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
/** A system page that isn't there for this person throws Next's 404. */
const notFoundAnswer = (error: unknown) => {
  if ((error as { digest?: string }).digest === "NEXT_HTTP_ERROR_FALLBACK;404")
    return { error: "not-found" };
  throw error;
};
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

/** What the mocks' pages do: `sent` is the form. */
const mocksPage = (
  name:
    | keyof typeof import("@/app/test/mocks/actions.ts")
    | "decide"
    | "GET"
    | "HEAD"
    | "PUT"
    | "picker"
    | "picker script",
  sent: Record<string, string> = {},
): Line => ({
  who: "anyone on the dev site or a computer with mocks, and nobody in the live app",
  input: () => ({}),
  call: async (_w, _asker, input) => {
    const { mockSettings } = await import("@/server/mocks/settings.ts");
    const { loadMocks } = await import("@/server/mocks/load.ts");
    const actions = await import("@/app/test/mocks/actions.ts");
    const settings = (input as { on?: true }).on
      ? { ...mockSettings(), APP_STAND_IN: "1", APP_MOCKS: "1" }
      : {};
    const before = { ...process.env };
    Object.assign(process.env, settings);
    const form = new FormData();
    for (const [field, value] of Object.entries(sent)) form.set(field, value);
    try {
      if (name === "decide") {
        const { POST } =
          await import("@/app/test/mocks/google/decide/route.ts");
        const answer = await POST(
          new Request("http://localhost/test/mocks/google/decide", {
            method: "POST",
            body: form,
          }),
        );
        return answer.status !== 404;
      }
      if (name === "GET" || name === "HEAD" || name === "PUT") {
        const route =
          await import("@/app/test/mocks/outside/[...path]/route.ts");
        const answer = await route[name](
          new Request(
            "http://localhost/test/mocks/outside/made-up-for-the-mocks-account.r2.cloudflarestorage.com/made-up-files/photo.png",
            { method: name },
          ),
        );
        // The storage asks for a signature, so they were let in.
        return answer.status === 401;
      }
      if (name === "picker" || name === "picker script") {
        const route = await import("@/app/test/mocks/picker/route.ts");
        const answer =
          name === "picker"
            ? await route.POST(
                new Request("http://localhost/test/mocks/picker", {
                  method: "POST",
                  body: JSON.stringify(sent),
                }),
              )
            : await route.GET();
        return answer.status !== 404;
      }
      await actions[name](form);
      return true;
    } catch (error) {
      const { digest = "", message } = error as Error & { digest?: string };
      // It looked for the email, device or guest, so they were let in.
      if (
        /^(There's no such (email|event|calendar|member|device|file)|They aren't a guest of such an event)\.$/.test(
          message,
        )
      )
        return true;
      if (digest === "NEXT_HTTP_ERROR_FALLBACK;404") return false;
      throw error;
    } finally {
      await (await loadMocks())?.settled();
      for (const key of Object.keys(settings)) {
        if (before[key] === undefined) delete process.env[key];
        else process.env[key] = before[key];
      }
    }
  },
  allowed: [{ as: "signed-out", input: () => ({ on: true }) }],
  refused: ["signed-out", "admin"],
  saysYes: (answer) => answer === true,
});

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

/** The system admin the visit is, as the test's mock of it says, and another. */
const ASKING_SYSTEM_ADMIN = "who-may-system-admin";
const ASKING_SESSION = "who-may-system-admin-session";
const OTHER_SYSTEM_ADMIN = "who-may-other-system-admin";
const systemAdmins = (w: World) =>
  w.db.insert(w.tables.systemAdmins).values(
    [ASKING_SYSTEM_ADMIN, OTHER_SYSTEM_ADMIN].map((id) => ({
      id,
      name: `${id}@example.test`,
      email: `${id}@example.test`,
      twoFactorEnabled: true,
    })),
  );
const okAnswer = (answer: unknown) =>
  (answer as { ok?: boolean } | null)?.ok === true;

/** The asking system admin's session, as Better Auth keeps it. */
const askingSession = (w: World) => {
  const at = now();
  return w.db.insert(w.tables.systemAdminSessions).values({
    id: ASKING_SESSION,
    token: "who-may-system-admin-token",
    userId: ASKING_SYSTEM_ADMIN,
    createdAt: at,
    updatedAt: at,
    expiresAt: new Date(at.getTime() + 60 * 60 * 1000),
  });
};

/** Confirm your identity, done in the asking session a moment ago. */
const confirmed = (w: World) =>
  w.db.insert(w.tables.systemAdminVerifications).values({
    id: "who-may-confirmed",
    identifier: `confirmed-it-is-you-${ASKING_SESSION}`,
    value: ASKING_SYSTEM_ADMIN,
    expiresAt: new Date(now().getTime() + 15 * 60 * 1000),
  });

/**
 * Adding a system admin or changing another one's sign-in: only after Confirm
 * it's you in this session, so the system admin without it is refused too.
 */
const afterConfirmItsYou = (
  input: (w: World) => unknown,
  given: (w: World) => Promise<unknown> = systemAdmins,
) =>
  systemAdmin(input, {
    who: "System admin, after Confirm your identity",
    given,
    allowed: [{ as: "system-admin", given: confirmed }],
    refused: ["system-admin", "admin", "plain", "signed-out"],
    saysYes: okAnswer,
  });

/** Let in to their own sign-in: anything but being told they're signed out. */
const letInToOwn = (answer: unknown) =>
  (answer as { error?: string } | null)?.error !== "signed-out";
const ownSignIn = (input: (w: World) => unknown) =>
  systemAdmin(input, {
    who: "System admin, their own login",
    given: systemAdmins,
    saysYes: letInToOwn,
  });

/** A new system admin's link, as the System admins page gives it. */
const SETUP_TOKEN = "who-may-setup-token";
const setUpLink: Line = {
  who: "whoever has the link a system admin passed on; no sign-in",
  given: (w) =>
    w.db.insert(w.tables.systemAdmins).values({
      id: "who-may-new-system-admin",
      name: "new-system-admin@example.test",
      email: "new-system-admin@example.test",
      setupLinkHash: createHash("sha256").update(SETUP_TOKEN).digest("hex"),
      setupLinkExpiresAt: new Date(now().getTime() + 24 * 60 * 60 * 1000),
    }),
  input: () => SETUP_TOKEN,
  call: async (_w, _asker, token) => {
    const { setUp } = await import("@/app/system/set-up/[token]/actions.ts");
    return setUp(token as string, {
      firstName: "Jamie",
      lastName: "Ross",
      password: "a-long-made-up-password",
    });
  },
  allowed: ["signed-out"],
  refused: [{ as: "plain", input: () => `${SETUP_TOKEN}x` }],
  saysYes: okAnswer,
};

/** The link sent to a system admin's new address. */
const NEW_EMAIL_TOKEN = "who-may-new-email-token-0123456789";
const newEmailLink: Line = {
  who: "whoever has the link sent to a new address; no sign-in",
  given: (w) =>
    w.db.insert(w.tables.systemAdmins).values({
      id: "who-may-moving-system-admin",
      name: "moving-system-admin@example.test",
      email: "moving-system-admin@example.test",
      pendingEmail: "moved-system-admin@example.test",
      pendingEmailHash: createHash("sha256")
        .update(NEW_EMAIL_TOKEN)
        .digest("hex"),
      pendingEmailExpiresAt: new Date(now().getTime() + 60 * 60 * 1000),
    }),
  input: () => NEW_EMAIL_TOKEN,
  call: async (_w, _asker, token) => {
    const { openNewEmailLink } =
      await import("@/app/system/new-email/[token]/actions.ts");
    return openNewEmailLink(token as string);
  },
  allowed: ["signed-out"],
  refused: [{ as: "plain", input: () => `${NEW_EMAIL_TOKEN}x` }],
  saysYes: okAnswer,
};

export default {
  "/system/admins/actions.makeAdmin": systemAdmin(about("plain")),
  "/system/system-admins/actions.add": afterConfirmItsYou(() => ({
    email: "new-system-admin@example.test",
  })),
  "/system/system-admins/actions.reset": afterConfirmItsYou(() => ({
    id: OTHER_SYSTEM_ADMIN,
  })),
  "/system/system-admins/actions.remove": afterConfirmItsYou(() => ({
    id: OTHER_SYSTEM_ADMIN,
  })),
  "/system/system-admins/actions.newLink": afterConfirmItsYou(
    () => ({ id: "who-may-new-system-admin" }),
    async (w) => {
      await systemAdmins(w);
      await w.db.insert(w.tables.systemAdmins).values({
        id: "who-may-new-system-admin",
        name: "new-system-admin@example.test",
        email: "new-system-admin@example.test",
      });
    },
  ),
  // A wrong code: still let in, since only a system admin is told it's wrong.
  "/system/system-admins/actions.confirm": systemAdmin(
    () => ({ code: "000000", kind: "app" }),
    {
      given: async (w) => {
        await systemAdmins(w);
        await askingSession(w);
      },
      saysYes: (answer) =>
        (answer as { error?: string } | null)?.error === "wrong",
    },
  ),
  "/system/account/actions.changePassword": ownSignIn(() => ({
    current: "not-the-password",
    password: "a-long-made-up-password",
  })),
  "/system/account/actions.startAgain": ownSignIn(() => ({
    password: "not-the-password",
  })),
  "/system/account/actions.finishAgain": ownSignIn(() => ({
    code: "000000",
  })),
  "/system/account/actions.newCodes": ownSignIn(() => ({
    password: "not-the-password",
    code: "000000",
  })),
  // Let in means getting as far as the Confirm your identity check, which a
  // system admin who hasn't confirmed is stopped by with "not-confirmed". That
  // is told apart from being signed out ("not-signed-in"), so a visit the
  // guard wrongly lets through is still seen as let in for everyone refused.
  "/system/account/actions.changeEmail": systemAdmin(
    () => ({ email: "my-new-address@example.test" }),
    {
      who: "System admin, after Confirm your identity",
      given: systemAdmins,
      allowed: [{ as: "system-admin", given: confirmed }, "system-admin"],
      refused: ["admin", "plain", "signed-out"],
      saysYes: (answer) => {
        const said = answer as { ok?: boolean; error?: string } | null;
        return said?.ok === true || said?.error === "not-confirmed";
      },
    },
  ),
  "/system/new-email/[token]/actions.openNewEmailLink": newEmailLink,
  "/system/set-up/[token]/actions.setUp": setUpLink,
  "/system/sign-in/remember-time-zone.rememberTimeZone": systemAdmin(
    () => "Pacific/Auckland",
    {
      given: systemAdmins,
      // It answers nothing, so what it saved says whether it was let in.
      call: async (w, _asker, input) => {
        const { rememberTimeZone } =
          await import("@/app/system/sign-in/remember-time-zone.ts");
        await rememberTimeZone(input as string);
        const rows = await w.db.select().from(w.tables.chapterSettings);
        return rows.some(
          (row) => row.name === "timeZone" && row.value === "Pacific/Auckland",
        );
      },
      saysYes: (answer) => answer === true,
    },
  ),
  "/system/your-name/actions.saveYourName": systemAdmin(
    () => ({ firstName: "Jamie", lastName: "Ross" }),
    { given: systemAdmins, saysYes: okAnswer },
  ),
  "/system/admins/actions.dropAdmin": systemAdmin(about("other"), {
    given: (w) =>
      w.db.insert(w.tables.admins).values({ memberId: w.people.other }),
  }),
  "/system/admins/actions.inviteAdmin": systemAdmin(() => ({
    firstName: "Jamie",
    lastName: "Ross",
    email: "invited-admin@example.test",
  })),
  "/system/admins/actions.resetTwoStep": systemAdmin(about("admin")),
  "/system/admins/actions.forceReset": systemAdmin(about("admin"), {
    // Only someone with a password can be made to choose a new one.
    given: (w) => {
      const userId = w.accountOf.get(w.people.admin)!;
      return w.db.insert(w.tables.signInMethods).values({
        id: "who-may-admin-password",
        userId,
        accountId: userId,
        providerId: "credential",
        password: "made-up-hash",
        createdAt: w.hours(-1),
        updatedAt: w.hours(-1),
      });
    },
  }),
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
  "/system/logs/actions.downloadLogs": systemAdmin(
    () => ({
      tab: "all",
      search: "",
      status: "",
      person: "",
      dates: "any",
      from: "",
      to: "",
      dir: "desc",
    }),
    {
      call: async (_w, _asker, input) => {
        const { downloadLogs } =
          await import("@/app/(app)/system/logs/actions.ts");
        return downloadLogs(input).catch(notFoundAnswer);
      },
      saysYes: (answer) => (answer as { ok?: boolean }).ok === true,
    },
  ),
  "/system/logs/actions.markErrorFixed": systemAdmin(
    () => "00000000-0000-4000-8000-000000000001",
    {
      call: async (_w, _asker, input) => {
        const { markErrorFixed } =
          await import("@/app/(app)/system/logs/actions.ts");
        return markErrorFixed(input as string).then(
          () => "done",
          notFoundAnswer,
        );
      },
      saysYes: (answer) => answer === "done",
    },
  ),
  "/system/files/actions.saveRowsPerPage": systemAdmin(() => 100, {
    // The setting belongs to a system admin, so there has to be one.
    given: systemAdmins,
    saysYes: (answer) => answer === true,
  }),
  "/system/files/actions.deleteFiles": systemAdmin(
    () => ({
      fileIds: [],
      keys: ["made-up"],
    }),
    { stopsLater: true },
  ),
  "/system/settings/actions.saveAlerts": systemAdmin(() => ({
    memberIds: [],
    email: "advisor@example.test",
  })),
  "/system/settings/actions.saveMessages": systemAdmin(() => ({
    mostPeople: 40,
    spaceGb: 5,
  })),
  "/system/settings/actions.saveNameAndLogoSettings": systemAdmin(() => ({
    appName: "Chapter App",
    color: "#1F2328",
  })),
  "/system/settings/actions.startNameAndLogoUpload": systemAdmin(() => 1000),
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
  "/system/services/actions.saveAccount": systemAdmin(() => ({
    service: "neon",
    account: "services@example.test",
    others: "",
  })),
  // A service with nothing to read, so the check asks no outside service.
  "POST /api/system-services": systemAdmin(
    () => ({ body: { service: "google-search-console" } }),
    {
      call: async (_w, _asker, input) => {
        const { POST } = await import("@/app/api/system-services/route.ts");
        const { body } = input as { body: unknown };
        return POST(
          new Request("http://localhost:3000/api/system-services", {
            method: "POST",
            headers: {
              origin: "http://localhost:3000",
              host: "localhost:3000",
            },
            body: JSON.stringify(body),
          }),
        );
      },
      saysYes: (answer) => (answer as Response).status === 200,
    },
  ),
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
  // The system admins' own Better Auth, apart from members'.
  "GET /api/system-auth/[...all]": {
    who: "no sign-in",
    input: () => ({ params: { all: "ok" } }),
    allowed: ["signed-out"],
  },
  "POST /api/system-auth/[...all]": {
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
  "/test/mocks/actions.setAnswer": mocksPage("setAnswer", {
    service: "gmail",
    answer: "refused",
  }),
  "/test/mocks/actions.putBack": mocksPage("putBack", {
    account: "sending",
  }),
  "/test/mocks/actions.bounceEmail": mocksPage("bounceEmail", {
    id: "made-up",
    why: "blocked",
  }),
  "/test/mocks/actions.deliverNow": mocksPage("deliverNow", { id: "made-up" }),
  "/test/mocks/actions.runDaily": mocksPage("runDaily"),
  "/test/mocks/actions.endAccess": mocksPage("endAccess", {
    project: "members",
    email: "made-up@example.test",
  }),
  "/test/mocks/actions.deleteCopy": mocksPage("deleteCopy", { id: "made-up" }),
  "/test/mocks/actions.answerAsGuest": mocksPage("answerAsGuest", {
    calendar: "made-up",
    event: "made-up",
    email: "made-up@example.test",
    answer: "declined",
  }),
  "/test/mocks/actions.changeCalendar": mocksPage("changeCalendar", {
    calendar: "made-up",
    change: "hide",
  }),
  "/test/mocks/actions.addToOthers": mocksPage("addToOthers", {
    calendar: "made-up",
    title: "Made-up event",
  }),
  "/test/mocks/actions.deleteFromOthers": mocksPage("deleteFromOthers", {
    calendar: "made-up",
    event: "made-up",
  }),
  "/test/mocks/actions.turnPushOn": mocksPage("turnPushOn", {
    email: "made-up@example.test",
    maker: "Apple",
  }),
  "/test/mocks/actions.changeDevice": mocksPage("changeDevice", {
    endpoint: "made-up",
    state: "off",
  }),
  "/test/mocks/actions.changeDriveFile": mocksPage("changeDriveFile", {
    id: "made-up",
    change: "trash",
  }),
  "GET /test/mocks/picker": mocksPage("picker script"),
  "POST /test/mocks/picker": mocksPage("picker", {
    what: "list",
    token: "made-up",
    lists: "DOCS",
  }),
  "GET /test/mocks/outside/[...path]": mocksPage("GET"),
  "HEAD /test/mocks/outside/[...path]": mocksPage("HEAD"),
  "PUT /test/mocks/outside/[...path]": mocksPage("PUT"),
  "POST /test/mocks/google/decide": mocksPage("decide", { decision: "cancel" }),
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
