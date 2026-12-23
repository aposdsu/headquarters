// Acceptance tests for error tracking and recordings with PostHog.
// There is no screen, so these are Vitest integration tests (PGlite),
// with a fake PostHog client at the edge HQ doesn't own.
//
// Public surface these tests build to (nothing else is assumed):
//
//   lib/posthog.ts  (pure, no I/O)
//     posthogBrowserConfig(env, member): BrowserConfig | null
//       env    { VERCEL_ENV?, NEXT_PUBLIC_POSTHOG_KEY?, NEXT_PUBLIC_POSTHOG_HOST? }
//       member { recordVisits: boolean } for a signed-in member, null if nobody is
//       -> null unless VERCEL_ENV === "production", the key is set, and a member
//          is signed in. Otherwise { apiKey, apiHost, options } where options
//          are posthog-js init options: ip: false, person_profiles:
//          "identified_only", capture_exceptions: true,
//          disable_session_recording: !member.recordVisits,
//          session_recording: { maskAllInputs: true, maskTextSelector: "*" }.
//     startBrowserPostHog({ config, ready, load }): Promise<void>
//       waits for `ready` (a promise: the page is ready), only then calls
//       `load()` (resolves to a posthog-js-like { init(key, options), identify? })
//       and init(config.apiKey, options): config.options, and the functions
//       that clean what's sent, which the server can't put in the config.
//       Never calls identify.
//     countVisits(on): void
//       whether anything but errors is sent: page views, taps, recordings.
//
//   server/recording.ts
//     getRecordVisits(db, accountId): Promise<boolean>   (true by default)
//     setRecordVisits(db, accountId, on: boolean): Promise<void>  (stored in the db)
//     posthogConfigForRequest({ headers, db, auth, env }): Promise<BrowserConfig | null>
//       decides from the session cookie + the stored setting only, never a path.
//
//   server/errors.ts
//     createOnRequestError({ client, env }) -> (error, request, context) => Promise<void>
//       reports through client.captureException(error, distinctId?, properties?)
//       only when env.VERCEL_ENV === "production"; sends no body, headers,
//       cookies, query string, or member identity. The one thing read from a
//       cookie is the visit's session id, from PostHog's own browser cookie
//       (ph_<NEXT_PUBLIC_POSTHOG_KEY>_posthog, URL-encoded JSON with
//       "$sesid": [lastActivityMs, sessionId, startMs]), sent as
//       properties.$session_id, which links the error to the recording. It's
//       left out unless the id is a UUID used in the last 30 minutes.
//     watchBackgroundFailures(client, emitter = process): reports
//       "unhandledRejection" and "uncaughtException" through the client.
//   instrumentation.ts exports register and onRequestError.
//
//   server/csp.ts
//     contentSecurityPolicy({ nonce? }): string
//   proxy.ts sets that header as `content-security-policy` on every page.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}
void root;

const KEY = "phc_testkey123";
const HOST = "https://us.i.posthog.com";
const LIVE = {
  VERCEL_ENV: "production",
  NEXT_PUBLIC_POSTHOG_KEY: KEY,
  NEXT_PUBLIC_POSTHOG_HOST: HOST,
};
const MEMBER = { recordVisits: true };

describe("Nothing loads outside the live build", () => {
  it.each(["development", "preview", undefined])(
    "Confirm a %s build gets no PostHog config, so posthog-js isn't loaded and nothing is sent",
    async (vercelEnv) => {
      const { posthogBrowserConfig } = await load("@root/lib/posthog.ts");
      const env = { ...LIVE, VERCEL_ENV: vercelEnv };
      expect(posthogBrowserConfig(env, MEMBER)).toBeNull();
    },
  );

  it("Confirm the error hook sends nothing in development, preview or CI", async () => {
    const { createOnRequestError } = await load("@root/server/errors.ts");
    for (const vercelEnv of ["development", "preview", undefined]) {
      const client = { captureException: vi.fn() };
      const handler = createOnRequestError({
        client,
        env: { VERCEL_ENV: vercelEnv },
      });
      await handler(new Error("boom"), REQUEST, CONTEXT);
      expect(client.captureException).not.toHaveBeenCalled();
    }
  });
});

describe("Signed-in member on the live build", () => {
  it("Confirm the config masks all text and inputs, keeps no IP addresses and records", async () => {
    const { posthogBrowserConfig } = await load("@root/lib/posthog.ts");
    const config = posthogBrowserConfig(LIVE, MEMBER);
    expect(config.apiKey).toBe(KEY);
    expect(config.apiHost).toBe(HOST);
    expect(config.options.ip).toBe(false);
    expect(config.options.disable_session_recording).toBe(false);
    expect(config.options.session_recording).toMatchObject({
      maskAllInputs: true,
      maskTextSelector: "*",
    });
    expect(config.options.person_profiles).toBe("identified_only");
  });

  it("Confirm posthog-js is loaded only after the page is ready, and no member is identified", async () => {
    const { posthogBrowserConfig, startBrowserPostHog } = await load(
      "@root/lib/posthog.ts",
    );
    const config = posthogBrowserConfig(LIVE, MEMBER);
    const posthog = { init: vi.fn(), identify: vi.fn() };
    const load_ = vi.fn(async () => posthog);
    let pageReady!: () => void;
    const ready = new Promise<void>((r) => (pageReady = r));

    const started = startBrowserPostHog({ config, ready, load: load_ });
    await new Promise((r) => setTimeout(r, 10));
    expect(load_).not.toHaveBeenCalled();

    pageReady();
    await started;
    expect(posthog.init).toHaveBeenCalledTimes(1);
    const [key, options] = posthog.init.mock.calls[0]!;
    expect(key).toBe(KEY);
    expect(options).toMatchObject(config.options);
    expect(posthog.identify).not.toHaveBeenCalled();
    expect(JSON.stringify(config)).not.toMatch(/@|distinct_id|bootstrap/);
  });
});

describe("What the browser sends", () => {
  /** What the library's own hook lets through, once HQ's options are on it. */
  async function sending(visits: boolean) {
    const posthogModule = await load("@root/lib/posthog.ts");
    const posthog = { init: vi.fn() };
    await posthogModule.startBrowserPostHog({
      config: posthogModule.posthogBrowserConfig(LIVE, {
        recordVisits: visits,
      }),
      ready: Promise.resolve(),
      load: async () => posthog,
    });
    posthogModule.countVisits(visits);
    const { before_send } = posthog.init.mock.calls[0]![1];
    return (event: string, properties: object = {}) =>
      before_send({ uuid: "u", event, properties });
  }

  it("Confirm what a member searched for and the ids in an address are never sent, in a page view or an error", async () => {
    const send = await sending(true);
    for (const event of ["$pageview", "$exception"]) {
      const sent = send(event, {
        $current_url:
          "https://hq.example.org/members/42?q=jordan%20member&token=secret-1",
        $pathname: "/members/42",
        title: "Jordan Member",
        $exception_list: [
          { value: "Failed: /members?q=jordan for jordan@example.org" },
        ],
      });
      expect(JSON.stringify(sent)).not.toMatch(/jordan|secret|42/i);
      expect(sent.properties.$pathname).toBe("/members/[id]");
    }
  });

  it("Confirm a member who turned recording off, or a page outside the signed-in ones, sends errors and no page views, taps or recordings", async () => {
    const send = await sending(false);
    for (const event of [
      "$pageview",
      "$pageleave",
      "$autocapture",
      "$rageclick",
      "$$heatmap",
      "$web_vitals",
      "$snapshot",
    ])
      expect(send(event), event).toBeNull();
    expect(send("$exception")).not.toBeNull();
  });

  it("Confirm the browser's log, request bodies, feature flags and where a visit came from are never sent", async () => {
    const { posthogBrowserConfig } = await load("@root/lib/posthog.ts");
    expect(posthogBrowserConfig(LIVE, MEMBER).options).toMatchObject({
      enable_recording_console_log: false,
      logs: { captureConsoleLogs: false },
      advanced_disable_feature_flags: true,
      save_referrer: false,
      save_campaign_params: false,
      session_recording: { recordHeaders: false, recordBody: false },
    });
  });
});

describe("Recording follows the session, never the address", () => {
  async function setup() {
    const { createTestDb } = await load("@root/tests/support/db.ts");
    const { createAuth } = await load("@root/server/auth.ts");
    const { createAccount } = await load("@root/server/accounts.ts");
    const t = await createTestDb();
    opened.push(t);
    const auth = createAuth(t.db);
    const { id } = await createAccount(t.db, {
      email: "pat@example.org",
      password: "a-long-enough-password-1",
      name: "Pat Member",
    });
    const res: Response = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          "x-forwarded-for": "203.0.113.35",
        },
        body: JSON.stringify({
          email: "pat@example.org",
          password: "a-long-enough-password-1",
        }),
      }),
    );
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    return { ...t, auth, id, cookie };
  }

  it("Confirm a member who turns Record my visits off is no longer recorded, while errors are still reported", async () => {
    const { posthogConfigForRequest } = await load("@root/server/recording.ts");
    const { setRecordMyVisits } = await load("@root/server/actions/privacy.ts");
    const { members, auditLog } = await load("@root/server/db/schema.ts");
    const { db, auth, id, cookie } = await setup();
    const [member] = await db
      .insert(members)
      .values({
        firstName: "Pat",
        lastName: "Member",
        email: "pat@example.org",
        accountId: id,
      })
      .returning();
    const actor = { memberId: member.id };
    const audits = async () => (await db.select().from(auditLog)).length;
    const options = async () =>
      (
        await posthogConfigForRequest({
          headers: new Headers({ cookie }),
          db,
          auth,
          env: LIVE,
        })
      ).options;
    expect((await options()).disable_session_recording).toBe(false);
    const before = await audits();

    expect(await setRecordMyVisits(db, actor, { on: false })).toMatchObject({
      ok: true,
    });
    expect(await options()).toMatchObject({
      disable_session_recording: true,
      capture_exceptions: true,
    });
    expect(await audits()).toBe(before + 1);

    expect(await setRecordMyVisits(db, null, { on: true })).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await setRecordMyVisits(db, actor, { on: "yes" })).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect((await options()).disable_session_recording).toBe(true);

    expect(await setRecordMyVisits(db, actor, { on: true })).toMatchObject({
      ok: true,
    });
    expect((await options()).disable_session_recording).toBe(false);
  });

  it("Confirm someone who isn't signed in gets no recording, on any page", async () => {
    const { posthogConfigForRequest } = await load("@root/server/recording.ts");
    const { db, auth } = await setup();
    for (const path of ["/", "/about", "/privacy", "/reset-password"]) {
      const headers = new Headers({ "x-invoke-path": path });
      expect(
        await posthogConfigForRequest({ headers, db, auth, env: LIVE }),
      ).toBeNull();
    }
  });

  it("Confirm a signed-in member is recorded on the page at `/` too", async () => {
    const { posthogConfigForRequest } = await load("@root/server/recording.ts");
    const { db, auth, cookie } = await setup();
    const headers = new Headers({ cookie, "x-invoke-path": "/" });
    const config = await posthogConfigForRequest({
      headers,
      db,
      auth,
      env: LIVE,
    });
    expect(config).not.toBeNull();
    expect(config.options.disable_session_recording).toBe(false);
  });
});

describe("A member who turned recording off", () => {
  it("Confirm recording is on by default and the setting is stored", async () => {
    const { getRecordVisits, setRecordVisits } = await load(
      "@root/server/recording.ts",
    );
    const { createTestDb } = await load("@root/tests/support/db.ts");
    const { createAccount } = await load("@root/server/accounts.ts");
    const t = await createTestDb();
    opened.push(t);
    const { id } = await createAccount(t.db, {
      email: "lee@example.org",
      password: "a-long-enough-password-1",
      name: "Lee Member",
    });
    expect(await getRecordVisits(t.db, id)).toBe(true);
    await setRecordVisits(t.db, id, false);
    expect(await getRecordVisits(t.db, id)).toBe(false);
    await setRecordVisits(t.db, id, true);
    expect(await getRecordVisits(t.db, id)).toBe(true);
  });

  it("Confirm their visits aren't recorded but the browser still reports errors", async () => {
    const { posthogBrowserConfig } = await load("@root/lib/posthog.ts");
    const config = posthogBrowserConfig(LIVE, { recordVisits: false });
    expect(config).not.toBeNull();
    expect(config.options.disable_session_recording).toBe(true);
    expect(config.options.capture_exceptions).toBe(true);
  });

  it("Confirm the stored setting is honoured when the config is made for a request", async () => {
    const { posthogConfigForRequest, setRecordVisits } = await load(
      "@root/server/recording.ts",
    );
    // Same set-up as above, repeated so each test stands alone.
    const { createTestDb } = await load("@root/tests/support/db.ts");
    const { createAuth } = await load("@root/server/auth.ts");
    const { createAccount } = await load("@root/server/accounts.ts");
    const t = await createTestDb();
    opened.push(t);
    const auth = createAuth(t.db);
    const { id } = await createAccount(t.db, {
      email: "sam@example.org",
      password: "a-long-enough-password-1",
      name: "Sam Member",
    });
    const res: Response = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          "x-forwarded-for": "203.0.113.36",
        },
        body: JSON.stringify({
          email: "sam@example.org",
          password: "a-long-enough-password-1",
        }),
      }),
    );
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    await setRecordVisits(t.db, id, false);
    const config = await posthogConfigForRequest({
      headers: new Headers({ cookie }),
      db: t.db,
      auth,
      env: LIVE,
    });
    expect(config.options.disable_session_recording).toBe(true);
    expect(config.options.capture_exceptions).toBe(true);
  });

  it("Confirm the server error hook reports errors whatever any member's setting", async () => {
    const { createOnRequestError } = await load("@root/server/errors.ts");
    const client = { captureException: vi.fn() };
    await createOnRequestError({ client, env: LIVE })(
      new Error("boom"),
      REQUEST,
      CONTEXT,
    );
    expect(client.captureException).toHaveBeenCalledTimes(1);
  });
});

const REQUEST = {
  path: "/members/42/edit?email=pat@example.org&token=secret-token-123",
  method: "POST",
  headers: {
    cookie: "better-auth.session_token=cookie-secret-456",
    authorization: "Bearer bearer-secret-789",
    "content-type": "application/x-www-form-urlencoded",
  },
};
const CONTEXT = {
  routerKind: "App Router",
  routePath: "/members/[id]/edit",
  routeType: "action",
  renderSource: "react-server-components",
  revalidateReason: undefined,
};

describe("Errors reach PostHog without personal data", () => {
  it.each(["render", "action", "route"])(
    "Confirm an error in a %s is sent once, with no cookies, headers, query string or form values",
    async (routeType) => {
      const { createOnRequestError } = await load("@root/server/errors.ts");
      const client = { captureException: vi.fn() };
      const error = new Error("Could not save the event");
      await createOnRequestError({ client, env: LIVE })(error, REQUEST, {
        ...CONTEXT,
        routeType,
      });
      expect(client.captureException).toHaveBeenCalledTimes(1);
      const [sent, ...rest] = client.captureException.mock.calls[0];
      expect(sent).toBe(error);
      const everything = JSON.stringify(rest);
      for (const secret of [
        "cookie-secret-456",
        "bearer-secret-789",
        "secret-token-123",
        "pat@example.org",
        "session_token",
      ]) {
        expect(everything).not.toContain(secret);
      }
      // The route pattern is useful and holds no ids.
      expect(everything).toContain("/members/[id]/edit");
    },
  );

  it("Confirm failures that no code catches are reported too", async () => {
    const { watchBackgroundFailures } = await load("@root/server/errors.ts");
    const { EventEmitter } = await import("node:events");
    const emitter = new EventEmitter();
    const client = { captureException: vi.fn() };
    watchBackgroundFailures(client, emitter);
    const a = new Error("late rejection");
    const b = new Error("thrown in a timer");
    emitter.emit("unhandledRejection", a);
    emitter.emit("uncaughtException", b);
    expect(client.captureException.mock.calls.map((c) => c[0])).toEqual([a, b]);
  });

  it("Confirm instrumentation.ts exports Next.js's onRequestError hook", async () => {
    const instrumentation = await load("@root/instrumentation.ts");
    expect(typeof instrumentation.onRequestError).toBe("function");
    expect(typeof instrumentation.register).toBe("function");
  });
});

describe("A server error is linked to the visit's recording", () => {
  const SESSION = "0192f3a4-5b6c-7d8e-9f10-112233445566";
  const DISTINCT = "distinct-id-of-this-browser";
  const MINUTE = 60_000;

  function phCookie(
    state: unknown = {
      distinct_id: DISTINCT,
      $sesid: [Date.now() - MINUTE, SESSION, Date.now() - 10 * MINUTE],
    },
    key = KEY,
  ) {
    return `ph_${key}_posthog=${encodeURIComponent(JSON.stringify(state))}`;
  }
  const used = (minutesAgo: number, id: unknown = SESSION) =>
    phCookie({
      distinct_id: DISTINCT,
      $sesid: [
        Date.now() - minutesAgo * MINUTE,
        id,
        Date.now() - (minutesAgo + 5) * MINUTE,
      ],
    });
  const OTHERS = "better-auth.session_token=cookie-secret-456; theme=dark";

  /** What the client is given for an error on a request with this cookie header. */
  async function report(cookie: string | string[] | undefined) {
    const { createOnRequestError } = await load("@root/server/errors.ts");
    const client = { captureException: vi.fn() };
    const error = new Error("Could not save the event");
    await createOnRequestError({ client, env: LIVE })(
      error,
      { ...REQUEST, headers: cookie === undefined ? {} : { cookie } },
      CONTEXT,
    );
    expect(client.captureException).toHaveBeenCalledTimes(1);
    const [sent, ...rest] = client.captureException.mock.calls[0];
    expect(sent).toBe(error);
    const everything = JSON.stringify(rest);
    for (const secret of [DISTINCT, "cookie-secret-456", "theme=dark", "ph_"])
      expect(everything).not.toContain(secret);
    const { properties } = rest.at(-1) as {
      properties: Record<string, unknown>;
    };
    expect(properties.route).toBe(CONTEXT.routePath);
    return properties;
  }

  it.each([
    ["among other cookies", () => `${OTHERS}; ${phCookie()}; a=b`],
    ["in a list of cookie headers", () => [OTHERS, phCookie()]],
    ["last used 29 minutes ago", () => used(29)],
  ])(
    "Confirm a server error carries the visit's session id when PostHog's cookie is %s",
    async (_, cookie) => {
      expect((await report(cookie())).$session_id).toBe(SESSION);
    },
  );

  it.each([
    ["there are no cookies", () => undefined],
    ["PostHog's cookie is missing", () => OTHERS],
    [
      "only another project has a PostHog cookie",
      () => phCookie(undefined, "phc_anotherproject"),
    ],
    ["the cookie isn't JSON", () => `ph_${KEY}_posthog=%7Bnot-json`],
    ["the cookie isn't URL-encoded right", () => `ph_${KEY}_posthog=%E0%A4%A`],
    ["the cookie holds null", () => phCookie(null)],
    ["the cookie has no session", () => phCookie({ distinct_id: DISTINCT })],
    ["the session id isn't a UUID", () => used(1, "pat@example.org")],
    ["the session was last used over 30 minutes ago", () => used(31)],
  ])(
    "Confirm a server error is still sent, without a session id, when %s",
    async (_, cookie) => {
      expect(await report(cookie())).not.toHaveProperty("$session_id");
    },
  );
});

describe("Content security policy", () => {
  function parse(policy: string) {
    return Object.fromEntries(
      policy
        .split(";")
        .map((d) => d.trim().split(/\s+/))
        .filter((d) => d[0])
        .map(([name, ...sources]) => [name, sources]),
    ) as Record<string, string[]>;
  }
  const R2 = "https://*.r2.cloudflarestorage.com";
  const GOOGLE = "https://accounts.google.com";
  // Google's file picker: its scripts.
  const GOOGLE_SCRIPTS = [
    "https://apis.google.com",
    GOOGLE,
    "https://www.gstatic.com",
  ];
  // The frames Google's own pages open in: the picker, and the viewer a shared
  // file's preview shows (Docs, Sheets and Slides on docs.google.com, other Drive
  // files on drive.google.com). Frames only: no script, form or connection.
  const GOOGLE_FRAMES = [
    "https://docs.google.com",
    "https://drive.google.com",
    GOOGLE,
  ];
  // Where the browser sends a shared file's bytes: a Drive upload HQ's server started.
  // Only that path, since the same host serves many other Google APIs.
  const GOOGLE_UPLOADS = "https://www.googleapis.com/upload/drive/";
  const ALLOWED = new Set([
    "'self'",
    "'none'",
    "'unsafe-inline'",
    "'strict-dynamic'",
    "data:",
    "blob:",
    "https://us.i.posthog.com",
    "https://us-assets.i.posthog.com",
    // Cloudflare R2: uploads go straight to it, images show from it.
    R2,
    // Google's consent screen: connecting posts a form that redirects there.
    GOOGLE,
    ...GOOGLE_SCRIPTS,
    ...GOOGLE_FRAMES,
    GOOGLE_UPLOADS,
  ]);

  it("Confirm the policy allows HQ's own addresses, PostHog's, Google's file picker, file viewer and Drive uploads, and nothing else", async () => {
    const { contentSecurityPolicy } = await load("@root/server/csp.ts");
    const directives = parse(contentSecurityPolicy({ nonce: "abc123" }));
    expect(directives["default-src"]).toBeDefined();
    for (const [name, sources] of Object.entries(directives)) {
      for (const source of sources) {
        const ok = ALLOWED.has(source) || /^'nonce-[\w+/=-]+'$/.test(source);
        expect(ok, `${name} allows ${source}`).toBe(true);
      }
    }
    expect(directives["script-src"]).toContain(
      "https://us-assets.i.posthog.com",
    );
    expect(directives["connect-src"]).toContain("https://us.i.posthog.com");
    expect(directives["connect-src"]).toContain(
      "https://us-assets.i.posthog.com",
    );
    expect(directives["connect-src"]).toContain("'self'");
    // R2 is for uploading and showing images only, never for scripts.
    expect(directives["connect-src"]).toContain(R2);
    expect(directives["img-src"]).toContain(R2);
    for (const [name, sources] of Object.entries(directives)) {
      if (!["connect-src", "img-src"].includes(name))
        expect(sources, `${name} allows R2`).not.toContain(R2);
    }
    expect(directives["script-src"].join(" ")).not.toContain("unsafe-eval");
    // Google's addresses are allowed only where listed: the connect form's
    // redirect, the picker's scripts, the frames of the picker and viewer, and
    // uploads straight to Drive.
    const googleAllowed: Record<string, string[]> = {
      "form-action": [GOOGLE],
      "script-src": GOOGLE_SCRIPTS,
      "frame-src": GOOGLE_FRAMES,
      "connect-src": [GOOGLE_UPLOADS],
    };
    expect(directives["connect-src"]).toContain(GOOGLE_UPLOADS);
    expect(directives["form-action"]).toContain(GOOGLE);
    expect(directives["script-src"]).toEqual(
      expect.arrayContaining(GOOGLE_SCRIPTS),
    );
    expect(directives["frame-src"]).toEqual(
      expect.arrayContaining(GOOGLE_FRAMES),
    );
    for (const [name, sources] of Object.entries(directives)) {
      for (const source of sources) {
        if (!/google|gstatic/.test(source)) continue;
        expect(
          googleAllowed[name] ?? [],
          `${name} allows Google's ${source}`,
        ).toContain(source);
      }
    }
  });

  it("Confirm every page is served with the policy header, whatever its address", async () => {
    const { NextRequest } = await import("next/server");
    const { unstable_doesMiddlewareMatch } =
      await import("next/experimental/testing/server");
    const proxyModule = await load("@root/proxy.ts");
    const { contentSecurityPolicy } = await load("@root/server/csp.ts");
    for (const path of ["/", "/about", "/privacy", "/members/42"]) {
      const matched = unstable_doesMiddlewareMatch({
        config: proxyModule.config,
        url: `http://localhost:3000${path}`,
      });
      expect(matched, `${path} reaches the proxy`).toBe(true);
      const response = await proxyModule.proxy(
        new NextRequest(`http://localhost:3000${path}`),
      );
      const header = response.headers.get("content-security-policy");
      expect(header, `${path} has a policy`).toBeTruthy();
      // The same sources as the function makes (a nonce may differ).
      const strip = (p: string) => p.replace(/'nonce-[^']+'/g, "'nonce'");
      expect(strip(header)).toBe(strip(contentSecurityPolicy({ nonce: "x" })));
    }
  });
});

const opened: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  while (opened.length) await opened.pop()!.close();
});
