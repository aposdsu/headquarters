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
import { createErrorClient } from "../errors.ts";
import { readNotice, reportParts, type Part } from "./notices.ts";

// Reading delivery failures back. Gmail
// puts a failure notice from "Mail Delivery Subsystem" in the sending
// account's inbox, or its spam. HQ reads the new ones with the read-only
// permission and marks the email of a member whose address is no good as
// bouncing; sendEmails then skips it, but for emails they asked for, until an
// officer saves a corrected address (changeMemberEmail).

const MESSAGES_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

// Where the first read starts, before there is a last read to continue from.
const FIRST_READ_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

const ListAnswer = z.object({
  messages: z.array(z.object({ id: z.string() })).optional(),
  nextPageToken: z.string().optional(),
});

const PartSchema: z.ZodType<Part> = z.lazy(() =>
  z.object({
    mimeType: z.string().optional(),
    headers: z
      .array(z.object({ name: z.string(), value: z.string() }))
      .optional(),
    body: z
      .object({
        data: z.string().optional(),
        attachmentId: z.string().optional(),
      })
      .optional(),
    parts: z.array(PartSchema).optional(),
  }),
);

const MessageAnswer = z.object({ payload: PartSchema });
const AttachmentAnswer = z.object({ data: z.string() });

/** Whether Gmail has reported that this member's address is no good since it was last saved. */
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
 * since the last read, spam included, and marks the email of each member whose
 * address they say is no good as bouncing. Someone whose inbox is full, whose
 * server blocked an email or who Gmail is still trying isn't marked. Addresses
 * that aren't a member's are ignored. Read-only: HQ never changes the mailbox.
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
  let unread = 0;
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
      const url = `${MESSAGES_URL}/${encodeURIComponent(id)}`;
      const { payload } = await googleRequest(
        {
          db,
          account: "sending",
          url: `${url}?format=full`,
          schema: MessageAnswer,
        },
        deps,
      );
      // Gmail can keep a part's text apart from the message.
      for (const { body } of reportParts(payload)) {
        if (!body?.attachmentId || body.data) continue;
        const { data } = await googleRequest(
          {
            db,
            account: "sending",
            url: `${url}/attachments/${encodeURIComponent(body.attachmentId)}`,
            schema: AttachmentAnswer,
          },
          deps,
        );
        body.data = data;
      }
      const notice = readNotice(payload);
      for (const address of notice.badAddresses) failed.add(address);
      if (!notice.understood) unread++;
    }
    pageToken = page.nextPageToken;
  } while (pageToken);

  if (failed.size > 0) {
    await db
      .update(members)
      .set({ emailBouncedAt: now() })
      .where(inArray(sql`lower(${members.email})`, [...failed]));
  }
  // Nobody is marked by a notice HQ can't read, so someone has to look at why.
  if (unread > 0) {
    (deps?.errors ?? createErrorClient(process.env)).captureException(
      new Error(
        `${unread} delivery failure notices gave no reason HQ can read. Open them in the sending account's mailbox.`,
      ),
      { properties: { check: "bounces" } },
    );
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
