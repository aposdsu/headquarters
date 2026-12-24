// HQ's own Google accounts, beside what their acceptance tests cover: approving
// one, the first look at a new token, work still held for one that works again,
// a database that fails, and what the live site says when it starts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { googleAccess, outbox } from "@/server/db/schema.ts";
import { reportGoogleAccounts } from "@/server/google/report-setup.ts";
import {
  accountProblem,
  GOOGLE_ACCOUNTS,
  googleAccount,
} from "@/server/google/accounts.ts";
import {
  approvalUrl,
  finishApproval,
  letsHQ,
  RETURN_ADDRESS,
} from "@/server/google/approval.ts";
import {
  GoogleConnectionBroken,
  googleRequest,
} from "@/server/google/client.ts";
import { tryNewAccess } from "@/server/google/ask-again.ts";
import { askForHeldWork, loadGoogleStatus } from "@/server/google/status.ts";
import {
  getGoogleConnection,
  readRefreshToken,
} from "@/server/google/tokens.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import googleWork from "@/server/jobs/work/google-calendars.ts";
import { uploadSetup } from "@/server/shared-files/uploads.ts";
import { noteStopped, stopsOf } from "@/server/stopped.ts";
import { readSystemPage } from "@/server/system-page.ts";
import oneUnticked from "../../server/mocks/answers/google-sign-in/token-one-permission-unticked.json";
import { createFakeQstash } from "../acceptance/fake-qstash.ts";
import { createTestDb } from "../support/db.ts";
import { accountSetting, setAccess } from "../support/google-accounts.ts";

const SENDING = "notifications@example.test";
const TOKEN = "1//0g-secret-refresh-token";
const CLIENT = {
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-secret",
};
const env = { ...CLIENT, ...accountSetting("sending", SENDING, TOKEN) };

let t: Awaited<ReturnType<typeof createTestDb>>;
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await t.close();
});

// ---- approving one ----------------------------------------------------------------

const idToken = (email: string) => {
  const part = (o: object) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ email })}.`;
};
const finish = (answer: object, status = 200, email = SENDING) => {
  const calls: { url: string; body: string }[] = [];
  const result = finishApproval(
    {
      account: "sending",
      address: SENDING,
      code: "code",
      clientId: "typed-client",
      clientSecret: "typed-secret",
    },
    {
      env: {},
      fetch: (async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), body: String(init?.body) });
        return Response.json(
          {
            access_token: "access",
            refresh_token: TOKEN,
            id_token: idToken(email),
            scope: ["openid", "email", ...GOOGLE_ACCOUNTS.sending.scopes].join(
              " ",
            ),
            ...answer,
          },
          { status },
        );
      }) as typeof fetch,
    },
  );
  return result.then((approval) => ({ approval, calls }));
};

it("asks Google for the account's own permissions and lasting access, as a hint of who to sign in as", () => {
  const url = new URL(
    approvalUrl(
      {
        account: "calendar",
        address: "calendar@example.test",
        clientId: "typed-client",
        state: "n",
      },
      {},
    ),
  );
  expect(url.origin + url.pathname).toBe(
    "https://accounts.google.com/o/oauth2/v2/auth",
  );
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    client_id: "typed-client",
    redirect_uri: RETURN_ADDRESS,
    login_hint: "calendar@example.test",
    access_type: "offline",
    prompt: "consent",
    state: "n",
    scope: `openid email ${GOOGLE_ACCOUNTS.calendar.scopes.join(" ")}`,
  });
});

it("gives the value for the setting to the right account, whatever its letter case, and nothing to another", async () => {
  const { approval, calls } = await finish(
    {},
    200,
    "Notifications@Example.test",
  );
  expect(approval).toMatchObject({
    kind: "approved",
    setting: "GOOGLE_SENDING_ACCOUNT",
    accessToken: "access",
  });
  const { value } = approval as { value: string };
  expect(
    await readRefreshToken(t.db, "sending", {
      ...CLIENT,
      GOOGLE_SENDING_ACCOUNT: value,
    }),
  ).toMatchObject({ refreshToken: TOKEN });
  expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toMatchObject(
    { client_secret: "typed-secret", redirect_uri: RETURN_ADDRESS },
  );

  const other = await finish({}, 200, "priya.raman@example.test");
  expect(other.approval).toEqual({
    kind: "wrong-account",
    signedInAs: "priya.raman@example.test",
  });
  // Giving access back would end what this account already gave HQ.
  expect(other.calls).toHaveLength(1);
});

it("asks for an hour's access with only the permissions named, and gives no value for a setting", async () => {
  const onlyNow = [GOOGLE_ACCOUNTS.calendar.scopes[0]!];
  const wanted = {
    account: "calendar",
    address: SENDING,
    clientId: "typed-client",
    onlyNow,
  } as const;
  const asked = new URL(approvalUrl({ ...wanted, state: "n" }, {}))
    .searchParams;
  expect(asked.get("access_type")).toBe("online");
  expect(asked.get("scope")).toBe(`openid email ${onlyNow[0]}`);
  const google = (async () =>
    Response.json({
      access_token: "access",
      id_token: idToken(SENDING),
      scope: `openid ${onlyNow[0]}`,
    })) as typeof fetch;
  expect(
    await finishApproval(
      { ...wanted, onlyNow, code: "code", clientSecret: "typed-secret" },
      { env: {}, fetch: google },
    ),
  ).toEqual({
    kind: "approved",
    setting: "GOOGLE_CALENDAR_ACCOUNT",
    value: "",
    accessToken: "access",
    scopes: ["openid", onlyNow[0]],
  });
});

it("names the permissions left unticked, in words for every one", async () => {
  const { scopes } = GOOGLE_ACCOUNTS.sending;
  expect((await finish({ scope: oneUnticked.scope })).approval).toEqual({
    kind: "missing-permission",
    missing: [scopes[1]],
  });
  expect((await finish({ scope: "openid email" })).approval).toEqual({
    kind: "missing-permission",
    missing: scopes,
  });
  expect(letsHQ(scopes)).toBe("send email and read bounces");
  for (const account of Object.values(GOOGLE_ACCOUNTS))
    for (const scope of account.scopes)
      expect(letsHQ([scope]), scope).not.toBe("");
});

it.each([
  ["no refresh token", { refresh_token: undefined }, 200, "failed"],
  ["an unreadable id token", { id_token: "not-a-token" }, 200, "failed"],
  ["a used code", { error: "invalid_grant" }, 400, "failed"],
  ["a wrong client", { error: "invalid_client" }, 401, "client-refused"],
])("keeps nothing after %s", async (_, answer, status, kind) => {
  expect((await finish(answer, status)).approval).toEqual({ kind });
});

// ---- the first look at a new token -------------------------------------------------

it("tries a token nobody has used when the System page opens, once, and says what Google answered", async () => {
  await setAccess(t.db, "sending", { brokenAt: new Date() }, env);
  const next = { ...env, ...accountSetting("sending", SENDING, "a-new-token") };
  let asked = 0;
  let ended = false;
  const google = (async (url: string | URL | Request) => {
    const { hostname } = new URL(url instanceof Request ? url.url : url);
    if (!hostname.endsWith(".googleapis.com")) return Response.error();
    if (!String(url).includes("/token")) return Response.json({});
    asked++;
    return ended
      ? Response.json({ error: "invalid_grant" }, { status: 400 })
      : Response.json({ access_token: "access" });
  }) as typeof fetch;
  const look = async (server: Record<string, string>) =>
    (await readSystemPage({ db: t.db, env: server, fetch: google })).google;

  expect(await look(env)).toMatchObject({
    accounts: { sending: { state: "broken" } },
  });
  expect(asked).toBe(0);
  for (let i = 0; i < 3; i++)
    expect(await look(next)).toMatchObject({
      accounts: { sending: { state: "connected" } },
    });
  expect(asked).toBe(1);

  ended = true;
  expect(
    await look({ ...env, ...accountSetting("sending", SENDING, "a-bad-one") }),
  ).toMatchObject({ accounts: { sending: { state: "broken" } } });
});

it("keeps nothing about a token Google didn't answer, so it's asked again", async () => {
  await noteStopped(t.db, "sending", "not-allowed");
  let asked = 0;
  let isDown = true;
  const google = (async (url: string | URL | Request) => {
    if (!String(url).includes("/token")) return Response.json({});
    asked++;
    if (isDown) throw new DOMException("Timed out.", "TimeoutError");
    return Response.json({ access_token: "access" });
  }) as typeof fetch;
  const open = () => tryNewAccess(t.db, { env, fetch: google });
  await open();
  await open();
  expect(asked).toBe(2);
  expect(await t.db.select().from(googleAccess)).toEqual([]);

  isDown = false;
  await open();
  await open();
  expect(asked).toBe(3);
  // What stopped the token before this one is over.
  expect(await stopsOf(t.db, ["sending"])).toEqual([]);
});

it("takes no made-up account on the live site, and says what to run", () => {
  const live = { ...CLIENT, VERCEL_ENV: "production" };
  for (const value of [
    `${SENDING}:1//0g-a-token`,
    "hq@chapter.example:made-up-for-the-mocks-sending-token",
  ]) {
    const set = { GOOGLE_SENDING_ACCOUNT: value };
    expect(googleAccount("sending", { ...live, ...set })).toBeNull();
    expect(accountProblem("sending", { ...live, ...set })).toContain(
      "GOOGLE_SENDING_ACCOUNT isn't a value the command gave",
    );
    expect(googleAccount("sending", { ...CLIENT, ...set })).not.toBeNull();
  }
  const real = { GOOGLE_SENDING_ACCOUNT: "hq@chapter.example:1//0g-a-token" };
  expect(googleAccount("sending", { ...live, ...real })).not.toBeNull();
});

// ---- work held for an account --------------------------------------------------------

/** Work that was held while the sending account couldn't be used. */
const hold = (key: string) =>
  t.db.insert(outbox).values({
    key,
    kind: "email",
    payload: {},
    lastError: new GoogleConnectionBroken("sending").message,
    createdAt: new Date("2027-02-09T03:00:00Z"),
  });

it("asks for a delivery of work still held for an account that works again, at most once an hour", async () => {
  await setAccess(t.db, "sending", {}, env);
  const qstash = createFakeQstash();
  const look = async () => {
    const status = await loadGoogleStatus(t.db, env);
    await askForHeldWork(t.db, status, qstash);
    return status.sending;
  };
  expect(await look()).toMatchObject({ waiting: 0 });
  expect(qstash.published).toHaveLength(0);

  await hold("one");
  await hold("two");
  for (let i = 0; i < 5; i++)
    expect(await look()).toMatchObject({ state: "connected", waiting: 2 });
  expect(qstash.published).toHaveLength(1);

  pinClock(new Date("2027-02-10T21:00:00Z"));
  await look();
  expect(qstash.published).toHaveLength(2);

  // The delivery carries out what noted the asking, too.
  const { failed } = await processOutbox(t.db, {
    ...googleWork.handlers,
    email: async () => {},
  });
  expect(failed).toBe(0);
  expect(await look()).toMatchObject({ waiting: 0 });
});

it("asks for no delivery while the account can't be used, or for work only the daily sweep still tries", async () => {
  await hold("one");
  const qstash = createFakeQstash();
  await setAccess(t.db, "sending", { brokenAt: new Date() }, env);
  await askForHeldWork(t.db, await loadGoogleStatus(t.db, env), qstash);
  await askForHeldWork(t.db, await loadGoogleStatus(t.db, CLIENT), qstash);
  await setAccess(t.db, "sending", {}, env);
  await t.db.update(outbox).set({ attempts: 5 });
  await askForHeldWork(t.db, await loadGoogleStatus(t.db, env), qstash);
  expect(qstash.published).toHaveLength(0);
});

it("throws when the database fails, and marks nothing as ended", async () => {
  await setAccess(t.db, "sending", {}, env);
  const asked = vi.fn();
  await t.client.query("alter table google_access rename to gone");
  for (const read of [
    () => loadGoogleStatus(t.db, env),
    () => readRefreshToken(t.db, "sending", env),
    () => getGoogleConnection(t.db, "sending", env),
  ])
    await expect(read()).rejects.toThrow();
  const failed = await googleRequest(
    {
      db: t.db,
      account: "sending",
      url: "https://gmail.googleapis.com/gmail/v1/users/me/messages",
      schema: z.object({}),
    },
    { fetch: asked as unknown as typeof fetch, env },
  ).catch((e: unknown) => e);
  expect(failed).toBeInstanceOf(Error);
  expect(failed).not.toBeInstanceOf(GoogleConnectionBroken);
  expect(asked).not.toHaveBeenCalled();

  await t.client.query("alter table gone rename to google_access");
  expect(await t.db.select().from(googleAccess)).toMatchObject([
    { brokenAt: null },
  ]);
});

it("tells uploads that were never set up from ones Google ended", async () => {
  for (const [name, value] of Object.entries(CLIENT)) vi.stubEnv(name, value);
  expect(await uploadSetup(t.db)).toEqual({
    state: "not-connected",
    ended: false,
  });
  const files = accountSetting("files", "files@example.test");
  for (const [name, value] of Object.entries(files)) vi.stubEnv(name, value);
  expect(await uploadSetup(t.db)).toEqual({
    state: "no-folder",
    address: "files@example.test",
  });
  await setAccess(t.db, "files", { brokenAt: new Date() }, process.env);
  expect(await uploadSetup(t.db)).toEqual({
    state: "not-connected",
    ended: true,
  });
});

// ---- when the live site starts --------------------------------------------------------

it("starts without the accounts, logs each one that's missing, and reports only a malformed one, with no value", () => {
  const captureException = vi.fn();
  reportGoogleAccounts({ ...env, GOOGLE_CALENDAR_ACCOUNT: "only-a-token" }, {
    captureException,
  } as unknown as Parameters<typeof reportGoogleAccounts>[1]);
  expect(logged).toHaveBeenCalledTimes(2);
  expect(captureException).toHaveBeenCalledTimes(1);
  const { message } = captureException.mock.calls[0]![0] as Error;
  expect(message).toContain("GOOGLE_CALENDAR_ACCOUNT");
  expect(message).toContain("pnpm google-account calendar");
  const all = [message, ...logged.mock.calls.flat().map(String)].join(" ");
  for (const value of ["only-a-token", TOKEN, SENDING])
    expect(all).not.toContain(value);
});
