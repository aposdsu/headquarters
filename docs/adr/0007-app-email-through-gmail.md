# App email: Gmail, from one sending account on app.aposdsu.org

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review. The client chose Gmail through Workspace and asked the tech lead to name the accounts, say where replies go, and decide how to split them.
- **Date:** 2026-12-02, changed 2026-12-25 (the email alert is always on)

## In plain English

HQ sends its email through Gmail, from `notifications@app.aposdsu.org`, with the app's name as the sender. A second account, `calendar@app.aposdsu.org`, owns the chapter's calendars and sends calendar invitations. Two accounts split by job are enough: one sending account can handle more than twice HQ's busiest expected day.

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

`app.aposdsu.org` can be added to the chapter's Workspace as a secondary domain, with its own MX, SPF and DKIM records. Mail from a separate subdomain also keeps HQ's sending reputation apart from people's own `@aposdsu.org` mail.

## Decision

### Accounts and domain

| Account | Job | Sender name |
|---|---|---|
| `notifications@app.aposdsu.org` | Sends all app email. Reads its own inbox for delivery failures | The app's name from settings, for example "APO SDSU App" |
| `calendar@app.aposdsu.org` | Owns one calendar per requirement and sends invitations through Google Calendar | Each calendar's own name, such as "Service" |
| `services@app.aposdsu.org` | The login for HQ's outside services except Vercel (Neon, Cloudflare, Upstash, PostHog, Google Cloud). Sends no email for HQ | Not used as a sender |

- The addresses and the sender name are settings, so other chapters use their own.
- `app.aposdsu.org` is added to the chapter's Workspace as a secondary domain, with MX, SPF, DKIM and DMARC records. It doesn't name the app, so the accounts never need renaming when the name is settled (Kingsley's decision, 2026-12-09, replacing `hq.aposdsu.org`). The website is on `app.aposdsu.org` too (decided later the same day). It uses Vercel's A record, because a CNAME can't sit beside the mail records, so the two don't interfere.
- How HQ signs in as these accounts is in "How HQ signs in to Google".

### Split by job, not by volume

- One sending account has room for more than twice HQ's busiest expected day.
- HQ doesn't count email to hold any back (the client's decision, 2026-12-03): its busiest day is about 1,000. Emails sent today show on the System page next to Gmail's 2,000, and an alert goes out at 80% (changed 2026-12-25, the client's decision: it was an alert the system admin could turn on, and every limit alert is now always on at fixed levels, with only who gets them chosen). If Gmail refuses an email for a limit, HQ holds the rest and tries one again when Gmail says to, or after 15 minutes, then 30, then 1 hour, then every 2 hours, the most urgent first. Google says the limit can last several hours, over a rolling day of its own. Once one goes through, they all go. An email someone has just asked for, such as a password reset, always gets a try at once (changed 2026-12-23; it used to wait for the next day). The first refusal of each limit is reported with Google's answer, without addresses, because Google doesn't document its whole shape.
- **Limits on what people do in a day** (added 2026-12-23). Some actions that email someone have a limit for one day, such as asking for a code to sign in, changing a password, or an officer changing sign-in emails. They count people's actions and are refused before anything happens. No email that was asked for is ever held back by them, so HQ still doesn't count email.
- Large invitation runs, group emails and the Sunday email go out in batches through the outbox.
- **At Gmail's pace** (added 2026-12-22). Gmail lets one account send about 60 emails a minute: 6,000 quota units, at 100 an email. HQ sends 45 a minute, so 600 invitations take about 14 minutes. Every delivery takes turns through one row in the database, so several at once stay under the limit together. Other emails wait while invitations go out. Password resets and sign-in codes go ahead of both, up to 10 at once. Gmail says "too fast" with a 429 or a 403, and HQ waits and tries again for either.
- If HQ ever needs more, a second sending account is added and HQ spreads mail across both. That isn't built now. New kinds of email get a new subject line, not a new account.

- **Before the sending account is connected**, emails wait without using up their tries. Connecting it starts them at once.
- **Invitations held until HQ opens** have a delivery booked for that moment, so they don't depend on something else happening that night. It moves with the chapter's time zone.

- **When Gmail refuses one email**, the others in its batch still go, and it's tried again later. Its answer doesn't say whether the address or the email is at fault, so it never marks an address as bouncing: only a failure notice does. If three are refused and Gmail has taken no email of the same kind in the last 10 minutes, HQ takes the fault to be its own and stops the batch. At the last try HQ gives up on one or two people when their batch reached the rest or others of its kind are going out that minute, and an invitation shows as "Not sent". It never gives up on three or more: that can be a fault that began after some had gone out, so it keeps them to try again.

### People who haven't accepted their invitation

They get only the emails meant for them: the invitation, and a notice when it moves to another address. Reminders, notices, announcements and the Sunday email start once they have an account, and what HQ would have told them is in the app by then. A group email still goes to everyone the officer chose (added 2026-12-22).

### Where replies go

- Every email sets Reply-To:
  - A group email an officer sends replies to that officer's contact email.
  - Automatic emails reply to the chapter's contact address, a new setting (for example, an exec board group address).
- Nobody reads HQ's two mailboxes. The setup guide has each one forward everything except delivery failures to the chapter's contact address.

### Delivery failures (bounces)

- When an email can't be delivered, a notice comes back to the sending account. HQ reads the new ones soon after it sends email, and once a day.
- When a notice says an address doesn't work, the roster and the invitation list show "Email bounces", and HQ stops emailing that address. An officer corrects it, or marks it as working, and email starts again.
- A full inbox, a blocked email or a server that's slow to answer doesn't mark anyone, and neither does a notice HQ can't be sure of.
- Emails someone is waiting for (password resets, sign-in codes, changes to a sign-in email) are always tried, marked or not.
- What HQ leaves out, and a read that marks many people at once, is reported to error tracking as counts, naming nobody.

### Every email

- Plain text plus simple HTML, with a link to the member's notification settings.
- Emails a member can turn off carry a one-click unsubscribe header that turns off that kind of email in HQ.

### Not tied to Gmail in the code

- All email goes through one function. Gmail is its only way of sending.
- A chapter without Gmail could add SMTP later: nodemailer already supports it, and Vercel allows the SMTP ports. That isn't built now.

## Consequences

- Kingsley adds `app.aposdsu.org` to Workspace and creates HQ's accounts, from steps in `docs/setup-accounts.md`, before invitation email is tested in milestone 1.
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
