import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { mailboxReads, members } from "../db/schema.ts";
import {
  GoogleConnectionBroken,
  GoogleNeedsPermission,
  googleRequest,
  type GoogleDeps,
} from "../google/client.ts";
import type { Handler } from "../jobs/outbox.ts";
import type { DailyTask } from "../jobs/handlers.ts";

// Reading delivery failures back. Gmail
// puts a failure notice from "Mail Delivery Subsystem" in the sending
// account's inbox, or its spam. HQ reads the new ones with the read-only
// permission and marks the member's email as bouncing; sendEmails then skips
// it until an officer saves a corrected address (changeMemberEmail).

const MESSAGES_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

// Where the first read starts, before there is a last read to continue from.
const FIRST_READ_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

const ListAnswer = z.object({
  messages: z.array(z.object({ id: z.string() })).optional(),
  nextPageToken: z.string().optional(),
});

type Part = {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: Part[];
};

const PartSchema: z.ZodType<Part> = z.lazy(() =>
  z.object({
    mimeType: z.string().optional(),
    headers: z
      .array(z.object({ name: z.string(), value: z.string() }))
      .optional(),
    body: z.object({ data: z.string().optional() }).optional(),
    parts: z.array(PartSchema).optional(),
  }),
);

const MessageAnswer = z.object({ payload: PartSchema });

/** Whether Gmail has reported this member's email undelivered since it was last saved. */
export async function isEmailBouncing(
  db: Database,
  memberId: string,
): Promise<boolean> {
  const [member] = await db
    .select({ bouncedAt: members.emailBouncedAt })
    .from(members)
    .where(eq(members.id, memberId));
  return member?.bouncedAt != null;
}

/**
 * Reads the failure notices that arrived in the sending account's mailbox
 * since the last read, spam included, and marks the email of each member they
 * name as bouncing. Addresses that aren't a member's are ignored. Read-only:
 * HQ never changes the mailbox.
 */
export async function readBounces(
  db: Database,
  deps?: GoogleDeps,
): Promise<void> {
  const startedAt = now();
  const [last] = await db
    .select()
    .from(mailboxReads)
    .where(eq(mailboxReads.account, "sending"));
  const after = Math.floor(
    (last?.readUntil.getTime() ??
      startedAt.getTime() - FIRST_READ_LOOKBACK_MS) / 1000,
  );

  const failed = new Set<string>();
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({
      q: `from:mailer-daemon after:${after}`,
      includeSpamTrash: "true",
      ...(pageToken ? { pageToken } : {}),
    });
    const page = await googleRequest(
      {
        db,
        account: "sending",
        url: `${MESSAGES_URL}?${query}`,
        schema: ListAnswer,
      },
      deps,
    );
    for (const { id } of page.messages ?? []) {
      const message = await googleRequest(
        {
          db,
          account: "sending",
          url: `${MESSAGES_URL}/${encodeURIComponent(id)}?format=full`,
          schema: MessageAnswer,
        },
        deps,
      );
      for (const address of failedAddresses(message.payload)) {
        failed.add(address);
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);

  if (failed.size > 0) {
    await db
      .update(members)
      .set({ emailBouncedAt: now() })
      .where(inArray(sql`lower(${members.email})`, [...failed]));
  }
  // Only after everything was read, so a failed read is repeated whole.
  await db
    .insert(mailboxReads)
    .values({ account: "sending", readUntil: startedAt })
    .onConflictDoUpdate({
      target: mailboxReads.account,
      set: { readUntil: startedAt },
    });
}

/** The outbox kind a batch's 30-minute check runs as. */
export function createBounceCheckHandler(deps?: GoogleDeps): Handler {
  return async ({ db }) => readBounces(db, deps);
}

/** The daily sweep's read, which catches notices that arrive late. */
export function createBounceCheckTask(deps?: GoogleDeps): DailyTask {
  return async ({ db }) => {
    try {
      await readBounces(db, deps);
    } catch (error) {
      // No sending account is connected (yet), or it can't read its mailbox:
      // there's nothing to read, and a failing task would make QStash repeat
      // the whole sweep every time.
      if (
        !(error instanceof GoogleConnectionBroken) &&
        !(error instanceof GoogleNeedsPermission)
      ) {
        throw error;
      }
    }
  };
}

/** The lowercased addresses a failure notice says it couldn't deliver to. */
function failedAddresses(message: Part): string[] {
  const subject = header(message, "Subject") ?? "";
  // A delay notice says Gmail is still trying; only a failure is a bounce.
  if (/\(delay\)|delayed/i.test(subject)) return [];
  const listed = header(message, "X-Failed-Recipients");
  const found = listed
    ? (listed.match(ADDRESS) ?? [])
    : [...bodyText(message).matchAll(IN_BODY)].map((m) => m[1]);
  return found.map((address) => address.replace(/[.)]+$/, "").toLowerCase());
}

const ADDRESS = /[^\s<>,;"']+@[^\s<>,;"']+/g;
// What other mail servers' notices say, when Gmail's own header is missing.
const IN_BODY =
  /(?:final-recipient:\s*rfc822;|delivered to)\s*<?([^\s<>,;"']+@[^\s<>,;"']+)/gi;

function header(part: Part, name: string): string | undefined {
  return part.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())
    ?.value;
}

function bodyText(part: Part): string {
  const own = part.body?.data
    ? Buffer.from(part.body.data, "base64url").toString("utf8")
    : "";
  return [own, ...(part.parts ?? []).map(bodyText)].join("\n");
}
