import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { members, signInMethods } from "../db/schema.ts";
import {
  queueSideEffect,
  transactionThenDeliver,
  type Handler,
} from "../jobs/outbox.ts";
import { appUrl } from "../jobs/qstash.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../members/name.ts";
import { hasGoogleSignIn } from "../email-change.ts";
import { CALENDAR_PROVIDER } from "../google/member-calendar.ts";
import type { HookContext } from "../sessions.ts";
import { forgetResetLinks, NO_LINK_EMAIL } from "./password-reset.ts";
import { escapeHtml, sendEmails, type Email } from "./send.ts";

// The email telling someone their password was changed, or that one was set for
// an account that had none, and what to do if it wasn't them. It holds no
// password and no reset link of its own. Joining sends neither: choosing a
// password is part of accepting an invitation, which doesn't come through here.

export const PASSWORD_CHANGED_KIND = "password-changed-email";

const Payload = z.object({
  changeId: z.uuid(),
  /** Null for the system admin's login, which isn't a member's. */
  memberId: z.uuid().nullable(),
  /** The account had no password before. */
  first: z.boolean(),
  /** Setting it disconnected Google sign-in. */
  googleEnded: z.boolean().default(false),
  /** Setting it disconnected Google Calendar. */
  calendarEnded: z.boolean().default(false),
  at: z.iso.datetime(),
  // The address the account had at the change. Read later instead, it could be
  // one whoever is taking the account over has moved it to.
  to: z.string(),
});

const jobKey = (memberId: string | null, changeId: string) =>
  `${PASSWORD_CHANGED_KIND}:${memberId ?? "system-admin"}:${changeId}`;

/** Queues it in the caller's transaction, once for each change. */
export async function queuePasswordChangedEmail(
  tx: Database,
  account: { id: string; email: string },
  {
    first,
    googleEnded,
    calendarEnded,
  }: { first: boolean; googleEnded: boolean; calendarEnded: boolean },
) {
  const [member] = await tx
    .select({ id: members.id })
    .from(members)
    .where(eq(members.accountId, account.id));
  const memberId = member?.id ?? null;
  const changeId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: jobKey(memberId, changeId),
    kind: PASSWORD_CHANGED_KIND,
    payload: {
      changeId,
      memberId,
      first,
      googleEnded,
      calendarEnded,
      at: now().toISOString(),
      to: account.email,
    },
  });
}

/** Whose password a reset link is setting, by the request that brought it. */
const resetting = new WeakMap<Request, { id: string; email: string }>();

/** Better Auth's before hook: finds whose reset link it is, while it can. */
export async function rememberWhoResets(ctx: HookContext) {
  if (ctx.path !== "/reset-password" || !ctx.request) return;
  const token =
    (ctx.body as { token?: unknown } | null)?.token || ctx.query?.token;
  if (typeof token !== "string") return;
  const { internalAdapter } = ctx.context;
  const link = await internalAdapter.findVerificationValue(
    `reset-password:${token}`,
  );
  const user = link && (await internalAdapter.findUserById(link.value));
  if (user) resetting.set(ctx.request, { id: user.id, email: user.email });
}

/**
 * For Better Auth's hook that runs just before it saves a way of signing in:
 * queues the email when that's a password, and ends every link sent to set
 * another one. If this fails, the password isn't saved either, so nobody's is
 * changed without their being told. The save comes after, on its own: if that
 * fails, the links have ended all the same, and Forgot password sends another.
 */
export async function tellOfNewPassword(
  db: Database,
  saving: Record<string, unknown>,
  ctx: HookContext | null,
) {
  if (typeof saving.password !== "string") return;
  const fromLink = ctx?.path === "/reset-password";
  const user = fromLink
    ? ctx.request && resetting.get(ctx.request)
    : ctx?.context.session?.user;
  if (!user) throw new Error("A password is being set for nobody known.");
  await transactionThenDeliver(db, async (tx) => {
    const had = await tx.$count(
      signInMethods,
      and(eq(signInMethods.userId, user.id), isNotNull(signInMethods.password)),
    );
    await queuePasswordChangedEmail(tx, user, {
      first: had === 0,
      googleEnded: fromLink && (await hasGoogleSignIn(tx, user.id)),
      calendarEnded: fromLink && (await hasGoogleCalendar(tx, user.id)),
    });
    await forgetResetLinks(tx, user.id);
  });
}

/** Whether the account has a Google Calendar connected. */
async function hasGoogleCalendar(tx: Database, accountId: string) {
  const connected = await tx.$count(
    signInMethods,
    and(
      eq(signInMethods.userId, accountId),
      eq(signInMethods.providerId, CALENDAR_PROVIDER),
    ),
  );
  return connected > 0;
}

export function sendPasswordChangedEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const { changeId, memberId, first, googleEnded, calendarEnded, at, to } =
      Payload.parse(payload);
    const [member] = memberId
      ? await db
          .select(memberNameColumns)
          .from(members)
          .where(eq(members.id, memberId))
      : [];
    if (memberId && !member) return;
    const settings = await getChapterSettings(db);
    const app = appName(settings);
    const when = formatChapterTime(
      new Date(at),
      settings.timeZone,
      "EEE, MMM d 'at' h:mm a",
    );
    await send({
      db,
      jobKey: jobKey(memberId, changeId),
      emails: [
        passwordChangedEmail({
          app,
          when,
          address: to,
          member: member
            ? { name: memberName(member), firstName: shownFirstName(member) }
            : null,
          first,
          googleEnded,
          calendarEnded,
        }),
      ],
    });
  };
}

/** The email about a password being set or changed. */
export function passwordChangedEmail(input: {
  app: string;
  when: string;
  address: string;
  /** Null for the system admin's login, which has no name. */
  member: { name: string; firstName: string } | null;
  first: boolean;
  googleEnded: boolean;
  calendarEnded: boolean;
}): Email {
  const { app, when, member, first, googleEnded, calendarEnded } = input;
  const greeting = member ? `Hi ${member.firstName},` : "Hi,";
  const google =
    googleEnded && calendarEnded
      ? ", and Google sign-in and Google Calendar were disconnected"
      : googleEnded
        ? ", and Google sign-in was disconnected"
        : calendarEnded
          ? ", and Google Calendar was disconnected"
          : "";
  const connectAgain =
    googleEnded && calendarEnded
      ? "You can connect them again in Settings, under Account and Google Calendar."
      : googleEnded
        ? "You can connect Google again in Settings, under Account."
        : calendarEnded
          ? "You can connect Google Calendar again in Settings, under Google Calendar."
          : null;
  const happened = first
    ? `A password was set for your ${app} account on ${when}${google}.`
    : `Your password was changed on ${when}${google}.`;
  const signsIn = googleEnded
    ? " You can sign in with the password and your email."
    : " You can sign in with it and your email.";
  const lines = member
    ? {
        what: `${happened}${first ? signsIn : ""} If that wasn't you, reset it now:`,
        link: appUrl("/forgot-password"),
        after: [NO_LINK_EMAIL, ...(connectAgain ? [connectAgain] : [])],
      }
    : // The system admin's login has no name, and only the recovery command
      // gives it a new password.
      {
        what: `${happened} If that wasn't you, run the recovery command. It sets a new password and signs out every device. ${app}'s README says how, under Recovering the system admin login.`,
      };
  return {
    kind: PASSWORD_CHANGED_KIND,
    to: { ...(member && { name: member.name }), address: input.address },
    subject: first
      ? `A password was set for your ${app} account`
      : `Your ${app} password was changed`,
    text: `${greeting}\n\n${lines.what}\n${lines.link ? `${[lines.link, ...lines.after].join("\n\n")}\n` : ""}`,
    html: [escapeHtml(greeting), escapeHtml(lines.what)]
      .map((p) => `<p>${p}</p>`)
      .join("\n"),
    ...(lines.link && {
      action: { label: "Reset your password", url: lines.link },
      after: lines.after.map((p) => `<p>${escapeHtml(p)}</p>`).join("\n"),
    }),
    footer: `This email is about your ${app} account, so it always comes.`,
  };
}
