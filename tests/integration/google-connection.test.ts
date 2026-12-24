import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { connectGoogleAccount } from "@/server/actions/google-connection.ts";
import {
  admins,
  auditLog,
  chapterSettings,
  members,
  outbox,
} from "@/server/db/schema.ts";
import { googleRequest } from "@/server/google/client.ts";
import {
  consentUrl,
  expectedAddress,
  finishConnect,
  GOOGLE_ACCOUNTS,
} from "@/server/google/connect.ts";
import { letsHQ, permissionName } from "@/lib/google-permissions.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { countWaiting, loadGoogleStatus } from "@/server/google/status.ts";
import {
  getGoogleConnection,
  markGoogleConnectionBroken,
  readRefreshToken,
} from "@/server/google/tokens.ts";
import { googleWarning } from "@/server/google/warning.ts";
import { readSystemPage } from "@/server/system-page.ts";
import { createTestDb } from "../support/db.ts";
import oneUnticked from "../../server/mocks/answers/google-sign-in/token-one-permission-unticked.json";

// The Google connection screen's server side: saving an account after
// an admin signs in as it, who may, what's waiting, and what the warning says.

const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-secret",
};
const SENDING = "notifications@example.test";
const TOKEN = "1//0g-secret-refresh-token";

let t: Awaited<ReturnType<typeof createTestDb>>;
let admin: { memberId: string };
let plain: { memberId: string };
beforeEach(async () => {
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", env.GOOGLE_TOKEN_ENCRYPTION_KEY);
  t = await createTestDb();
  const [a, p] = await t.db
    .insert(members)
    .values([
      { firstName: "Priya", lastName: "Raman" },
      { firstName: "Sam", lastName: "Lee" },
    ])
    .returning();
  await t.db.insert(admins).values({ memberId: a.id });
  // The accounts' addresses are the chapter's settings, never in the code.
  await t.db.insert(chapterSettings).values([
    { name: "sendingEmail", value: SENDING },
    { name: "calendarEmail", value: "calendar@example.test" },
  ]);
  admin = { memberId: a.id };
  plain = { memberId: p.id };
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await t.close();
});

const connect = (actor: { memberId: string }) =>
  connectGoogleAccount(t.db, actor, {
    account: "sending",
    email: SENDING,
    refreshToken: TOKEN,
    scopes: ["https://www.googleapis.com/auth/gmail.send"],
  });

async function queueWaiting(account: string, n: number, doneAt?: Date) {
  for (let i = 0; i < n; i++)
    await t.db.insert(outbox).values({
      key: `w-${account}-${i}-${doneAt ? "done" : "open"}`,
      kind: "email",
      payload: {},
      lastError: `HQ's ${account} Google account needs connecting.`,
      doneAt,
    });
}

it("refuses a member without the permission and saves nothing", async () => {
  expect(await connect(plain)).toEqual({ ok: false, error: "forbidden" });
  expect(await getGoogleConnection(t.db, "sending")).toBeNull();
  expect(await t.db.select().from(auditLog)).toHaveLength(0);
});

it("saves the token for an admin, with who connected it and one audit entry that has no address or token", async () => {
  expect(await connect(admin)).toMatchObject({ ok: true });
  expect(await getGoogleConnection(t.db, "sending")).toMatchObject({
    email: SENDING,
    status: "connected",
    connectedBy: admin.memberId,
  });
  expect((await readRefreshToken(t.db, "sending"))?.refreshToken).toBe(TOKEN);
  const entries = await t.db.select().from(auditLog);
  expect(entries).toHaveLength(1);
  expect(JSON.stringify(entries[0])).not.toContain(TOKEN);
  expect(JSON.stringify(entries[0])).not.toContain(SENDING);
  expect(entries[0]).toMatchObject({
    action: "google-connection.connect",
    recordType: "google-account",
    recordName: "Sending account",
  });
});

it("counts only pending work waiting on that account, and reports it when it's reconnected", async () => {
  await connect(admin);
  await markGoogleConnectionBroken(
    t.db,
    "sending",
    (await readRefreshToken(t.db, "sending"))!.stored,
  );
  await queueWaiting("sending", 3);
  await queueWaiting("sending", 2, new Date());
  await queueWaiting("calendar", 4);

  expect(await countWaiting(t.db, "sending")).toBe(3);
  expect(await countWaiting(t.db, "calendar")).toBe(4);
  const status = await loadGoogleStatus(t.db);
  expect(status.sending).toMatchObject({
    state: "broken",
    address: SENDING,
    waiting: 3,
    connectedBy: "Priya Raman",
  });
  expect(status.calendar).toMatchObject({ state: "never", waiting: 0 });

  const again = await connect(admin);
  expect(again).toMatchObject({ ok: true, data: { waiting: 3 } });
  expect((await loadGoogleStatus(t.db)).sending.state).toBe("connected");
});

it("words the warning for one broken account, both, or none", () => {
  const ok = { state: "connected", waiting: 0 } as const;
  expect(
    googleWarning({
      sending: { state: "broken", waiting: 37 },
      calendar: ok,
      files: ok,
    }),
  ).toEqual({
    lead: "HQ can't send email.",
    text: "Google ended its access to the sending account. 37 emails are waiting.",
  });
  expect(
    googleWarning({
      sending: ok,
      calendar: { state: "broken", waiting: 1 },
      files: ok,
    }),
  ).toEqual({
    lead: "HQ can't update calendars.",
    text: "Google ended its access to the calendar account. 1 change is waiting.",
  });
  expect(
    googleWarning({
      sending: { state: "broken", waiting: 0 },
      calendar: { state: "broken", waiting: 0 },
      files: ok,
    })?.lead,
  ).toBe("HQ lost its Google connection.");
  expect(googleWarning({ sending: ok, calendar: ok, files: ok })).toBeNull();
});

it("asks Google for the account's own permissions, as a hint of who to sign in as", async () => {
  const url = new URL(
    consentUrl(
      {
        state: "n",
        redirectUri: "https://app.example/api/google/callback",
        account: "calendar",
        address: "calendar@example.test",
      },
      env,
    ),
  );
  expect(url.origin + url.pathname).toBe(
    "https://accounts.google.com/o/oauth2/v2/auth",
  );
  expect(url.searchParams.get("client_id")).toBe("internal-client");
  expect(url.searchParams.get("login_hint")).toBe("calendar@example.test");
  expect(url.searchParams.get("access_type")).toBe("offline");
  expect(url.searchParams.get("scope")?.split(" ")).toEqual([
    "openid",
    "email",
    "https://www.googleapis.com/auth/calendar.app.created",
    "https://www.googleapis.com/auth/calendar.acls",
    "https://www.googleapis.com/auth/calendar.events.readonly",
  ]);
  expect(await expectedAddress(t.db, "sending")).toBe(SENDING);
  await t.db.delete(chapterSettings);
  expect(await expectedAddress(t.db, "sending")).toBeNull();
});

function idToken(email: string) {
  const part = (o: object) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ email })}.`;
}
function googleReplying(email: string, extra: object = {}) {
  const calls: string[] = [];
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(String(url));
    if (String(url).endsWith("/revoke")) return new Response("{}");
    void init;
    return Response.json({
      access_token: "access",
      refresh_token: TOKEN,
      id_token: idToken(email),
      scope: [
        "openid",
        "email",
        "https://www.googleapis.com/auth/gmail.send",
        "https://www.googleapis.com/auth/gmail.readonly",
      ].join(" "),
      ...extra,
    });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const finish = (google: { fetch: typeof globalThis.fetch }) =>
  finishConnect(
    t.db,
    {
      code: "c",
      redirectUri: "https://app.example/api/google/callback",
      account: "sending",
      address: SENDING,
    },
    { fetch: google.fetch, env },
  );

it("accepts the right account whatever its letter case, and refuses another one without keeping its token", async () => {
  expect(
    await finish(googleReplying("Notifications@Example.test")),
  ).toMatchObject({ kind: "connected", refreshToken: TOKEN });

  const other = googleReplying("priya.raman@example.test");
  expect(await finish(other)).toEqual({
    kind: "wrong-account",
    signedInAs: "priya.raman@example.test",
  });
  // The token Google gave for the wrong account is given back.
  expect(other.calls.some((u) => u.endsWith("/revoke"))).toBe(true);
});

it("fails, saying nothing about why, when Google's answer lacks a refresh token or a readable id token", async () => {
  expect(
    await finish(googleReplying(SENDING, { refresh_token: undefined })),
  ).toEqual({ kind: "failed" });
  expect(
    await finish(googleReplying(SENDING, { id_token: "not-a-token" })),
  ).toEqual({ kind: "failed" });
  const down = { fetch: (async () => Response.error()) as typeof fetch };
  expect(await finish(down)).toEqual({ kind: "failed" });
});

it("names the permission whose box was left unticked, and the screen has words for every one", async () => {
  const [, READ] = GOOGLE_ACCOUNTS.sending.scopes;
  expect(
    await finish(googleReplying(SENDING, { scope: oneUnticked.scope })),
  ).toEqual({ kind: "missing-permission", missing: [READ] });
  expect(
    await finish(googleReplying(SENDING, { scope: "openid email" })),
  ).toEqual({
    kind: "missing-permission",
    missing: GOOGLE_ACCOUNTS.sending.scopes,
  });

  expect(letsHQ(GOOGLE_ACCOUNTS.sending.scopes.map(permissionName))).toBe(
    "send email and read bounces",
  );
  for (const { scopes } of Object.values(GOOGLE_ACCOUNTS)) {
    for (const scope of scopes) {
      expect(letsHQ([permissionName(scope)]), scope).not.toBe("");
    }
  }
});

it("refuses to save an account signed in as another address than the one set now, and keeps the newer connection", async () => {
  const save = (email: string, refreshToken: string) =>
    connectGoogleAccount(t.db, admin, {
      account: "sending",
      email,
      refreshToken,
      scopes: [],
    });
  const newer = "announcements@example.test";
  await t.db
    .update(chapterSettings)
    .set({ value: newer })
    .where(eq(chapterSettings.name, "sendingEmail"));
  expect(await save(newer, "1//newer")).toMatchObject({ ok: true });

  // A sign-in begun before the address changed, finishing after.
  expect(await save(SENDING, "1//older")).toMatchObject({
    ok: false,
    error: "invalid-input",
  });
  expect(await getGoogleConnection(t.db, "sending")).toMatchObject({
    email: newer,
  });
  expect((await readRefreshToken(t.db, "sending"))?.refreshToken).toBe(
    "1//newer",
  );
  expect(await t.db.select().from(auditLog)).toHaveLength(1);

  // With no address set, nothing can be connected.
  await t.db.delete(chapterSettings);
  expect(await save(newer, "1//none-set")).toMatchObject({ ok: false });
  expect(await save(newer.toUpperCase(), "1//none-set")).toMatchObject({
    ok: false,
  });
});

it("tells the System page how long work has waited on an account connected as another address", async () => {
  await connect(admin);
  await t.db
    .update(chapterSettings)
    .set({ value: "announcements@example.test" })
    .where(eq(chapterSettings.name, "sendingEmail"));
  await queueWaiting("sending", 2);
  const queuedAt = new Date("2027-02-09T03:00:00Z");
  await t.db.update(outbox).set({ createdAt: queuedAt });

  const { google } = await readSystemPage({
    db: t.db,
    env,
    fetch: async () => Response.error(),
  });
  expect(google).toMatchObject({
    read: true,
    accounts: { sending: { state: "wrong-account" } },
    waiting: { emails: 2, calendarChanges: 0, oldestAt: queuedAt },
  });
});

it("holds work Google refuses for want of a permission, reports it once, and lets it go when the account is connected again", async () => {
  await connect(admin);
  let granted = false;
  const reported: unknown[] = [];
  const deps = {
    env,
    errors: { captureException: (e: unknown) => void reported.push(e) },
    fetch: (async (url: string | URL | Request) => {
      if (String(url).includes("/token"))
        return Response.json({ access_token: "access" });
      return granted
        ? Response.json({})
        : Response.json(
            {
              error: {
                code: 403,
                errors: [{ reason: "insufficientPermissions" }],
              },
            },
            { status: 403 },
          );
    }) as typeof fetch,
  };
  await t.db
    .insert(outbox)
    .values({ key: "one", kind: "read", payload: {}, attempts: 0 });
  const deliver = () =>
    processOutbox(t.db, {
      read: async () => {
        await googleRequest(
          {
            db: t.db,
            account: "sending",
            url: "https://gmail.googleapis.com/gmail/v1/users/me/messages",
            schema: z.object({}),
          },
          deps,
        );
      },
    });
  const sending = async () => (await loadGoogleStatus(t.db)).sending;

  expect(await deliver()).toMatchObject({ processed: 0, failed: 0 });
  await deliver();
  expect(reported).toHaveLength(1);
  const [row] = await t.db.select().from(outbox);
  expect(row).toMatchObject({ attempts: 0, doneAt: null });
  expect(await sending()).toMatchObject({
    state: "connected",
    missingAccess: true,
    waiting: 1,
  });

  const scopes = GOOGLE_ACCOUNTS.sending.scopes;
  expect(
    await connectGoogleAccount(t.db, admin, {
      account: "sending",
      email: SENDING,
      refreshToken: TOKEN,
      scopes,
    }),
  ).toMatchObject({ ok: true, data: { waiting: 1 } });
  expect(await sending()).toMatchObject({ missingAccess: false, waiting: 1 });
  granted = true;
  expect(await deliver()).toMatchObject({ processed: 1 });
  expect(await sending()).toMatchObject({ missingAccess: false, waiting: 0 });
});
