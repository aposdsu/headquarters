import { randomBytes } from "node:crypto";
import { and, count, desc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Part } from "../email/notices.ts";
import badRequest from "./answers/gmail/error-400-bad-request.json";
import signInRefused from "./answers/gmail/error-401-sign-in-refused.json";
import gmailOff from "./answers/gmail/error-403-gmail-turned-off.json";
import permissionMissing from "./answers/gmail/error-403-permission-missing.json";
import projectLimit from "./answers/gmail/error-403-project-limit.json";
import tooFast from "./answers/gmail/error-403-too-fast.json";
import notFound from "./answers/gmail/error-404-not-found.json";
import sendingLimit from "./answers/gmail/error-429-sending-limit.json";
import down from "./answers/gmail/error-500.json";
import empty from "./answers/gmail/list-empty.json";
import accepted from "./answers/gmail/send-accepted.json";
import accessEnded from "./answers/google-sign-in/error-access-ended.json";
import wrongSecret from "./answers/google-sign-in/error-wrong-client-secret.json";
import tokenOk from "./answers/google-sign-in/token-ok.json";
import { json, loseAnswer, neverAnswer } from "./failures.ts";
import { headerOf, linksIn, parseEmail, textOf } from "./mime.ts";
import {
  connectSendingAccount,
  isSendingAccountConnected,
} from "./sending-account.ts";
import { REFRESH_TOKEN, SENDING_ADDRESS } from "./settings.ts";
import { kept, type Store } from "./store.ts";

// The mock Gmail: Google's token address and the mailbox of HQ's sending
// account. Its answers are the examples in answers/. Google doesn't document
// everything, so these are guesses: that a malformed address is refused at
// once, that the Message-ID HQ sets is kept, that a search "after" a second
// includes it, and the answers for a missing permission and the sending limit.

type Env = Record<string, string | undefined>;

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GMAIL_URL = "https://gmail.googleapis.com/";
const MESSAGES = "/gmail/v1/users/me/messages";

const KIND = "gmail";
const SPENT = "gmail-units";
const SENT = sql`${kept.data}->'labels' ? 'SENT'`;

const MOST_BYTES = 36_700_160;
const MOST_RECIPIENTS = 500;
const MOST_A_DAY = 2_000;
/** In Gmail's units, of which every request costs some. */
const MOST_A_MINUTE = 6_000;
const COST = { send: 100, list: 5, whole: 60, part: 20 };
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

type Saved = {
  /** The whole email, as base64url. */
  raw: string;
  labels: string[];
  from: string;
  messageId: string;
  /** Gives a notice's report as an attachment, as Gmail can. */
  apart?: true;
};

export type InboxEmail = {
  id: string;
  to: string;
  subject: string;
  at: Date;
  text: string;
  html: string;
  /** Where its links go. */
  links: string[];
};

/** Why an email didn't arrive, by the code a notice gives. */
export const BOUNCES = {
  "no-such-address": {
    label: "No such address",
    code: "5.1.1",
    says: "550 5.1.1 The email account that you tried to reach does not exist.",
  },
  "mailbox-full": {
    label: "Mailbox full",
    code: "4.2.2",
    says: "452 4.2.2 The recipient's inbox is out of storage space.",
  },
  blocked: {
    label: "Blocked",
    code: "5.7.1",
    says: "550 5.7.1 This message was blocked by the recipient's server.",
  },
} as const;
export type Bounce = keyof typeof BOUNCES;

/** The same answer, with a reason of its own in Google's place for it. */
const because = (message: string) => ({
  error: {
    ...badRequest.error,
    message,
    errors: [{ domain: "global", reason: "badRequest", message }],
  },
});

const refuse = (message: string) => json(400, because(message));

export function createGmail(store: Store, env: Env) {
  /** Google's address for access tokens. */
  async function token(request: Request): Promise<Response> {
    const form = new URLSearchParams(await request.text());
    const failure = await store.takeFailure(KIND, [
      "access-ended",
      "wrong-secret",
    ]);
    if (
      failure === "wrong-secret" ||
      form.get("client_id") !== env.GOOGLE_INTERNAL_CLIENT_ID ||
      form.get("client_secret") !== env.GOOGLE_INTERNAL_CLIENT_SECRET
    )
      return json(401, wrongSecret);
    if (
      failure === "access-ended" ||
      form.get("grant_type") !== "refresh_token" ||
      form.get("refresh_token") !== REFRESH_TOKEN
    )
      return json(400, accessEnded);
    const { access_token, expires_in, scope, token_type } = tokenOk;
    return json(200, { access_token, expires_in, scope, token_type });
  }

  async function mailbox(request: Request): Promise<Response> {
    const isSend = request.method === "POST";
    if (
      request.headers.get("authorization") !== `Bearer ${tokenOk.access_token}`
    )
      return json(401, signInRefused);
    const failure = await store.takeFailure(KIND, [
      "permission-missing",
      "too-many",
      "down",
      "slow",
      "gmail-off",
      "sign-in-refused",
      // Only an email can be refused, over a limit or sent without HQ knowing.
      ...(isSend
        ? ([
            "refused",
            "answer-lost",
            "sending-limit",
            "project-limit",
          ] as const)
        : []),
    ]);
    switch (failure) {
      case "refused":
        return json(400, badRequest);
      case "permission-missing":
        return json(403, permissionMissing);
      case "too-many":
        return json(403, tooFast);
      case "down":
        return json(500, down);
      case "slow":
        return neverAnswer(request);
      case "gmail-off":
        return json(403, gmailOff);
      case "sign-in-refused":
        return json(401, signInRefused);
      case "sending-limit":
        return json(429, sendingLimit);
      case "project-limit":
        return json(403, projectLimit);
    }
    const { pathname, searchParams } = new URL(request.url);
    if (isSend && pathname === `${MESSAGES}/send`) {
      const answer = await send(await request.json().catch(() => null));
      return failure === "answer-lost" ? loseAnswer() : answer;
    }
    if (request.method === "GET") {
      if (pathname === MESSAGES)
        return (await spend(COST.list))
          ? list(searchParams)
          : json(403, tooFast);
      const [, id, attachment] =
        /^\/([^/]+)(?:\/attachments\/([^/]+))?$/.exec(
          pathname.slice(MESSAGES.length),
        ) ?? [];
      if (id && pathname.startsWith(MESSAGES)) {
        const format = searchParams.get("format") ?? "full";
        const isWhole = !attachment && format === "full";
        return (await spend(isWhole ? COST.whole : COST.part))
          ? read(id, attachment, format)
          : json(403, tooFast);
      }
    }
    throw new Error(
      `The mock Gmail doesn't know ${request.method} ${pathname}. Teach it what Google's documentation says.`,
    );
  }

  async function send(body: unknown): Promise<Response> {
    const raw =
      body && typeof body === "object" && "raw" in body ? body.raw : null;
    if (typeof raw !== "string" || !/^[\w-]+=*$/.test(raw))
      return refuse("'raw' RFC822 payload message string required");
    if (Buffer.byteLength(raw, "base64url") > MOST_BYTES)
      return refuse("Message too large");
    const email = parse(raw);
    const people = ["to", "cc", "bcc"].flatMap((name) =>
      addressesIn(headerOf(email, name) ?? ""),
    );
    if (people.length === 0) return refuse("Recipient address required");
    if (people.length > MOST_RECIPIENTS) return refuse("Too many recipients");
    if (!people.every((address) => ADDRESS.test(address)))
      return refuse("Invalid To header");
    if (!(await spend(COST.send))) return json(403, tooFast);
    if ((await sentSince(now().getTime() - DAY_MS)) >= MOST_A_DAY)
      return json(429, sendingLimit);
    const id = await save(raw, ["SENT"]);
    return json(200, { ...accepted, id, threadId: id });
  }

  /** Takes a request's units from this minute's, unless too few are left. */
  async function spend(units: number): Promise<boolean> {
    const db = await store.tables();
    const at = now();
    await db
      .delete(kept)
      .where(
        and(
          eq(kept.kind, SPENT),
          lt(kept.at, new Date(at.getTime() - MINUTE_MS)),
        ),
      );
    const [row] = await db
      .select({ spent: sql<number>`coalesce(sum(${kept.data}::int), 0)::int` })
      .from(kept)
      .where(eq(kept.kind, SPENT));
    if (row!.spent + units > MOST_A_MINUTE) return false;
    await store.keep(SPENT, randomBytes(8).toString("hex"), at, units);
    return true;
  }

  async function sentSince(time: number): Promise<number> {
    const db = await store.tables();
    const [row] = await db
      .select({ sent: count() })
      .from(kept)
      .where(and(eq(kept.kind, KIND), SENT, gte(kept.at, new Date(time))));
    return row!.sent;
  }

  async function save(raw: string, labels: string[], apart?: true) {
    const email = parse(raw);
    const id = randomBytes(8).toString("hex");
    const data: Saved = {
      raw,
      labels,
      from: headerOf(email, "from") ?? "",
      messageId: headerOf(email, "message-id") ?? "",
      ...(apart && { apart }),
    };
    await store.keep(KIND, id, now(), data);
    return id;
  }

  async function list(asked: URLSearchParams): Promise<Response> {
    const where: SQL[] = [eq(kept.kind, KIND)];
    for (const term of (asked.get("q") ?? "").split(/\s+/).filter(Boolean)) {
      const [, name, value] = /^([\w]+):(.+)$/.exec(term) ?? [];
      if (name === "from")
        where.push(sql`strpos(lower(${kept.data}->>'from'), ${value}) > 0`);
      else if (name === "after")
        where.push(gte(kept.at, new Date(Number(value) * 1000)));
      else if (name === "rfc822msgid")
        where.push(sql`${kept.data}->>'messageId' = ${`<${value}>`}`);
      else if (term === "in:sent") where.push(SENT);
      else
        throw new Error(
          `The mock Gmail doesn't know the search "${name ?? "word"}". Teach it what Google's documentation says.`,
        );
    }
    if (asked.get("includeSpamTrash") !== "true")
      where.push(sql`not ${kept.data}->'labels' ? 'SPAM'`);
    const size = Math.min(Number(asked.get("maxResults") ?? 100), 500);
    const from = Number(asked.get("pageToken") ?? 0);
    const db = await store.tables();
    const rows = await db
      .select({ id: kept.id })
      .from(kept)
      .where(and(...where))
      .orderBy(desc(kept.at), desc(kept.id))
      .offset(from)
      .limit(size + 1);
    if (rows.length === 0) return json(200, empty);
    return json(200, {
      messages: rows.slice(0, size).map(({ id }) => ({ id, threadId: id })),
      ...(rows.length > size && { nextPageToken: String(from + size) }),
      resultSizeEstimate: rows.length,
    });
  }

  async function read(
    id: string,
    attachment: string | undefined,
    format: string,
  ): Promise<Response> {
    const row = await find(id);
    if (!row) return json(404, notFound);
    const { raw, labels, apart } = row.data;
    const payload = parse(raw);
    const report = payload.parts?.find(
      (part) => part.mimeType === "message/delivery-status",
    );
    if (attachment) {
      return report && attachment === "report"
        ? json(200, report.body)
        : json(404, notFound);
    }
    if (apart && report)
      report.body = { size: report.body?.size, attachmentId: "report" };
    return json(200, {
      id,
      threadId: id,
      labelIds: labels,
      internalDate: String(row.at.getTime()),
      ...(format === "full" && { payload }),
      ...(format === "metadata" && {
        payload: { mimeType: payload.mimeType, headers: payload.headers },
      }),
    });
  }

  async function find(id: string) {
    const db = await store.tables();
    const [row] = await db
      .select({ at: kept.at, data: kept.data })
      .from(kept)
      .where(and(eq(kept.kind, KIND), eq(kept.id, id)));
    return row && { at: row.at, data: row.data as Saved };
  }

  const shown = (id: string, at: Date, data: Saved): InboxEmail => {
    const email = parse(data.raw);
    const html = textOf(email, "text/html");
    return {
      id,
      at,
      to: addressesIn(headerOf(email, "to") ?? "").join(", "),
      subject: headerOf(email, "subject") ?? "",
      text: textOf(email, "text/plain"),
      html,
      links: linksIn(html).map(({ href }) => href),
    };
  };

  return {
    answer: (request: Request) =>
      request.url === TOKEN_URL ? token(request) : mailbox(request),

    /** Connects HQ's sending account, which also puts back one whose access ended. */
    connect: async () => connectSendingAccount(await store.tables(), env),
    isConnected: async () =>
      isSendingAccountConnected(await store.tables(), env),

    /** The ways an email can fail to arrive. */
    bounces: BOUNCES,
    linksIn: ({ html }: Pick<InboxEmail, "html">) => linksIn(html),

    /** The last emails HQ sent, the newest first. */
    async inbox(): Promise<InboxEmail[]> {
      const db = await store.tables();
      const rows = await db
        .select()
        .from(kept)
        .where(and(eq(kept.kind, KIND), SENT))
        .orderBy(desc(kept.at), desc(kept.id))
        .limit(100);
      return rows.map((row) => shown(row.id, row.at, row.data as Saved));
    },

    async email(id: string): Promise<InboxEmail | null> {
      const row = await find(id);
      return row ? shown(id, row.at, row.data) : null;
    },

    /**
     * Puts the notice Google sends in the mailbox, about an email that didn't
     * arrive: in spam, or its report kept apart as an attachment, if asked.
     */
    async bounce(
      id: string,
      why: Bounce,
      { spam, apart }: { spam?: boolean; apart?: true } = {},
    ): Promise<void> {
      const row = await find(id);
      if (!row) throw new Error("There's no such email.");
      const returned = Buffer.from(row.data.raw, "base64url").toString(
        "latin1",
      );
      const [to = ""] = addressesIn(headerOf(parse(row.data.raw), "to") ?? "");
      const notice = noticeAbout(to, returned, BOUNCES[why]);
      await save(
        Buffer.from(notice, "latin1").toString("base64url"),
        [spam ? "SPAM" : "INBOX"],
        apart,
      );
    },
  };
}

const parse = (raw: string): Part =>
  parseEmail(Buffer.from(raw, "base64url").toString("latin1"));

const ADDRESS = /^[^\s@<>",]+@[^\s@<>",.]+(\.[^\s@<>",.]+)+$/;

/** The addresses in a header such as `"Lee, Pat" <pat@example.org>, sam@example.org`. */
const addressesIn = (header: string): string[] =>
  header
    .replace(/"(?:[^"\\]|\\.)*"/g, "")
    .split(",")
    .map((one) => (/<([^<>]*)>/.exec(one)?.[1] ?? one).trim())
    .filter(Boolean);

/** A delivery report as the standard lays it out (RFC 3464), from Google's address. */
function noticeAbout(
  to: string,
  returned: string,
  { code, says }: (typeof BOUNCES)[Bounce],
): string {
  const boundary = `made-up-${randomBytes(12).toString("hex")}`;
  const when = now().toUTCString();
  return [
    `Authentication-Results: mx.google.com; dkim=pass header.i=@googlemail.com; dmarc=pass header.from=googlemail.com`,
    `From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>`,
    `To: ${SENDING_ADDRESS}`,
    `Subject: Delivery Status Notification (Failure)`,
    `Date: ${when}`,
    `Message-ID: <${boundary}@mx.google.com>`,
    `X-Failed-Recipients: ${to}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/report; report-type=delivery-status; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    ``,
    `Your message wasn't delivered to ${to}.`,
    ``,
    says,
    `--${boundary}`,
    `Content-Type: message/delivery-status`,
    ``,
    `Reporting-MTA: dns; googlemail.com`,
    `Arrival-Date: ${when}`,
    ``,
    `Final-Recipient: rfc822; ${to}`,
    `Action: failed`,
    `Status: ${code}`,
    `Diagnostic-Code: smtp; ${says}`,
    `--${boundary}`,
    `Content-Type: message/rfc822`,
    ``,
    returned,
    `--${boundary}--`,
    ``,
  ].join("\r\n");
}
