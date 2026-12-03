# App email: Gmail, from one sending account on hq.aposdsu.org

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review. The client chose Gmail through Workspace and asked the tech lead to name the accounts, say where replies go, and decide how to split them.
- **Date:** 2026-12-02

## In plain English

HQ sends its email through Gmail, from `notifications@hq.aposdsu.org`, with the app's name as the sender. A second account, `calendar@hq.aposdsu.org`, owns the chapter's calendars and sends calendar invitations. Two accounts split by job are enough: one sending account can handle more than twice HQ's busiest expected day.

Replies go to a person: to the officer who sent a group email, or to the chapter's contact address for automatic emails. HQ reads delivery failures in its own mailbox, so officers can see when someone's email address doesn't work.

Gmail does tie HQ to Google Workspace, but HQ's calendars and shared files already need Workspace, so it adds nothing new.

## Context

Checked on Google's pages, 2026-12-02. Each account's limits over a rolling 24 hours:

- 2,000 messages.
- 3,000 different recipients, of which 2,000 outside the chapter's domain.
- 500 recipients per message through the Gmail API.

Going over blocks sending for up to 24 hours. Google doesn't say whether the Nonprofits edition gets these full limits. Calendar invitations count against Calendar's own limits, which are stricter but unpublished for Nonprofits customers.

What HQ sends:

- Every email goes to one person, with their name filled in, so messages equal recipients.
- A busy day might be a group email to 150 members, two rounds of event reminders and the day's notifications: under 900 messages.
- The biggest one-off is inviting the chapter. About 150 current members, plus any alumni the admins choose to invite.

`hq.aposdsu.org` can be added to the chapter's Workspace as a secondary domain, with its own MX, SPF and DKIM records. Mail from a separate subdomain also keeps HQ's sending reputation apart from people's own `@aposdsu.org` mail.

## Decision

### Accounts and domain

| Account | Job | Sender name |
|---|---|---|
| `notifications@hq.aposdsu.org` | Sends all app email. Reads its own inbox for delivery failures | The app's name from settings, for example "APO SDSU HQ" |
| `calendar@hq.aposdsu.org` | Owns one calendar per requirement and sends invitations through Google Calendar | Each calendar's own name, such as "Service" |
| `services@hq.aposdsu.org` | Owns HQ's outside services (Vercel, Neon, Cloudflare, Upstash, PostHog). Sends no email for HQ | Not used as a sender |

- The addresses and the sender name are settings, so other chapters use their own.
- `hq.aposdsu.org` is added to the chapter's Workspace as a secondary domain, with MX, SPF, DKIM and DMARC records. The website's DNS record for `hq` is an A record, because a CNAME can't sit beside MX records.
- How HQ signs in as these accounts is in "How HQ signs in to Google".

### Split by job, not by volume

- One sending account has room for more than twice HQ's busiest expected day.
- HQ doesn't count email to hold any back (the client's decision, 2026-12-03): its busiest day is about 1,000. Emails sent today show on the System page next to Gmail's 2,000, and the system admin can turn on an alert. If Gmail ever refuses a message for being over its daily limit, the outbox tries it again the next day.
- Large invitation runs go out in batches through the outbox.
- If HQ ever needs more, a second sending account is added and HQ spreads mail across both. That isn't built now. New kinds of email get a new subject line, not a new account.

### Where replies go

- Every email sets Reply-To:
  - A group email an officer sends replies to that officer's contact email.
  - Automatic emails reply to the chapter's contact address, a new setting (for example, an exec board group address).
- Nobody reads HQ's two mailboxes. The setup guide has each one forward everything except delivery failures to the chapter's contact address.

### Delivery failures (bounces)

- Gmail puts a delivery failure notice from "Mail Delivery Subsystem" in the sending account's inbox, and sometimes in spam.
- HQ reads new notices, spam included, 30 minutes after each batch of email (as a slotted job) and in the daily sweep. It reads only what arrived since the last check.
- A failure marks that person's email as bouncing. The roster and the invitation list show it, and HQ stops emailing that address until an officer corrects it.

### Every email

- Plain text plus simple HTML, with a link to the member's notification settings.
- Emails a member can turn off carry a one-click unsubscribe header that turns off that kind of email in HQ.

### Not tied to Gmail in the code

- All email goes through one function. Gmail is its only way of sending.
- A chapter without Gmail could add SMTP later: nodemailer already supports it, and Vercel allows the SMTP ports. That isn't built now.

## Consequences

- The client adds `hq.aposdsu.org` to Workspace and creates the two accounts, from steps in `docs/setup-accounts.md`, before invitation email is tested in milestone 1.
- Sending and invitations are tested in the first week, because the Nonprofits limits are unpublished.
- A new chapter setting: the contact address replies go to.

## Alternatives considered

- **A transactional email service (Resend, Postmark, Amazon SES).** Their free plans are smaller than Gmail's (Resend's is 100 a day), or they need a card and an approval step, and they're another account to hand over. Gmail is free at higher limits, and HQ already depends on Workspace.
- **Google's SMTP relay.** 10,000 messages a day, counted separately from Gmail's limits. It needs SMTP sign-in with an app password, so it's kept as a fallback if volume ever outgrows the Gmail API.
- **Splitting by volume now.** More accounts to look after, for volume HQ doesn't have.

## Sources

- [Gmail sending limits in Google Workspace](https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace)
- [Calendar use limits](https://knowledge.workspace.google.com/admin/calendar/avoid-calendar-use-limits)
- [Delivery failure messages](https://support.google.com/mail/answer/6596)
- [MX records for a subdomain](https://knowledge.workspace.google.com/admin/domains/set-up-mx-records-for-google-workspace), [SPF](https://knowledge.workspace.google.com/admin/security/set-up-spf), [DKIM](https://knowledge.workspace.google.com/admin/security/set-up-dkim)
- [SMTP relay limits](https://knowledge.workspace.google.com/admin/gmail/advanced/route-outgoing-smtp-relay-messages-through-google), [Vercel and SMTP](https://vercel.com/kb/guide/serverless-functions-and-smtp)
