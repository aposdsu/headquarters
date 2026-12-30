# Accounts, and handing them over

What APOSDSU's copy of the app actually has: who owns each outside service, what each one is called, how it's set, and what changes when the app is handed over. Names only: no keys, passwords or card numbers ever go in this file. Update it the same day a service is added, changes a setting or changes hands.

Every environment variable and key, with how to replace each one, is in `docs/environment-variables.md`. To set up a new chapter's copy from scratch, follow `docs/setup-accounts.md`. This file is the record of what that guide produced for APOSDSU.

## The chapter's Google Workspace

- The Workspace's primary domain is `aposdsu.org`. It was `aposdsu.com` until 2026-12-09, when Kingsley made `aposdsu.org` primary. Existing accounts kept their addresses then. Kingsley's chapter account has since moved to `kingsleyramos@aposdsu.org`.
- Its super administrator is `kingsleyramos@aposdsu.org` (confirmed by Kingsley, 2026-12-25). At handover, the next person's account is made a super administrator before this one stops being one. Whether there's a second one, for when this login can't be used, isn't confirmed.
- Google Cloud's organization is the Workspace's, so it's the same one either way. Its display name follows the primary domain and can take several days to change from `aposdsu.com` to `aposdsu.org`. Nothing inside it needs redoing.
- `app.aposdsu.org` is a secondary domain in the same Workspace, so its accounts count as the chapter's own users. Its email records: Google's MX, SPF, DKIM (signing is on and the DNS record matches, 2026-12-22), and a DMARC record of its own (`_dmarc.app`, `v=DMARC1; p=none`, added 2026-12-09), which can be raised to `p=quarantine` once the app has sent for a few weeks with SPF and DKIM passing.

## The app's own accounts

The app's Google accounts live on `app.aposdsu.org`, a subdomain that doesn't name the app, so they never need renaming when the app's name is settled (decided 2026-12-09). They are:

- `notifications@app.aposdsu.org` sends all app email.
- `calendar@app.aposdsu.org` owns the chapter's Google calendars.
- `files@app.aposdsu.org` uploads shared files to the chapter's shared drive.
- `services@app.aposdsu.org` is the login for every outside service except Vercel. The app's code never signs in as it. Its display name is "Services Alpha Delta App".

`services@` is the position account of whoever maintains the app, so it changes hands through the transition task, like any position account. Because the services are on it from the start, nothing needs moving when Kingsley hands the app over. One login opens every service, so it always has two-step sign-in on, and its password lives in the chapter's password manager.

Kingsley's card pays for any paid plan for now. Billing is separate from the login, so the card is swapped as its own step at handover.

The app isn't called HQ for good, so every service uses "APOSDSU" or "aposdsu-app" in its names, never "HQ". The name members see in Google is "APO SDSU App".

## Each service

| Service | APOSDSU's setup (2026-12-10, updated 2026-12-22) | What the app stores (names only) | At handover |
|---|---|---|---|
| GitHub | Owned by the `aposdsu` organization, which has a GitHub App for bug reports. The nightly backup's six repository secrets are in (2026-12-22), named in `docs/setup-accounts.md`. A backup with a test restore passed on 2026-12-22, started by hand from #774's branch. The nightly run on `main` still fails after its upload, until #774 merges | The GitHub App's id and private key | Nothing |
| Vercel | The project stays on Kingsley's own account, connected to the chapter's GitHub repo. Environment variables in the project (2026-12-09): `NEON_PROJECT_ID`, `R2_BUCKET` and `NEXT_PUBLIC_POSTHOG_HOST` for Production, `R2_ACCOUNT_ID` for Production and Preview, and `R2_BUCKET` for Preview. Secret: `DATABASE_URL` and `DATABASE_URL_UNPOOLED` for Production (aposdsu-app) and for Preview (aposdsu-app-dev), database `neondb`. `NEON_API_KEY` for Production: a project-scoped Neon key on aposdsu-app named `vercel-production`. `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` for Production and Preview, from Account API tokens with Object Read & Write on the files buckets. `QSTASH_URL` (Config), `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY` for Production, from QStash's **US Region** (AWS US-EAST-1, next to Vercel and Neon; QStash also offers an EU region). `NEXT_PUBLIC_POSTHOG_KEY` (Config) for Production: the PostHog project token. Added 2026-12-10: `BETTER_AUTH_SECRET` (Secret), a different random 32-byte value each for Production and Preview, and `BETTER_AUTH_URL` (Config) `https://app.aposdsu.org` for Production only, so previews use their own address. Changing a `BETTER_AUTH_SECRET` signs everyone out of that environment. Added 2026-12-10 for Production only, all Secret: `GOOGLE_INTERNAL_CLIENT_ID`, `GOOGLE_INTERNAL_CLIENT_SECRET` (the internal project's OAuth client), `GOOGLE_API_KEY` (its Drive-only API key) and `GOOGLE_TOKEN_ENCRYPTION_KEY` (a random 32-byte value, not used since 2026-12-24 and deleted a release later). To add, for Production, all Secret: `GOOGLE_SENDING_ACCOUNT`, `GOOGLE_CALENDAR_ACCOUNT` and `GOOGLE_FILES_ACCOUNT`, which `pnpm google-account` makes (`docs/setup-accounts.md`, section 9). Added 2026-12-22 for Production: `GOOGLE_MEMBERS_CLIENT_ID`, `GOOGLE_MEMBERS_CLIENT_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `POSTHOG_API_KEY`, `POSTHOG_PROJECT_ID`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` and `GITHUB_APP_REPOSITORY`. The backup bucket's keys are GitHub secrets, never Vercel variables. Development values aren't in Vercel; each person keeps their own in `.env.local`. The project has the domain `app.aposdsu.org` (added 2026-12-09), through an A record in Cloudflare set to DNS only. `services@` has its own free Hobby account, with no projects yet. See "Vercel" below | Every environment variable the app needs lives here | See "Vercel" below |
| Neon | Organization **APOSDSU**, signed up as `services@`, directly with Neon (never through Vercel's marketplace, which can't move). Two projects in **AWS US East 1 (N. Virginia)**, next to Vercel's default region (a project's region can't change later): **aposdsu-app** (production) and **aposdsu-app-dev** (local development and previews). Each has Postgres 18, and the app uses Neon's default database, `neondb`, so the name never has to change with the app's name. (An empty database named `hq` was made in each on 2026-12-09 and isn't used.) Production compute is fixed at 0.25 minimum and 0.25 maximum. Neon's extra services (object storage, functions, AI gateway, realtime, its hosted Better Auth) are all off: the app runs Better Auth itself and keeps files in R2 | The database addresses, a Neon API key | Swap the card, if it's on the paid plan |
| Cloudflare (R2, and private messages later) | Signed up as `services@`, which owns the account. Kingsley's personal login is a member as **Super Administrator**, so he can manage it, including billing, from his own login. Kingsley's card is on it. The account is named **APOSDSU**, and `services@` has two-step sign-in. R2 is on (subscribed 2026-12-09, $0 a month plus use beyond the free allowance), with three private buckets. Two were made 2026-12-09, location Automatic (Western North America): `aposdsu-app-files` (production), which takes uploads only from `https://app.aposdsu.org`, and `aposdsu-app-files-dev` (previews and local development). `aposdsu-app-backups` holds the nightly backups and deletes each after 30 days. A **$1 budget alert**, checked as on 2026-12-22, emails both `services@` and Kingsley's personal login, because R2 has no spending cap. Keys are account-level API tokens, not personal ones. For private messages: the `workers.dev` name is `aposdsu`, and the token `app-messages-deploy` (Workers: Admin, this account only) is in the GitHub environment `messages-live` with the two shared secrets (2026-12-23). The Workers will be `app-messages` (live) and `app-messages-dev` (previews), with the private buckets `app-messages-files` and `app-messages-files-dev` | The account id, R2 access keys | Swap the card. Kingsley leaves, if he no longer needs it |
| Upstash (QStash) | Signed up as `services@`. No "team": a team's owner can never be changed | The QStash token and signing keys | Nothing |
| PostHog | Organization **APOSDSU** (renamed 2026-12-09 from the sign-up default), owned by `services@`, with one project, **Default project** (ID 805563), US Cloud, Free plan with no card. Products: Product Analytics, Session Replay, Web Analytics and Error Tracking. Feature Flags off: the app's feature switches live in its own database. Settings below. Kingsley's personal login is an **Admin** | The project token (write-only, safe in public code) | Nothing |
| Google Cloud | Two projects in the chapter's organization, created as `services@`: **APOSDSU App internal** (ID `aposdsu-app-internal`) and **APOSDSU App members** (ID `aposdsu-app-members`). `services@` and Kingsley's chapter account are each Owner of both, so one account having a problem can't lock anyone out. No billing account. APIs on (2026-12-09): Gmail, Google Calendar, Google Drive and Google Picker in the internal project; Google Calendar in the members project. The internal project's Google Auth Platform was set up on 2026-12-10 as `services@`: app name "APOSDSU App internal", audience Internal, support and contact email `services@app.aposdsu.org`. It has a Web application OAuth client "App internal", with the live site's origin set and `http://127.0.0.1:4180/approved` to add as its return address (the live site's old one can go once the version that used it is gone), and an API key "App shared-file check" restricted to the Google Drive API. The members project's app is external and named "APO SDSU App", with support email `support@app.aposdsu.org`, its logo, the About and privacy links and the domain `aposdsu.org` saved (2026-12-22). It isn't published, and Google's branding check hasn't been sent (#62). Its sign-in client has both return addresses, for signing in and for connecting a calendar. IDs can't change; display names can | Google sign-in ids and secrets, the API key | Nothing |
| Domain: `aposdsu.org` | Registered at Cloudflare, which also runs its DNS (checked in the public records, 2026-12-25). Paid until 2029-05-24. Owned by Kingsley's personal login (confirmed by Kingsley, 2026-12-25), not by `services@`, which owns the app's Cloudflare account | Nothing | Kingsley moves it to the chapter's Cloudflare account. Until then the app's address and the chapter's email depend on Kingsley's own login |
| Google Search Console | Domain property `aposdsu.org`, verified by a DNS TXT record on 2026-12-09, with `services@` as its verified owner. It covers `app.aposdsu.org`, which Google's branding check needs | Nothing | Nothing |

### Not confirmed yet

Steps suggested during setup that nobody has confirmed. Tick them off here once done:

- GitHub: the bug report App is installed on this repository, with only the access `docs/setup-accounts.md` gives it. Not checked.
- Google Cloud: the members project's **Data access** lists the permissions `docs/setup-accounts.md` names. Not checked.
- Google Cloud: both projects list Kingsley's chapter account as Owner under its new address. Not checked.
- Optional: Kingsley's personal login invited to Neon's APOSDSU organization.

### Private messages

Where the setup stands on 2026-12-24. The steps are in `docs/setup-accounts.md`, section 12. Update this as each is done.

| Step | What | State |
|---|---|---|
| 1 | The `workers.dev` name, `aposdsu` | Done 2026-12-23 |
| 2 | The buckets `app-messages-files` and `app-messages-files-dev`, private | Done 2026-12-23, with public access off |
| 3 | The token `app-messages-deploy` | Done 2026-12-23 |
| 4 | The GitHub environment `messages-live` | Done 2026-12-23: only `main` can use it, and its three secrets are in |
| 5 | `MESSAGES_URL` and `MESSAGES_SECRET` in Vercel, for Production and Preview | All four are there by name (2026-12-24) |
| 6, 7 | The usage token, and `CLOUDFLARE_ANALYTICS_TOKEN` in Vercel | Done, seen in Vercel for Production 2026-12-24 |
| 8 | The GitHub environment `messages-restore` | Done, seen 2026-12-24. Used for the restores on 2026-12-29 |
| | The load test on Cloudflare, and the first deploy | Load test done 2026-12-24. Both copies online 2026-12-25 |

### PostHog settings

Set at sign-up, before any data arrives, as `docs/adr/0015-recording-how-members-use-hq.md` requires:

- Autocapture and heat maps on. Web vitals off: not part of the plan, and it adds a script and events.
- Session replay on. Console log capture off: the browser console can hold personal data. Canvas capture off.
- Minimum visit length 2 seconds.
- Masking: web set to mask all text and inputs; mobile set to always mask all text and all images.
- Client IP addresses discarded.
- No data sources connected, and the setup wizard and GitHub connection skipped: the engineers add PostHog by hand with the privacy rules.
- Still to set once the live site exists: the 3 heat map pages, and the channel for error alerts.

### Vercel

The app's project stays on Kingsley's own Vercel account, because if it outgrows the free Hobby plan, he pays for Pro.

- `services@` has its own free Vercel account from the start. Hobby has no teams, so it can't be a member of Kingsley's project while the app is on Hobby. It's used once, early on, to test with an empty project whether Vercel's transfer request works between two free accounts; Vercel's docs don't say.
- **If the app stays within Hobby,** the project transfers to `services@` at handover. If the test showed transfers don't work, the project is recreated there instead: connect the same GitHub repo, re-enter the environment variables, add the domain. That takes about 30 minutes and loses nothing, because the code lives in GitHub and the data in Neon and R2. The keys we made ourselves must be typed in unchanged, and Vercel doesn't show them, so they have to be in the password manager first (`docs/environment-variables.md`, "Keep these in the password manager").
- **If the app outgrows Hobby,** it moves to Kingsley's Pro team, and `services@` joins that team as a Viewer, which is free and read-only, so the chapter can always see what's running. At handover it becomes an Owner ($20 a month for that seat) and Kingsley leaves. If Kingsley's Pro team holds his own projects too, the project moves into a chapter-owned Pro team instead.
- Kingsley's own Vercel login never changes.

## When the name and address are final

The app's name and its website address (`app.aposdsu.org` for now, decided 2026-12-09 in place of `hq.aposdsu.org`) may change. The email addresses stay on `app.aposdsu.org` whatever the name. The website shares that name with the email records, so its DNS record is Vercel's **A record**, never a CNAME, which can't sit beside MX records. The app keeps the name and address in settings, never in its code, a check in CI (added with the project setup, #21) fails if anyone writes the address into the code, and the reviewer checks the name always comes from settings. Changing them later:

1. In Vercel, add the new address to the project and set the old one to redirect to it.
2. Update the app's settings and environment: its address, its name, and the Google sign-in return addresses in both Google Cloud projects.
3. Send Google's branding check again (a new name, home page or privacy notice address all need it). It usually takes 2 to 3 business days, and the approved version stays live meanwhile, so members never see Google's warning screen.

None of this needs to wait for the name: Google's first branding check goes ahead under the current name. It hasn't been sent yet (2026-12-22, #62).

## Handing the app over

When someone else takes over maintaining the app:

1. Hand over `services@` through its position's transition task: the incoming maintainer changes its backup phone, backup email, two-step sign-in and password.
2. Swap the card on each paid service.
3. Move Vercel as "Vercel" above says.
4. Kingsley leaves Cloudflare, PostHog, Neon and the Google Cloud projects' owners, if he no longer needs them.
5. Update this file: who owns each service now.

## Sources

Checked on the providers' own pages, 2026-12-04, and the Google Workspace and Google Cloud pages on 2026-12-09:

- [Vercel: transferring projects](https://vercel.com/docs/projects/transferring-projects), [claiming deployments](https://vercel.com/docs/deployments/claim-deployments), [Hobby plan](https://vercel.com/docs/plans/hobby), [Pro plan seats](https://vercel.com/docs/plans/pro-plan), [redirecting domains](https://vercel.com/docs/domains/working-with-domains/deploying-and-redirecting)
- [Neon: transferring projects](https://neon.com/docs/manage/orgs-project-transfer), [organizations](https://neon.com/docs/manage/orgs-manage)
- [Cloudflare: changing the Super Administrator](https://developers.cloudflare.com/fundamentals/subscriptions-and-billing/change-super-admin/), [account-owned tokens](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/)
- [Upstash: teams](https://upstash.com/docs/common/account/teams)
- [PostHog: access control](https://posthog.com/docs/settings/access-control)
- [Google Workspace: adding a secondary domain](https://knowledge.workspace.google.com/admin/domains/add-a-user-alias-domain-or-secondary-domain), [changing the primary domain](https://support.google.com/a/answer/7009324)
- [Google Cloud: the organization's display name follows the primary domain](https://docs.cloud.google.com/resource-manager/reference/rest/v3/organizations)
- [Google: brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification), [OAuth app branding](https://support.google.com/cloud/answer/13464018)
