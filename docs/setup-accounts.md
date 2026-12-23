# Setting up a chapter's accounts and secrets

Step-by-step setup of every outside account the app needs, written so any chapter can follow it for its own copy. Each step says what to choose and why. APOSDSU's actual names and settings are in `docs/accounts.md`; use it as a worked example.

Names only: values go straight into Vercel, or into your own `.env.local` when running the app on your computer, and never into git, a ticket, a pull request or a chat. To see which variables are missing on your computer, run `python3 scripts/agency/check_env.py`. It prints names only, never values.

## Before you start

Pick these once and use them everywhere:

| Placeholder | What it is | APOSDSU's |
|---|---|---|
| `<domain>` | Your chapter's own domain, primary in its Google Workspace | `aposdsu.org` |
| `<Chapter>` | The chapter's short name, for organization names | `APOSDSU` |
| `<slug>` | A lowercase name for projects | `aposdsu-app` |
| `<site>` | The app's web address | `app.aposdsu.org` |

Don't put the app's working name in any of them: the name may change, and some IDs (Google Cloud project IDs, Neon regions) can never be changed.

You need: a Google Workspace admin login for the chapter, access to the chapter's DNS, and a card for the services that ask for one (Cloudflare does). Allow about two hours, in this order. Google Cloud and Search Console can come last, but Google's branding check waits on them, so don't leave them long.

## 1. Google Workspace: domain and the app's accounts

As a Workspace admin, in the Google Admin console:

1. **Check the primary domain.** Under **Account › Domains › Manage domains**, `<domain>` should be the primary domain. Google Cloud's organization takes the primary domain's name. If it isn't primary, and it's listed as a secondary domain, choose **Make primary**. Existing accounts keep their addresses; new ones default to the new domain. The Google Cloud organization's name follows within a few days. If it's a domain alias, there's no **Make primary**: an alias has to be removed and added back as a secondary domain first, which stops mail to its addresses meanwhile.
2. **Add `app.<domain>` as a secondary domain** (not an alias), on the same page. It's a subdomain that doesn't name the app, so its addresses never need renaming. Google shows a verification record: add it in your DNS.
3. **Set up email for `app.<domain>`:** Google's MX record (`smtp.google.com`), an SPF record (`v=spf1 include:_spf.google.com ~all`), DKIM (**Apps › Google Workspace › Gmail › Authenticate email**, then add the record and press **Start authentication**) and a DMARC record. If the website uses `app.<domain>` too, as APOSDSU's does, its record must be Vercel's A record, never a CNAME, which can't sit beside MX records.
4. **Create four users** on `app.<domain>`: `services@`, `notifications@`, `calendar@` and `files@`. Turn on two-step sign-in for each, and keep their passwords in the chapter's password manager.
   - `services@` is the login for every outside service except Vercel. It's the position account of whoever maintains the app, so the whole setup changes hands with it, and nothing has to move at handover.
   - `notifications@` sends the app's email, `calendar@` owns its calendars, and `files@` uploads shared files (section 9).

## 2. Cloudflare (file storage, and private messages later)

1. Sign up at dash.cloudflare.com as `services@`. It owns the account.
2. Under **Manage account › Members**, invite the maintainer's own login with **Super Administrator** on the entire account. Super Administrator is the only role that can manage billing and members, so the maintainer can run everything from their own login.
3. From the maintainer's login, add the card under **Billing**. R2 asks for one even on the free allowance.
4. Under **Account settings › General**, rename the account to `<Chapter>`. Otherwise it shows as "Services@…'s Account" next to the maintainer's own accounts.
5. If `services@` signed up with a password rather than through Google, turn on two-step sign-in under its **User settings › Authentication**.
6. Turn on R2, then set a **$1 budget alert** under **Billing**. R2 has no spending cap, so the alert is how you find out it has started charging. Alerts go to `services@`'s inbox, so forward them to the maintainer.
7. Make API tokens at the **account** level (**Manage account › Account API tokens**), never under a person's profile, so they keep working when people leave.
8. **The backup bucket.** A GitHub Actions workflow backs up the production database every night into its own bucket (`docs/adr/0005-background-jobs.md`):
   1. **R2 › Create bucket**. Name `<slug>-backups`, location **Automatic**, storage class **Standard**. Leave public access and the `r2.dev` address off: the bucket stays private.
   2. In the bucket, open **Settings › Object lifecycle rules › Add rule**. Name it `Delete after 30 days`, apply it to every object (no prefix), and set it to delete objects 30 days after upload. Save. Keep the default rule that ends unfinished uploads after 7 days.
   3. **R2 › Manage API tokens › Create Account API token**. Name it `<slug>-backups`, with permission **Object Read & Write**, **Apply to specific buckets only**: `<slug>-backups`, and no expiry. Copy the **Access Key ID** and **Secret Access Key** straight into the GitHub secrets in section 10: the secret is shown once. This token is separate from the app's own, so the app can never read or delete backups, and the backup can't touch the files buckets.
9. **The files buckets.** The app keeps its files in `<slug>-files` for the live site and `<slug>-files-dev` for previews:
   1. **R2 › Create bucket** for each, with location **Automatic** and storage class **Standard**. Leave public access and the `r2.dev` address off: the app shares files through links that expire.
   2. Make the app's token as in step 7, with permission **Object Read & Write** on these two buckets only. Its keys go into Vercel (section 10).
   3. Browsers may upload to a bucket only from an address it allows. In `<slug>-files`, open **Settings › CORS Policy › Add CORS policy › JSON**, replace what's there with what `node scripts/storage-cors.ts` prints, and click **Save**. It allows only the live address in `agency.json` (`production_url`). If that address changes, do this step again.
   4. Don't use that rule on `<slug>-files-dev`: it allows only the live site. To try uploads from a preview or your own computer, give that bucket a rule of its own with that address.

## 3. Neon (the database)

1. Sign up at neon.com as `services@`, directly with Neon. Never create it through Vercel's marketplace: a database made there can't be moved to another account.
2. Organization name: `<Chapter>`. The purpose question only tailors Neon's onboarding.
3. Create the production project:
   - Name `<slug>`.
   - Region **AWS US East 1 (N. Virginia)**, next to Vercel's default region. A project's region can't be changed later.
   - Postgres on, the newest Postgres version offered. Keep Neon's default database name, `neondb`: it's never shown to anyone, and a name tied to the app would go stale if the app is renamed.
   - Leave every other service off (object storage, functions, AI gateway, realtime, Better Auth). The app runs Better Auth itself and keeps files in Cloudflare R2.
4. In the production project's compute settings, set both the minimum and maximum size to **0.25**, so it can't use up the free plan's hours faster.
5. Create a second project, `<slug>-dev`, with the same choices. It serves local development and Vercel previews, so they never spend production's hours.
6. Optionally, invite the maintainer's own login to the organization.

## 4. PostHog (how members use the app, and errors)

1. Sign up at posthog.com as `services@`, on **US Cloud**. Organization `<Chapter>`, project `<slug>`.
2. Products: **Product Analytics**, **Session Replay**, **Web Analytics** and **Error Tracking**. Leave Feature Flags off: the app's feature switches live in its own database.
3. Skip the setup wizard and don't connect GitHub. The wizard would add PostHog's default setup, without the app's privacy rules.
4. Configuration: autocapture and heat maps on, web vitals off.
5. Enable Session Replay.
6. Skip connecting data sources. Connecting the database would copy members' names into PostHog, which the app never tells who a member is.
7. Plan: **Free**, with no card. It stops collecting at an allowance and never charges.
8. Then, in **Settings**:
   - Search **IP**, and turn on discarding client IP data.
   - **Session replay**: console log capture off, canvas capture off, minimum duration 2 seconds. Under privacy and masking, set web to mask all text and inputs, and turn on both "always mask" switches for mobile apps. Leave trigger groups and the URL blocklist empty; the app's code decides which pages are recorded.
   - **Organization › Members**: invite the maintainer's own login as Admin, and anyone else who should watch recordings as Member.
   - **Personal API keys** (under your account's settings): create one named `<slug>-sourcemaps`, scoped to this project, with only **Error tracking: Write**. It goes into Vercel as `POSTHOG_API_KEY`, and the project's number from **Settings › Project** as `POSTHOG_PROJECT_ID`, both for Production. Each production build uses them to upload source maps, so errors point to the right line of code.
9. Later, once the site is live: pick the 3 heat map pages, and the channel for error alerts.
10. Then check that errors arrive: signed in as the system admin on the live site, open `/system/error-check` and press each button. Each one causes one error on purpose and changes nothing. It should show in PostHog under **Error tracking** within a few minutes, named "Error check: ...".

## 5. Upstash (background jobs)

Sign up at upstash.com as `services@`. Don't create a team: a team's owner can never be changed. Nothing else: QStash comes with the account, and the engineers set it up when the app needs it.

## 6. Vercel (hosting)

1. The app's project goes on the maintainer's own account, connected to the chapter's GitHub repository, because the maintainer pays for Pro if the app ever outgrows the free plan.
2. Also sign up a free Hobby account as `services@`, and skip importing a project. It's where the project moves at handover (`docs/accounts.md`, "Vercel").
3. Add the firewall's one rate-limit rule, which stops floods of sign-in and password-reset requests before they reach the database (`docs/adr/0012-security-defaults-for-launch.md`). In the project, open **Firewall › Configure › New Rule**:
   - Name: `Sign-in and password reset`.
   - **If** Request Path **Matches Expression** `^/api/auth/(sign-in|request-password-reset|reset-password)`.
   - **And** Method **Equals** `POST`.
   - **Then** **Rate Limit**: Fixed Window, 60 seconds, 30 requests, keyed by IP address, and when it's exceeded, **Too Many Requests (429)**.
   - Save, then press **Review Changes** and **Publish**.

   30 a minute is looser than the app's own limits (3 sign-ins every 10 seconds and 3 reset emails a minute, per address), so in normal use the app's own message comes first, and the firewall only catches floods. Members on the same campus Wi-Fi share one address, which is why it isn't tighter.

## 7. Google Cloud (signing in with Google, email, calendars)

Sign in at console.cloud.google.com as `services@`. Don't start the free trial or add billing; nothing here needs it.

1. Create a project named **`<Chapter>` App internal**, ID `<slug>-internal`, with the chapter's organization selected (never "No organization": an internal project only works inside it). It holds the app's own accounts.
2. Create **`<Chapter>` App members**, ID `<slug>-members`, in the same organization. It's for members signing in with Google and connecting their calendars, and it goes through Google's branding check.
3. In each project, under **IAM & Admin › IAM › Grant access**, add the maintainer's own chapter account with the role **Owner**, so one account having a problem can't lock anyone out.
4. Under **APIs & Services › Library**, enable the **Gmail API**, **Google Calendar API**, **Google Drive API** and **Google Picker API** in the internal project, and the **Google Calendar API** in the members project. Only a project owner can do this; the app's own Google accounts aren't needed until they're connected in the app.

If Google won't let `services@` create projects in the organization, a Workspace admin gives it the **Project Creator** role on the organization (**IAM & Admin › IAM**, with the organization selected).

## 8. Google Search Console (proof the chapter owns its domain)

Google's branding check needs the domain verified by an owner of the members project.

1. Go to search.google.com/search-console as `services@`, choose **Add a website**, then **Domain**, and enter `<domain>`. One domain property covers every subdomain, the app's address included.
2. Under **Instructions for**, choose **Any DNS provider**. Copy the TXT record into your DNS, then press **Verify**. If it doesn't verify straight away, try again later; DNS can take a while.

Don't use the shortcut that signs in to your DNS provider for you: it gives Google access to that whole account.

## 9. The files account and shared drive (shared file uploads)

The app uploads shared files into the chapter's Google Drive as its own account. As a Workspace admin:

1. Give `files@app.<domain>` the app's name as its first name and "Files" as its last name. Nobody signs in to it day to day.
2. In Google Drive, create a shared drive (or use an existing chapter shared drive) and add `files@app.<domain>` as a **Content manager**.
3. Check that link sharing outside the chapter is allowed: in the Admin console, **Apps › Google Workspace › Drive and Docs › Sharing settings**, sharing outside `<domain>` must be on, with "anyone with the link" allowed. Shared files already need this.
4. Once the app is running, an admin opens **Settings › Google connection**, types the addresses of the app's three accounts under **Account addresses** and saves them. Then they press **Continue with Google** beside each account, signing in to Google as that account. **Don't connect the calendar account yet:** the app doesn't ask Google for everything it needs to move events from one calendar to another.
   - **To change the calendar account,** first try giving the calendars to the new account by hand, before changing its address in the app: in Google Calendar, as the old account, open each calendar's **Settings and sharing**, share it with the new account, then choose **Transfer ownership** beside it. The new account accepts from an email, within 60 days, and both accounts must be in the same organization ([Google's help](https://support.google.com/calendar/answer/78739)). This should keep the calendars and their links, but it hasn't been tested with the app. Without it, the app can't change the calendars it already made. Either way, a calendar someone shared privately with the old account can't be read until its owner shares it with the new one: that calendar's page in **Settings › Calendars** says so, and **Try again** there names the address to share it with.
   - **If the chapter later stops using one of these accounts,** first save the new address there and connect it. Then sign in to Google as the old account, open myaccount.google.com/linkedapps, choose **Access to your Google Account**, then the app, then **See details**, and press **Remove access**. Leave it if that Google account still does one of the app's other two jobs: removing it stops those too. The app stops using the old account by itself, but reconnecting replaces the access it had stored without ending it at Google.
5. Sign in as the system admin, open **Settings › Uploads**, and under "Shared file uploads" choose **Choose folder…**. Sign in to Google as `files@app.<domain>` and pick (or create) the shared files folder in that shared drive. Until then, uploading to shared files says it isn't set up; picking files from Drive still works.

The app only ever sees the files it uploads or that someone picks for it, never the rest of the chapter's Drive.

## 10. Keys: in Vercel, and on your computer

Each service's keys go into Vercel's environment variables, under **Settings › Environment Variables › Add Environment Variable**: the production values for **Production**, the `<slug>-dev` values for **Preview**. Passwords, keys and tokens are type **Secret**; names and IDs that aren't secret (`NEON_PROJECT_ID`, `R2_ACCOUNT_ID`, `R2_BUCKET`, `NEXT_PUBLIC_POSTHOG_HOST`, `POSTHOG_PROJECT_ID`) are type **Config**. Development values aren't kept in Vercel: each person puts them in their own `.env.local`.

To run the app on your own computer, copy `.env.example` to `.env.local` and fill in only what the feature you're working on needs, always with development values: the `<slug>-dev` database, never production. Tests don't need any keys: they run on PGlite, a database inside the test process. PostHog doesn't load on your computer at all. Run `python3 scripts/agency/check_env.py` to see which names are still missing. Put `.env.local` in the main checkout: `.worktreeinclude` copies it into every new worktree an agent works in. `vercel env pull` can't fill it: Secret-type values can't be read back out of Vercel, and development values aren't kept there.

What your computer needs, and when:

- **Nothing yet.** No code reads these keys until the database ticket lands, and tests never need them.
- **Database:** `DATABASE_URL` and `DATABASE_URL_UNPOOLED` from `<slug>-dev`, copied from Neon's **Connect** box the same way as for Vercel.
- **Sign-in:** `BETTER_AUTH_SECRET`, any random value of your own (`openssl rand -base64 32`), and `BETTER_AUTH_URL=http://localhost:3000`.
- **Background jobs:** none. Run QStash's local server (`npx @upstash/qstash-cli dev`), which prints its own `QSTASH_URL`, token and signing keys.
- **Files:** when the uploads ticket lands, make a second R2 Account API token limited to `<slug>-files-dev` only, so a laptop can never touch the production bucket, with `R2_BUCKET=<slug>-files-dev`.
- **PostHog:** none.
- **HQ's Google accounts:** none. Tests use a fake Google (`tests/acceptance/fake-google.ts`).

In production the app refuses to start unless `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEON_API_KEY`, `NEON_PROJECT_ID` and the four `QSTASH_*` variables are all set, and it refuses the test-only settings, such as `APP_SWITCHES` and `APP_TEST_PAGES` (`server/features/startup.ts`). A failed start shows in the deployment's logs with the missing names.

The names, decided 2026-12-09 so keys can go in before the code that reads them. They're each provider's usual names. Code reads these names and no others; a ticket that needs a new one adds it here and to `.env.example` in the same pull request.

| Variable | What it is | Where to find it | Production | Preview |
|---|---|---|---|---|
| `DATABASE_URL` | Pooled database address | Neon › project › **Connect**, pooling on | `<slug>` | `<slug>-dev` |
| `DATABASE_URL_UNPOOLED` | Direct database address, for migrations | Neon › **Connect**, pooling off | `<slug>` | `<slug>-dev` |
| `BETTER_AUTH_SECRET` | Signs session cookies, and marks the APOonline ID of a deleted account. Changing it signs everyone out, and an APOonline import stops recognising people whose accounts were deleted: its preview warns when a row has the same name as one of them, so check those rows before importing | Make one: `openssl rand -base64 32` (a different one for each environment) | Yes | Yes |
| `BETTER_AUTH_URL` | The app's address, for sign-in links and cookies | The production address; for Preview, leave it unset and Better Auth uses the address of the request | Yes | No |
| `NEON_API_KEY` | Reads the database's compute hours for the System page and the hours alert | Neon › project settings › **API keys**, a key for the production project only | Yes | No |
| `NEON_PROJECT_ID` | Which project the hours alert watches | Neon › production project › **Settings** | Yes | No |
| `QSTASH_URL`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | Background jobs | Upstash › **QStash › US Region** (pick the region next to the database), shown together; `QSTASH_URL` isn't secret | Yes | No: previews don't run scheduled jobs |
| `R2_ACCOUNT_ID` | Cloudflare account | Cloudflare › **R2** overview | Yes | Yes |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | An account-level R2 token with Object Read & Write on the app's buckets only | Cloudflare › **R2 › Manage API tokens** (the secret is shown once) | Yes | Yes |
| `R2_BUCKET` | The files bucket | The bucket's name | `<slug>-files` | `<slug>-files-dev` |
| `NEXT_PUBLIC_POSTHOG_KEY` | PostHog project token (public) | PostHog › **Settings › Project** | Yes | No: PostHog only runs on the live site |
| `NEXT_PUBLIC_POSTHOG_HOST` | `https://us.i.posthog.com` | Fixed for US Cloud | Yes | No |
| `POSTHOG_API_KEY` | Personal key that uploads source maps at each production build (secret) | PostHog › your account › **Personal API keys**, scoped to the project with only Error tracking: Write | Yes | No: only production builds upload |
| `POSTHOG_PROJECT_ID` | Which PostHog project the source maps go to | PostHog › **Settings › Project**, the project's number | Yes | No |
| `CHAPTER_NAME` | The chapter's short name; the app is called "<name> App" on the About page and privacy notice. Type **Config** | Your choice, such as `APO` | Yes: the live site won't build without it | Yes, the same value |
| `CHAPTER_CONTACT_EMAIL` | The address the About page and privacy notice give for questions and deletion requests. Type **Config** | The support Google Group (decision 22 in the Decisions needed issue) | Yes: the live site won't build without it | Yes, the same value |
| `GOOGLE_INTERNAL_CLIENT_ID`, `GOOGLE_INTERNAL_CLIENT_SECRET` | The internal project's OAuth client, which HQ's own accounts (`notifications@`, `calendar@`) connect through. The id isn't secret (type **Config**); the secret is | Google Cloud › project `aposdsu-app-internal` › **APIs & Services › Credentials** › the Web application OAuth client (the secret is shown once). Under **Authorized redirect URIs** add `https://app.<domain>/api/google/callback` (and `http://localhost:3000/api/google/callback` for your own computer). Under **Authorized JavaScript origins** add `https://app.<domain>` (and `http://localhost:3000`), and enable the **Google Picker API** in the project: officers pick shared files with Google's picker, signed in through this client. Without the client, "Continue with Google" on the Google connection screen says it couldn't connect | Yes | No: previews don't send email or change calendars |
| `GOOGLE_TOKEN_ENCRYPTION_KEY` | Encrypts the refresh tokens of HQ's own Google accounts. Changing it means connecting every account again | Make one: `openssl rand -base64 32` (a different one for each environment) | Yes | No |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | The pair push notifications are signed with, so phones accept them only from HQ. The public one isn't secret (type **Config**); the private one is. Without them, Notification settings doesn't offer push. Keep them for good: after a change, every member has to turn push off and on again on each device | Make a pair in a terminal: `pnpm exec web-push generate-vapid-keys` | Yes, before the `push-notifications` switch goes on | No |
| `GOOGLE_API_KEY` | The internal project's API key, which reads a Drive file anyone can open: when an officer adds a shared file by link, and for the daily shared-file check (#143) | Google Cloud › `aposdsu-app-internal` › **APIs & Services › Credentials › Create credentials › API key**, restricted to the Google Drive API | Yes | No |
| `GITHUB_APP_ID` | Which GitHub App files bug reports | The `aposdsu` organization › **Settings › Developer settings › GitHub Apps** › the app: **App ID**. The app is installed only on this repository, with **Issues: Read and write** and nothing else. Type **Config** | Yes | No |
| `GITHUB_APP_PRIVATE_KEY` | Signs HQ's requests to GitHub. The whole `.pem` file's text | The same page › **Private keys › Generate a private key** | Yes | No |
| `GITHUB_APP_REPOSITORY` | Where bug reports are filed, as `owner/name`. Type **Config** | The repository the app is installed on | Yes | No |
| `GOOGLE_MEMBERS_CLIENT_ID`, `GOOGLE_MEMBERS_CLIENT_SECRET` | The members project's OAuth client, which members connect their own Google Calendar and sign in with Google through (#113). The id isn't secret (type **Config**); the secret is. Without them, "Connect Google Calendar" says it couldn't connect | Google Cloud › project `<slug>-members` › **APIs & Services › Credentials › Create credentials › OAuth client ID**, type **Web application**. Under **Authorized redirect URIs** add `https://app.<domain>/api/auth/callback/google-calendar` (and `http://localhost:3000/api/auth/callback/google-calendar` for your own computer). Under **Data access**, add the scopes `.../auth/calendar.calendarlist.readonly` and `.../auth/calendar.events.readonly` | Yes | No: each preview has its own address, which Google won't accept as a redirect |

### The nightly backup's secrets, in GitHub

The backup runs in GitHub Actions (`.github/workflows/backup.yml`), not in the app, so its keys are **GitHub repository secrets**, never Vercel variables. In the repository, open **Settings › Secrets and variables › Actions › New repository secret** and add each one, named exactly as below. They're all secrets, even the ones that aren't, because GitHub hides a secret's value wherever it would show in the public logs. Named 2026-12-10 with ticket #58.

| Secret | What it is | Where to find it |
|---|---|---|
| `BACKUP_DATABASE_URL` | The production database's direct address, which the backup reads | Neon › `<slug>` › **Connect**, pooling off: the same value as production's `DATABASE_URL_UNPOOLED` |
| `BACKUP_PASSPHRASE` | Encrypts every backup. Without it no backup can be read, so keep a copy in the chapter's password manager too | Make one: `openssl rand -base64 32` |
| `R2_ACCOUNT_ID` | Cloudflare account | Cloudflare › **R2** overview: the same value as the Vercel variable |
| `BACKUP_R2_BUCKET` | The backup bucket | `<slug>-backups` |
| `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY` | The `<slug>-backups` token: Object Read & Write on the backup bucket only | Section 2, step 8 |

The app itself needs none of these. Each backup it finishes is written into the production database, and the daily sweep reports to error tracking when the newest one is more than 48 hours old. To restore a backup, follow "Restoring a backup" in the README.

Google sign-in (`google-sign-in`) uses that same members project client and the same two variables. Without them, "Continue with Google" says it couldn't connect. Before it can be tried with a real Google account, add `https://app.<domain>/api/auth/callback/google` (and `http://localhost:3000/api/auth/callback/google` for your own computer) under **Authorized redirect URIs** on that client, and under **Data access** add the scopes `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`. No new variable is needed.

### The preview token, in GitHub

Agent branches don't deploy on push; a GitHub Actions workflow (`.github/workflows/preview.yml`) builds their previews with the Vercel CLI instead (`docs/agents/platform.md`). It needs one GitHub repository secret, added the same way as the backup's:

| Secret | What it is | Where to find it |
|---|---|---|
| `VERCEL_TOKEN` | Lets the workflow create preview deployments | Signed in to Vercel as the account that owns the project, open **Account Settings › Tokens** (vercel.com/account/settings/tokens) and create one named `<slug>-github-previews`, scoped to the project's team, with the longest expiry offered. It's shown once: paste it straight into the GitHub secret |

The project and team IDs aren't secret, so they're written in the workflow. Until the secret is set, a preview run fails with a message pointing here. When the token expires, make a new one and replace the secret.

## 11. Design file password (`DESIGN_PASSWORD`)

Opens the design file inside the app: `/design` shows every screen, and `/design/live` opens straight into the clickable demo. Both work on a desktop and a phone. Without this variable both addresses show "Not found". Search engines are told to skip them, and nothing in the app links to them.

1. Choose a password you can type on a phone, such as four random words.
2. In Vercel, open the project, then **Settings**, then **Environment Variables**.
3. Add a variable named `DESIGN_PASSWORD` with the password as its value, for **Production** and **Preview**. If Vercel offers **Sensitive**, turn it on so the value can't be read back later.
4. Redeploy: a changed variable only reaches new deployments. Under **Deployments**, open the latest one and choose **Redeploy**.
5. Open `/design` on the site. The browser asks for a username and a password: type anything as the username (for example `admin`) and the password.

To change the password, edit the value and redeploy. To take the design file offline, delete the variable and redeploy.

To use it on your own computer, add `DESIGN_PASSWORD=` with a password of your choice to `.env.local`, then run `pnpm dev` and open `http://localhost:3000/design`.

## When you're done

Write your chapter's names and settings into its own copy of `docs/accounts.md`, the same day.
