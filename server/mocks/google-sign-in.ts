import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { now } from "../clock.ts";
import { GOOGLE_ACCOUNT_IDS, GOOGLE_ACCOUNTS } from "../google/accounts.ts";
import { RETURN_ADDRESS } from "../google/approval.ts";
import { googleConsentUrl } from "../google/urls.ts";
import invalidToken from "./answers/calendar/error-401-invalid-token.json";
import down from "./answers/calendar/error-500.json";
import accessEnded from "./answers/google-sign-in/error-access-ended.json";
import codeUsed from "./answers/google-sign-in/error-code-already-used.json";
import nothingToEnd from "./answers/google-sign-in/error-nothing-to-end.json";
import wrongSecret from "./answers/google-sign-in/error-wrong-client-secret.json";
import claims from "./answers/google-sign-in/id-token-claims.json";
import tokenOk from "./answers/google-sign-in/token-ok.json";
import { json, loseAnswer, neverAnswer, type FailureOf } from "./failures.ts";
import { consentId, type Consent, CONSENT, type Project } from "./consents.ts";
import { isMadeUpAddress, OWN_ACCOUNTS } from "./settings.ts";
import { kept, type Store } from "./store.ts";

// The mock of signing in with Google and of giving HQ access to an account: the
// consent page (app/test/mocks/google) and the addresses that hand out tokens
// and take them back. Google doesn't document everything, so these are guesses:
// that the boxes start ticked, that leaving every box unticked counts as saying
// no, the status of a refused client secret, and the error for a token that's
// already given back.

type Env = Record<string, string | undefined>;

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
export const SIGN_IN_URLS = [TOKEN_URL, REVOKE_URL, USERINFO_URL];

const SERVICE = "google-sign-in";
const CODE = "google-code";
const REFRESH = "google-refresh";
const ACCESS = "google-access";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const CODE_MS = 10 * MINUTE_MS;
const MOST_REFRESH_TOKENS = 100;
/** A refresh token nobody uses for six months stops working. */
const UNUSED_DAYS = 183;

const SCOPE = "https://www.googleapis.com/auth/";
const GMAIL_SCOPES = GOOGLE_ACCOUNTS.sending.scopes;
/** Google answers with the long names of these. */
const LONG: Record<string, string> = {
  email: `${SCOPE}userinfo.email`,
  profile: `${SCOPE}userinfo.profile`,
};
const IDENTITY = ["openid", ...Object.values(LONG)];

/** What each permission lets an app do, in the mock's words. */
const PERMISSIONS: Record<string, string> = {
  "gmail.send": "Send email as this account",
  "gmail.readonly": "Read this account's email",
  "calendar.app.created": "Make calendars, and change the ones it made",
  "calendar.acls": "Choose who can see this account's calendars",
  "calendar.events.readonly": "See the events on your calendars",
  "calendar.calendarlist.readonly": "See the list of your calendars",
  "calendar.events.owned": "Add and change events on calendars you own",
  "drive.file": "See and change the files it made or was given",
};

/** Where Google stops the person on a page of its own: they never come back. */
const STOPS = {
  "in-app-browser": {
    error: "disallowed_useragent",
    why: "HQ was opened inside another app, which shows pages in a window of its own.",
  },
  "return-address": {
    error: "redirect_uri_mismatch",
    why: "The address to go back to isn't one of those listed for HQ.",
  },
  "outside-organization": {
    error: "org_internal",
    why: "This account isn't in the organization that HQ's own accounts belong to.",
  },
  "admin-blocked": {
    error: "admin_policy_enforced",
    why: "The admin of this person's Workspace doesn't allow HQ.",
  },
  "client-unknown": {
    error: "invalid_client",
    why: "The client HQ asks with doesn't exist.",
  },
  "client-deleted": {
    error: "deleted_client",
    why: "The client HQ asks with was deleted.",
  },
} as const satisfies Partial<
  Record<FailureOf<typeof SERVICE>, { error: string; why: string }>
>;
type Stop = (typeof STOPS)[keyof typeof STOPS];

/** The made-up people to choose from. The last has no account in HQ. */
const MEMBERS = [
  { name: "Riley Nguyen", email: "riley.nguyen@example.test" },
  { name: "Casey Patel", email: "casey.patel@example.test" },
  { name: "Sam Okafor", email: "sam.okafor@example.test" },
  { name: "Jamie Chen", email: "jamie.chen@example.test" },
  { name: "Someone Else", email: "someone.else@example.test" },
];
const HQS_OWN = [
  { name: "HQ Sending", email: OWN_ACCOUNTS.sending.email },
  { name: "HQ Calendar", email: OWN_ACCOUNTS.calendar.email },
  { name: "HQ Files", email: OWN_ACCOUNTS.files.email },
];

export type { Project } from "./consents.ts";

export type Asked = {
  /** Who asks. */
  app: string;
  accounts: { email: string; name: string }[];
  /** Asks who they are. */
  identity: boolean;
  permissions: { scope: string; label: string }[];
  /** Each permission has a box of its own; otherwise it's all or nothing. */
  boxes: boolean;
};

type Given = Pick<Consent, "project" | "email" | "scopes"> & {
  /** The consent it came from, which can end. */
  consent: string;
};
type Code = Given & {
  redirectUri: string;
  challenge: string | null;
  nonce: string | null;
  offline: boolean;
};

export const nameOf = (email: string): string =>
  [...MEMBERS, ...HQS_OWN].find((one) => one.email === email)?.name ??
  email
    .split("@")[0]!
    .split(/[._-]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");

const random = (bytes = 24) => randomBytes(bytes).toString("base64url");
const words = (text: string | null) =>
  (text ?? "").split(/\s+/).filter(Boolean);
const bearer = (request: Request) =>
  /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";

/** Which project gave the token a call is made with, even one that has ended. */
export const projectOf = (request: Request): Project | null =>
  (/^made-up-(internal|members)-/.exec(
    bearer(request),
  )?.[1] as Project | null) ?? null;

/** The key it signs with, made when it's first needed and never written down. */
let keys: { publicKey: KeyObject; privateKey: KeyObject } | undefined;
const signingKeys = () =>
  (keys ??= generateKeyPairSync("rsa", { modulusLength: 2048 }));
/** What checks a signature. */
export const signingKey = () => signingKeys().publicKey;

export function createGoogleSignIn(store: Store, env: Env) {
  const clients = {
    internal: {
      app: "HQ, for one of its own accounts",
      id: env.GOOGLE_INTERNAL_CLIENT_ID,
      secret: env.GOOGLE_INTERNAL_CLIENT_SECRET,
      backTo: [RETURN_ADDRESS],
    },
    members: {
      app: "HQ, for its members",
      id: env.GOOGLE_MEMBERS_CLIENT_ID,
      secret: env.GOOGLE_MEMBERS_CLIENT_SECRET,
      backTo: [
        "/api/auth/callback/google",
        "/api/auth/callback/google-calendar",
      ],
    },
  };
  const projectWith = (id: string | null) =>
    (Object.keys(clients) as Project[]).find(
      (project) => id !== null && clients[project].id === id,
    );

  /** What's wrong with how HQ asks, which Google says before anything else. */
  function wrongWith(query: URLSearchParams): Stop | null {
    const project = projectWith(query.get("client_id"));
    if (!project) return STOPS["client-unknown"];
    const listed = clients[project].backTo.map(
      (path) => new URL(path, env.BETTER_AUTH_URL).href,
    );
    return listed.includes(query.get("redirect_uri") ?? "")
      ? null
      : STOPS["return-address"];
  }

  /** What the consent page shows for the address HQ sent the browser to. */
  function consent(query: URLSearchParams): Asked | { stopped: Stop } {
    const stopped =
      Object.values(STOPS).find((s) => s.error === query.get("stopped")) ??
      wrongWith(query);
    if (stopped) return { stopped };
    const project = projectWith(query.get("client_id"))!;
    const { identity, others } = asked(query);
    const hint = query.get("login_hint");
    const accounts = project === "internal" ? HQS_OWN : MEMBERS;
    return {
      app: clients[project].app,
      accounts: [
        ...(hint && isMadeUpAddress(hint)
          ? [{ email: hint, name: nameOf(hint) }]
          : []),
        ...accounts.filter(({ email }) => email !== hint),
      ],
      identity: identity.length > 0,
      permissions: others.map((scope) => ({
        scope,
        label: PERMISSIONS[scope.replace(SCOPE, "")]!,
      })),
      boxes: others.length > 1 || (others.length === 1 && identity.length > 0),
    };
  }

  function asked(query: URLSearchParams) {
    const scopes = words(query.get("scope")).map((s) => LONG[s] ?? s);
    const others = scopes.filter((s) => !IDENTITY.includes(s));
    const unknown = others.find((s) => !PERMISSIONS[s.replace(SCOPE, "")]);
    if (unknown)
      throw new Error(
        `The mock Google sign-in doesn't know the permission ${unknown}. Teach it what Google's documentation says.`,
      );
    return { identity: scopes.filter((s) => IDENTITY.includes(s)), others };
  }

  /** What the person's answer on the consent page leads to: where their browser goes. */
  async function decide(
    query: URLSearchParams,
    answer: { decision: "allow" | "cancel"; email: string; allowed: string[] },
  ): Promise<string> {
    const failure = await store.takeFailure(
      SERVICE,
      Object.keys(STOPS) as (keyof typeof STOPS)[],
    );
    const stop = wrongWith(query) ?? (failure && STOPS[failure]);
    if (stop) {
      const page = new URL(googleConsentUrl(env));
      page.searchParams.set("stopped", stop.error);
      return page.href;
    }
    const redirectUri = query.get("redirect_uri")!;
    const back = new URL(redirectUri);
    const state = query.get("state");
    if (state !== null) back.searchParams.set("state", state);

    const { identity, others } = asked(query);
    const page = consent(query) as Asked;
    const scopes = [
      ...identity,
      ...others.filter((s) => !page.boxes || answer.allowed.includes(s)),
    ];
    if (answer.decision === "cancel" || scopes.length === 0) {
      back.searchParams.set("error", "access_denied");
      return back.href;
    }
    const email = answer.email.trim().toLowerCase();
    if (!isMadeUpAddress(email))
      throw new Error(
        "Choose a made-up address, one that ends in @example.test.",
      );

    const project = projectWith(query.get("client_id"))!;
    const { consent: id, scopes: all } = await give(project, email, scopes);
    const given: Given = {
      consent: id,
      project,
      email,
      scopes: query.get("include_granted_scopes") === "true" ? all : scopes,
    };
    const code = `made-up-code-${random()}`;
    const data: Code = {
      ...given,
      redirectUri,
      challenge: query.get("code_challenge"),
      nonce: query.get("nonce"),
      offline: query.get("access_type") === "offline",
    };
    await store.keep(CODE, code, now(), data);
    back.searchParams.set("code", code);
    back.searchParams.set("scope", given.scopes.join(" "));
    return back.href;
  }

  /** Adds to what the person has given the project, and answers all of it. */
  async function give(
    project: Project,
    email: string,
    scopes: string[],
  ): Promise<Given> {
    const before = await consentOf(project, email);
    const all = [...new Set([...(before?.scopes ?? []), ...scopes])];
    // One that's about to end stays so.
    const id = before && !before.endsAt ? before.id : random();
    await keepConsent({ id, project, email, scopes: all });
    return { consent: id, project, email, scopes: all };
  }

  /**
   * The short permission a page gets for someone, which Google's own window
   * gives it without HQ's server.
   */
  async function giveToPage(asked: {
    clientId: string;
    scope: string;
    email: string;
  }) {
    const email = asked.email.trim().toLowerCase();
    if (!isMadeUpAddress(email))
      throw new Error(
        "Choose a made-up address, one that ends in @example.test.",
      );
    const project = projectWith(asked.clientId);
    if (!project) throw new Error(STOPS["client-unknown"].why);
    const scopes = words(asked.scope).map((s) => LONG[s] ?? s);
    const { consent } = await give(project, email, scopes);
    return {
      access_token: await newAccessToken({ consent, project, email, scopes }),
      expires_in: tokenOk.expires_in,
      scope: scopes.join(" "),
      token_type: tokenOk.token_type,
    };
  }

  const keepConsent = (consent: Consent) =>
    store.keep(
      CONSENT,
      consentId(consent.project, consent.email),
      now(),
      consent,
      UNUSED_DAYS,
    );

  /** HQ's own accounts have given it all it needs, though nobody was asked. */
  function fromTheStart(project: Project, email: string): Consent | null {
    const account = GOOGLE_ACCOUNT_IDS.find(
      (id) => OWN_ACCOUNTS[id].email === email,
    );
    if (project !== "internal" || !account) return null;
    const { scopes } = GOOGLE_ACCOUNTS[account];
    return { id: "from-the-start", project, email, scopes };
  }

  /** What the person has given the project, unless they've ended it. */
  async function consentOf(project: Project, email: string) {
    const row = await find<Consent>(CONSENT, consentId(project, email));
    const consent = row?.data ?? fromTheStart(project, email);
    return consent && isLive(consent) ? consent : null;
  }

  async function find<T>(kind: string, id: string) {
    const db = await store.tables();
    const [row] = await db
      .select({ at: kept.at, data: kept.data })
      .from(kept)
      .where(and(eq(kept.kind, kind), eq(kept.id, id)));
    return row ? { at: row.at, data: row.data as T } : null;
  }

  /** What a token was given for, while its consent hasn't ended. */
  async function given(kind: string, token: string) {
    const row = await find<Given>(kind, token);
    if (!row) return null;
    const { project, email, consent } = row.data;
    return (await consentOf(project, email))?.id === consent ? row : null;
  }

  /** What the refresh token of one of HQ's own accounts was given for. */
  async function ownAccount(token: string): Promise<Given | null> {
    const account = GOOGLE_ACCOUNT_IDS.find(
      (id) => OWN_ACCOUNTS[id].refreshToken === token,
    );
    if (!account) return null;
    const { email } = OWN_ACCOUNTS[account];
    const consent = await consentOf("internal", email);
    return (
      consent && {
        consent: consent.id,
        project: "internal",
        email,
        scopes: GOOGLE_ACCOUNTS[account].scopes,
      }
    );
  }

  /** Whose account a call is made as and what it may do, or null for a token that doesn't work. */
  const accessOf = (request: Request) => accessWith(bearer(request));

  async function accessWith(token: string): Promise<Given | null> {
    // The example answer's own.
    if (token === tokenOk.access_token)
      return ownAccount(OWN_ACCOUNTS.sending.refreshToken);
    const row = await given(ACCESS, token);
    const lastsUntil = (row?.at.getTime() ?? 0) + tokenOk.expires_in * 1000;
    return row && lastsUntil > now().getTime() ? row.data : null;
  }

  async function newAccessToken(to: Given): Promise<string> {
    const token = `made-up-${to.project}-access-${random()}`;
    const { consent, project, email, scopes } = to;
    await store.keep(ACCESS, token, now(), { consent, project, email, scopes });
    return token;
  }

  /** The oldest stops working, with no warning, when there are too many. */
  async function newRefreshToken(to: Given): Promise<string> {
    const db = await store.tables();
    const { consent, project, email, scopes } = to;
    const token = `made-up-${project}-refresh-${random()}`;
    const data: Given = { consent, project, email, scopes };
    await store.keep(REFRESH, token, now(), data, UNUSED_DAYS);
    const theirs = await db
      .select({ id: kept.id, data: kept.data })
      .from(kept)
      .where(eq(kept.kind, REFRESH))
      .orderBy(desc(kept.at));
    const old = theirs
      .filter(({ data }) => {
        const other = data as Given;
        return other.project === project && other.email === email;
      })
      .slice(MOST_REFRESH_TOKENS)
      .map(({ id }) => id);
    if (old.length > 0)
      await db
        .delete(kept)
        .where(and(eq(kept.kind, REFRESH), inArray(kept.id, old)));
    return token;
  }

  async function token(request: Request): Promise<Response> {
    const form = new URLSearchParams(await request.text());
    const isCode = form.get("grant_type") === "authorization_code";
    const failure = await store.takeFailure(SERVICE, [
      "wrong-secret",
      "down",
      "slow",
      ...(isCode
        ? (["code-refused", "answer-lost"] as const)
        : (["access-ended"] as const)),
    ]);
    if (failure === "down") return json(500, down);
    if (failure === "slow") return neverAnswer(request);
    const project = projectWith(form.get("client_id"));
    if (
      failure === "wrong-secret" ||
      !project ||
      form.get("client_secret") !== clients[project].secret
    )
      return json(401, wrongSecret);
    if (!isCode) {
      if (form.get("grant_type") !== "refresh_token")
        throw new Error(
          `The mock Google sign-in doesn't know the grant ${form.get("grant_type")}. Teach it what Google's documentation says.`,
        );
      return failure === "access-ended"
        ? json(400, accessEnded)
        : refresh(project, form.get("refresh_token") ?? "");
    }
    const answer = await trade(project, form, failure === "code-refused");
    return failure === "answer-lost" ? loseAnswer() : answer;
  }

  /** A code for tokens, once. */
  async function trade(
    project: Project,
    form: URLSearchParams,
    isRefused: boolean,
  ): Promise<Response> {
    const db = await store.tables();
    // Taken in one statement, so two tries at once never both get tokens.
    const [row] = await db
      .delete(kept)
      .where(and(eq(kept.kind, CODE), eq(kept.id, form.get("code") ?? "")))
      .returning({ at: kept.at, data: kept.data });
    const code = row?.data as Code | undefined;
    if (
      isRefused ||
      !code ||
      row!.at.getTime() + CODE_MS <= now().getTime() ||
      code.project !== project ||
      code.redirectUri !== form.get("redirect_uri") ||
      (code.challenge !== null &&
        code.challenge !== sha256(form.get("code_verifier") ?? "")) ||
      (await consentOf(project, code.email))?.id !== code.consent
    )
      return json(400, codeUsed);
    const access_token = await newAccessToken(code);
    return json(200, {
      ...tokenOk,
      access_token,
      ...(code.offline && { refresh_token: await newRefreshToken(code) }),
      scope: code.scopes.join(" "),
      ...(code.scopes.includes("openid") && {
        id_token: idToken(code, access_token),
      }),
    });
  }

  async function refresh(project: Project, token: string): Promise<Response> {
    const own = await ownAccount(token);
    const row = await given(REFRESH, token);
    // Using it counts as new, so this is how long nobody has.
    const isUnused =
      row !== null &&
      row.at.getTime() + UNUSED_DAYS * DAY_MS <= now().getTime();
    const to = own ?? (isUnused ? null : row?.data);
    if (!to || to.project !== project) return json(400, accessEnded);
    const { scopes } = to;
    // A service says how signing in to it fails.
    if (scopes.some((s) => GMAIL_SCOPES.includes(s))) {
      const failure = await store.takeFailure("gmail", [
        "access-ended",
        "wrong-secret",
      ]);
      if (failure === "wrong-secret") return json(401, wrongSecret);
      if (failure) return json(400, accessEnded);
    }
    if (
      project === "internal" &&
      scopes.some((s) => s.startsWith(`${SCOPE}calendar`))
    ) {
      const failure = await store.takeFailure("chapter-calendars", [
        "access-ended",
        "wrong-secret",
      ]);
      if (failure === "wrong-secret") return json(401, wrongSecret);
      if (failure) return json(400, accessEnded);
    }
    if (
      scopes.includes(`${SCOPE}drive.file`) &&
      (await store.takeFailure("drive", ["access-ended"]))
    )
      return json(400, accessEnded);
    if (
      project === "members" &&
      scopes.some((s) => s.startsWith(`${SCOPE}calendar`)) &&
      (await store.takeFailure("members-calendars", ["access-ended"]))
    )
      return json(400, accessEnded);
    // Using it keeps it and the consent from running out.
    if (!own) await store.keep(REFRESH, token, now(), to, UNUSED_DAYS);
    const consent = await consentOf(project, to.email);
    if (consent) await keepConsent(consent);
    return json(200, {
      ...tokenOk,
      access_token: await newAccessToken(to),
      scope: scopes.join(" "),
    });
  }

  /** Who signed in, signed as Google signs it. */
  function idToken(to: Code, accessToken: string): string {
    const issued = Math.floor(now().getTime() / 1000);
    const { id } = clients[to.project];
    const payload = {
      iss: claims.iss,
      azp: id,
      aud: id,
      sub: subjectOf(to.email),
      at_hash: createHash("sha256")
        .update(accessToken)
        .digest()
        .subarray(0, 16)
        .toString("base64url"),
      ...(to.scopes.includes(LONG.email!) && {
        email: to.email,
        email_verified: claims.email_verified,
      }),
      iat: issued,
      exp: issued + 60 * 60,
      ...(to.nonce !== null && { nonce: to.nonce }),
    };
    const part = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const signed = `${part({ alg: "RS256", typ: "JWT" })}.${part(payload)}`;
    const signature = createSign("RSA-SHA256")
      .update(signed)
      .sign(signingKeys().privateKey, "base64url");
    return `${signed}.${signature}`;
  }

  async function userinfo(request: Request): Promise<Response> {
    const failure = await store.takeFailure(SERVICE, [
      "down",
      "slow",
      "address-not-verified",
      "verified-as-text",
      "verified-missing",
    ]);
    if (failure === "down") return json(500, down);
    if (failure === "slow") return neverAnswer(request);
    const to = await accessOf(request);
    if (!to?.scopes.includes("openid")) return json(401, invalidToken);
    const verified =
      failure === "address-not-verified"
        ? false
        : failure === "verified-as-text"
          ? "true"
          : true;
    return json(200, {
      sub: subjectOf(to.email),
      ...(to.scopes.includes(LONG.email!) && {
        email: to.email,
        ...(failure !== "verified-missing" && { email_verified: verified }),
      }),
      ...(to.scopes.includes(LONG.profile!) && { name: nameOf(to.email) }),
    });
  }

  /** Gives access back: everything the person gave the project ends with it. */
  async function revoke(request: Request): Promise<Response> {
    const failure = await store.takeFailure(SERVICE, [
      "down",
      "slow",
      "answer-lost",
      "ends-late",
    ]);
    if (failure === "down") return json(500, down);
    if (failure === "slow") return neverAnswer(request);
    const token = new URLSearchParams(await request.text()).get("token") ?? "";
    const to =
      (await ownAccount(token)) ??
      ((await given(REFRESH, token)) ?? (await given(ACCESS, token)))?.data;
    if (!to) return json(400, nothingToEnd);
    await end(to.project, to.email, failure === "ends-late" ? MINUTE_MS : 0);
    return failure === "answer-lost" ? loseAnswer() : json(200, {});
  }

  async function end(project: Project, email: string, afterMs = 0) {
    const consent = await consentOf(project, email);
    if (consent)
      await keepConsent({ ...consent, endsAt: now().getTime() + afterMs });
  }

  return {
    consent,
    decide,
    /** Whether an address may be typed on the consent page: a made-up one. */
    takes: isMadeUpAddress,
    accessOf,
    accessWith,
    giveToPage,

    answer: (request: Request) =>
      request.url === TOKEN_URL
        ? token(request)
        : request.url === REVOKE_URL
          ? revoke(request)
          : userinfo(request),

    /** Who has given HQ access and not ended it. */
    async connected(): Promise<
      Pick<Consent, "project" | "email" | "scopes">[]
    > {
      const db = await store.tables();
      const rows = await db
        .select({ data: kept.data })
        .from(kept)
        .where(eq(kept.kind, CONSENT))
        .orderBy(asc(kept.id));
      const noted = rows.map(({ data }) => data as Consent);
      const others = GOOGLE_ACCOUNT_IDS.flatMap((id) => {
        const { email } = OWN_ACCOUNTS[id];
        const isNoted = noted.some(
          (c) => c.project === "internal" && c.email === email,
        );
        return isNoted ? [] : [fromTheStart("internal", email)!];
      });
      return [...others, ...noted]
        .filter(isLive)
        .map(({ project, email, scopes }) => ({ project, email, scopes }));
    },

    /** The person ends HQ's access in their Google account. */
    endAccess: (project: Project, email: string) => end(project, email),
  };
}

const isLive = ({ endsAt }: Consent) =>
  endsAt === undefined || endsAt > now().getTime();

/** Google's own number for a person, which never changes. */
const subjectOf = (email: string) =>
  BigInt(`0x${createHash("sha256").update(email).digest("hex")}`)
    .toString()
    .slice(0, 21);

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("base64url");

/** For a service whose calls need one of `scopes`. */
export const allows = (to: { scopes: string[] }, ...names: string[]) =>
  names.some((name) => to.scopes.includes(`${SCOPE}${name}`));

export type GoogleSignIn = ReturnType<typeof createGoogleSignIn>;
