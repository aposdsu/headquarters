import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { createAuth } from "@/server/auth.ts";
import {
  accounts,
  members,
  outbox,
  sessions,
  twoFactors,
} from "@/server/db/schema.ts";
import { TWO_STEP_CODE_KIND } from "@/server/email/two-step-code.ts";
import { saveTwoStepSettings } from "@/server/two-step.ts";
import { createTestDb } from "../support/db.ts";

// Members' two-step sign-in through Better Auth's endpoints, as the browser
// calls them.

const BASE = "http://localhost:3000";
let t: Awaited<ReturnType<typeof createTestDb>>;
let auth: ReturnType<typeof createAuth>;

beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = BASE;
  t = await createTestDb();
  auth = createAuth(t.db);
});
afterAll(() => t.close());

let ip = 0;
const post = (path: string, body: unknown, cookie = "") =>
  auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE,
        "x-forwarded-for": `198.51.100.${++ip}`,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );

const cookiesFrom = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; ");

it("keeps emailed codes for a member who set up with only those, after the kinds change", async () => {
  const email = "emailed@example.test";
  const password = "a-member-password";
  const { id } = await createAccount(t.db, {
    email,
    password,
    name: "Ana Ruiz",
  });
  await t.db
    .insert(members)
    .values({ firstName: "Ana", lastName: "Ruiz", accountId: id });
  // Set up with emailed codes only: on, with no authenticator app.
  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(accounts.id, id));

  // The system admin now allows only authenticator apps.
  await saveTwoStepSettings(t.db, {
    everyone: "required",
    admins: "required",
    app: true,
    email: false,
  });
  const signIn = await post("/sign-in/email", { email, password });
  expect(await signIn.json()).toMatchObject({ twoFactorRedirect: true });
  const waiting = cookiesFrom(signIn);
  expect((await post("/two-factor/send-otp", {}, waiting)).status).toBe(200);

  // A member with nothing set up gets no emailed codes while they aren't allowed.
  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: false })
    .where(eq(accounts.id, id));
  const session = cookiesFrom(
    await post("/sign-in/email", { email, password }),
  );
  expect((await post("/two-factor/send-otp", {}, session)).status).toBe(404);
});

it("offers no emailed codes for a day after an officer changed the email, to someone with an authenticator app", async () => {
  const email = "both@example.test";
  const password = "a-member-password";
  const { id } = await createAccount(t.db, {
    email,
    password,
    name: "Bo Diaz",
  });
  await t.db
    .insert(members)
    .values({ firstName: "Bo", lastName: "Diaz", accountId: id });
  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(accounts.id, id));
  await t.db.insert(twoFactors).values({
    id: "bo",
    userId: id,
    secret: "made-up",
    backupCodes: "made-up",
  });
  await saveTwoStepSettings(t.db, {
    everyone: "required",
    admins: "required",
    app: true,
    email: true,
  });
  const changedAgo = (hours: number) =>
    t.db
      .update(accounts)
      .set({
        emailChangedByOfficerAt: new Date(Date.now() - hours * 60 * 60 * 1000),
      })
      .where(eq(accounts.id, id));
  const codeStep = async () => {
    const waiting = cookiesFrom(
      await post("/sign-in/email", { email, password }),
    );
    const offered = await auth.handler(
      new Request(`${BASE}/api/auth/two-step/challenge`, {
        headers: { cookie: waiting },
      }),
    );
    const {
      app,
      backup,
      email: byEmail,
    } = (await offered.json()) as {
      app: boolean;
      backup: boolean;
      email: boolean;
    };
    return {
      app,
      backup,
      byEmail,
      send: (await post("/two-factor/send-otp", {}, waiting)).status,
      verify: (
        await post("/two-factor/verify-otp", { code: "000000" }, waiting)
      ).status,
    };
  };

  await changedAgo(1);
  expect(await codeStep()).toEqual({
    app: true,
    // Theirs are made up here, so none of them would work.
    backup: false,
    byEmail: false,
    send: 404,
    verify: 404,
  });
  await changedAgo(25);
  expect(await codeStep()).toMatchObject({ byEmail: true, send: 200 });

  // With only emailed codes, it's their one way in.
  await changedAgo(1);
  await t.db.delete(twoFactors).where(eq(twoFactors.userId, id));
  expect(await codeStep()).toMatchObject({
    app: false,
    byEmail: true,
    send: 200,
  });
});

it("keeps a member's other devices signed in when they sign in where an ended session is left", async () => {
  const email = "cam@example.test";
  const password = "a-member-password";
  const { id } = await createAccount(t.db, {
    email,
    password,
    name: "Cam Ong",
  });
  await t.db
    .insert(members)
    .values({ firstName: "Cam", lastName: "Ong", accountId: id });
  await saveTwoStepSettings(t.db, {
    everyone: "optional",
    admins: "optional",
    app: true,
    email: true,
  });
  const theirs = () =>
    t.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, id));
  // Before two-step sign-in was on, then signed out from somewhere else.
  const leftOver = cookiesFrom(
    await post("/sign-in/email", { email, password }),
  );
  await t.db.delete(sessions).where(eq(sessions.userId, id));
  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(accounts.id, id));
  const signIn = async (alsoHeld = "") => {
    const waiting = cookiesFrom(
      await post("/sign-in/email", { email, password }),
    );
    const held = [alsoHeld, waiting].filter(Boolean).join("; ");
    // Only this sign-in's code is left to read.
    await t.db.delete(outbox);
    expect((await post("/two-factor/send-otp", {}, held)).status).toBe(200);
    const [sent] = await t.db
      .select()
      .from(outbox)
      .where(eq(outbox.kind, TWO_STEP_CODE_KIND));
    const { code } = sent!.payload as { code: string };
    expect((await post("/two-factor/verify-otp", { code }, held)).status).toBe(
      200,
    );
  };

  await signIn();
  const [phone] = await theirs();
  await signIn(leftOver);

  const now = (await theirs()).map((s) => s.id);
  expect(now).toHaveLength(2);
  expect(now).toContain(phone!.id);
});
