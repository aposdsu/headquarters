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
   2. Make a token for each bucket as in step 7, with permission **Object Read & Write** on that bucket only. The live site's keys go into Vercel for Production, the previews' for Preview (section 10).
   3. Browsers may upload to a bucket only from an address it allows. In `<slug>-files`, open **Settings › CORS Policy › Add CORS policy › JSON**, replace what's there with what `node scripts/storage-cors.ts` prints, and click **Save**. It allows only the live address in `agency.json` (`production_url`). If that address changes, do this step again.
   4. Don't use that rule on `<slug>-files-dev`: it allows only the live site. To try uploads from a preview or your own computer, give that bucket a rule of its own with that address.
10. **Private messages** have steps of their own, for when the chapter wants them: section 12.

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
   - **Then** **Rate Limit**: Fixed Window, 60 seconds, 600 requests, keyed by IP address, and when it's exceeded, **Too Many Requests (429)**.
   - Save, then press **Review Changes** and **Publish**.

   Members on the same campus Wi-Fi share one address, so a whole meeting signing in at once has to fit. The app has its own limits by account, with its own messages, and the firewall only catches floods.

## 7. Google Cloud (signing in with Google, email, calendars)

Sign in at console.cloud.google.com as `services@`. Don't start the free trial or add billing; nothing here needs it.

1. Create a project named **`<Chapter>` App internal**, ID `<slug>-internal`, with the chapter's organization selected (never "No organization": an internal project only works inside it). It holds the app's own accounts.
2. Create **`<Chapter>` App members**, ID `<slug>-members`, in the same organization. It's for members signing in with Google and connecting their calendars, and it goes through Google's branding check.
3. In each project, under **IAM & Admin › IAM › Grant access**, add the maintainer's own chapter account with the role **Owner**, so one account having a problem can't lock anyone out.
4. Under **APIs & Services › Library**, enable the **Gmail API**, **Google Calendar API**, **Google Drive API** and **Google Picker API** in the internal project, and the **Google Calendar API** in the members project. Only a project owner can do this; the app's own Google accounts aren't needed until they're approved (section 9).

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
4. **Give the app its three accounts,** once it's online. Nobody does this in the app: a command on your computer asks Google, and you paste what it gives you into Vercel. About 20 minutes, in this order:
   1. **Google Cloud, 3 minutes.** Sign in at console.cloud.google.com as `services@`, choose the internal project, and open **Google Auth Platform › Clients**, then the web client. Under **Authorized redirect URIs**, press **Add URI**, type `http://127.0.0.1:4180/approved`, and press **Save**. Google says it can take from 5 minutes to a few hours to work.
   2. **The same page, 1 minute.** Press **Add Secret** and copy the new secret. The live site keeps using the older one. Leave the page open: it also shows the **Client ID**.
   3. **A terminal, 1 minute.** In the app's folder, on the newest `main`, run `pnpm install`, then `pnpm google-account`. Paste the client ID, then the secret, which doesn't show.
   4. **Each account, 2 minutes.** Type its address: `notifications@app.<domain>`, then `calendar@`, then `files@`. Google's page opens. Sign in as that account (**Use another account**), tick every box and press **Continue**. The terminal says the value is on your clipboard.
   5. **Vercel, 1 minute for each.** Open the project's **Settings › Environment Variables › Add Environment Variable**. The name is the one the terminal shows: `GOOGLE_SENDING_ACCOUNT`, `GOOGLE_CALENDAR_ACCOUNT` or `GOOGLE_FILES_ACCOUNT`. Paste the value, choose **Secret** and only **Production**, and save. Then press Enter in the terminal, which clears the clipboard and goes on to the next account.
   6. **Vercel, 5 minutes, mostly waiting.** Under **Deployments**, open the newest **Production** one and choose **Redeploy**.
   7. **The app, 1 minute.** Sign in as the system admin and open **System**. There's no **Google accounts** box: it shows only when an account isn't working, and then it says what to do.
   8. **The invitation test, 10 minutes, once.** Run `pnpm invitation-limit` with the same client ID and secret, and approve as `calendar@`. Give an email address of your own outside the chapter's domain, and how many guests to try. It sends one invitation for each, all to you, says how many Google took, and deletes its calendar.
   9. **Google Cloud, 1 minute.** On the client's page, press **Disable** on the secret from step 2, then delete it. Not the older one: the live site uses it.
   - **To change the calendar account,** first try giving the calendars to the new account by hand, before saving it in Vercel: in Google Calendar, as the old account, open each calendar's **Settings and sharing**, share it with the new account, then choose **Transfer ownership** beside it. The new account accepts from an email, within 60 days, and both accounts must be in the same organization ([Google's help](https://support.google.com/calendar/answer/78739)). This should keep the calendars and their links, but it hasn't been tested with the app. Without it, the app can't change the calendars it already made. Either way, a calendar someone shared privately with the old account can't be read until its owner shares it with the new one: that calendar's page in **Settings › Calendars** says so, and **Try again** there names the address to share it with.
   - **If the chapter later stops using one of these accounts,** first give the app the new one (steps 3 to 7). Then sign in to Google as the old account, open myaccount.google.com/linkedapps, choose **Access to your Google Account**, then the app, then **See details**, and press **Remove access**. Leave it if that Google account still does one of the app's other two jobs: removing it stops those too. The app stops using the old account by itself, but its access stays good at Google until you remove it.
5. Sign in as the system admin, open **Settings › Uploads**, and under "Shared file uploads" choose **Choose folder…**. Google only lets the app use a folder picked this way, so this one step is in the app. Sign in to Google as `files@app.<domain>` and pick (or create) the shared files folder in that shared drive. Until then, uploading to shared files says it isn't set up; picking files from Drive still works.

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
- **The app's Google accounts:** none. With `APP_MOCKS=1` the app gets three made-up ones that work from the first start, and tests use a fake Google. `.env.local` never needs a real one.

In production the app refuses to start unless `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEON_API_KEY`, `NEON_PROJECT_ID` and the four `QSTASH_*` variables are all set, and it refuses the test-only settings, such as `APP_SWITCHES` and `APP_TEST_PAGES` (`server/features/startup.ts`). A failed start shows in the deployment's logs with the missing names.

Every variable is in `docs/environment-variables.md`: what each one is for, where to find it, how to set up the client or token it comes from, and how to replace it. It uses APOSDSU's names, so put your own domain and `<slug>` in their place. Go through its tables in this order:

1. **Vercel:** every variable marked Vercel, for the environments it names.
2. **GitHub repository secrets:** the nightly backup's six, and `VERCEL_TOKEN`, which builds previews. Until they're set, those two jobs fail and say what's missing.
3. **GitHub environments `messages-live` and `messages-restore`:** only when you set up private messages (section 12).

Add each value we make ourselves to the chapter's password manager as you go, because neither Vercel nor GitHub shows it again.

## 11. Design file password (`DESIGN_PASSWORD`)

Opens the design file inside the app: `/design` shows every screen, and `/design/live` opens straight into the clickable demo. Both work on a desktop and a phone. Without this variable both addresses show "Not found". Search engines are told to skip them, and nothing in the app links to them.

1. Choose a password you can type on a phone, such as four random words.
2. In Vercel, open the project, then **Settings**, then **Environment Variables**.
3. Add a variable named `DESIGN_PASSWORD` with the password as its value, for **Production** and **Preview**. If Vercel offers **Sensitive**, turn it on so the value can't be read back later.
4. Redeploy: a changed variable only reaches new deployments. Under **Deployments**, open the latest one and choose **Redeploy**.
5. Open `/design` on the site. The browser asks for a username and a password: type anything as the username (for example `admin`) and the password.

To change the password, edit the value and redeploy. To take the design file offline, delete the variable and redeploy.

To use it on your own computer, add `DESIGN_PASSWORD=` with a password of your choice to `.env.local`, then run `pnpm dev` and open `http://localhost:3000/design`.

## 12. Private messages, in one sitting

Only when the chapter wants private messages. They run in a service of their own at Cloudflare, on its free plan, in two copies: one for members, and one for previews and the dev site. It costs $0. Allow about 40 minutes for everything, or 25 for "Needed to go online" alone.

You type every value yourself, straight into the page it belongs on. Nobody else needs to see one, and none ever goes in a chat, a ticket or a file. The links and names are APOSDSU's. What APOSDSU has done already is in `docs/accounts.md`, "Private messages": check those steps, and skip the ones that are right.

**You need** three sign-ins, open in one browser: Cloudflare, with the chapter's account chosen, GitHub, as an admin of the repository, and Vercel. And the chapter's password manager.

### Needed to go online

**First, make two passwords (3 minutes).** In Git Bash on Windows, or Terminal on a Mac, run `openssl rand -base64 32` twice. Save the results in the password manager as `MESSAGES_SECRET (live)` and `MESSAGES_SECRET (previews)`. They have to be different.

**At Cloudflare**

1. **Turn on Workers (3 minutes).** Open [**Workers & Pages**](https://dash.cloudflare.com/?to=/:account/workers-and-pages). If it asks for a plan, choose **Free**. Find **Your subdomain**. If it isn't the short name you want, select **Change** beside it. It becomes part of both addresses, `https://app-messages.<name>.workers.dev` and `https://app-messages-dev.<name>.workers.dev`, and changing it later breaks them.
   - *Check:* the page shows your name, ending in `.workers.dev`. APOSDSU's is `aposdsu`.
2. **Make two private buckets (4 minutes).** Open [**R2 object storage**](https://dash.cloudflare.com/?to=/:account/r2/overview) and select **Create bucket**. Name it `app-messages-files`, leave the location automatic and the storage class **Standard**, and select **Create bucket**. Then again, for `app-messages-files-dev`. They need no token and no CORS rule.
   - *Check:* both names are in the list. Open each one's **Settings**: **Public Development URL** isn't enabled, and **Custom Domains** is empty.
3. **Make the deploy key (4 minutes).** Open [**Account API tokens**](https://dash.cloudflare.com/?to=/:account/api-tokens) and select **Create Token**.
   1. Name it `app-messages-deploy`.
   2. Under **Permission policies**, start from scratch, choose the scope **Entire Account**, and pick one permission: **Workers**, with **Admin**. If your screen has no such choice, it's the older **Workers Scripts**, with **Edit**. Nothing else. It has to be Admin: a weaker one can't make a new Worker.
   3. Leave the expiration empty, so that deploys don't stop one day. Select **Review token**, then **Create token**.
   4. It's shown once. **Leave this tab open** until step 4 is done, and step 8 if you're doing that today. Whoever has this key could read members' messages, so it goes nowhere but there.
   - *Check:* the list has `app-messages-deploy`, with that one permission.

**At GitHub**

4. **Make the environment `messages-live` (6 minutes).** Open [**Settings › Environments**](https://github.com/aposdsu/headquarters/settings/environments). If `messages-live` is there already, open it. GitHub makes an empty one, open to every branch, when a workflow asks for it first. Otherwise click **New environment**, type `messages-live` and click **Configure environment**. **Do these in this order,** so that the keys are never within reach of another branch:
   1. In the dropdown under **Deployment branches and tags**, choose **Selected branches and tags**. Click **Add deployment branch or tag rule**, keep **Branch**, type `main`, and click **Add rule**.
   2. Leave **Required reviewers** off, or every deploy waits for a click.
   3. Under **Environment secrets**, click **Add environment secret** three times:

      | Name | Value |
      |---|---|
      | `CLOUDFLARE_DEPLOY_TOKEN` | The key from step 3 |
      | `MESSAGES_SECRET` | The live password |
      | `MESSAGES_SECRET_DEV` | The previews' password |

   - *Check:* the branch list says `main` and nothing else, and the three names are listed. GitHub never shows the values. On [**Settings › Secrets and variables › Actions**](https://github.com/aposdsu/headquarters/settings/secrets/actions), `R2_ACCOUNT_ID` is among the repository secrets: it's there since the backups were set up.

**At Vercel**

5. **Tell HQ where the service is (5 minutes).** Open the project's [**Environment Variables**](https://vercel.com/kingsley-ramos-projects/headquarters/settings/environment-variables). Add four entries, each for **one** environment only, and click **Save** after each:

   | Name | Environment | Type | Value |
   |---|---|---|---|
   | `MESSAGES_URL` | Production | Config | `https://app-messages.<name>.workers.dev` |
   | `MESSAGES_SECRET` | Production | Secret | The live password |
   | `MESSAGES_URL` | Preview | Config | `https://app-messages-dev.<name>.workers.dev` |
   | `MESSAGES_SECRET` | Preview | Secret | The previews' password |

   They reach the site with its next version. To have them sooner, open **Deployments**, find the newest **Production** one, and choose **Redeploy** from its three-dot menu. Do that before the `messages` switch goes on.
   - *Check:* search the page for `MESSAGES`. Each name is there twice, once marked **Production** and once **Preview**, and only Preview's address has `-dev`. HQ doesn't use the wrong one, but Messages wouldn't work.

**Then the first deploy:** [Put the messages service online](runbooks/messages-service.md#the-first-time). It's two clicks and a wait, and the run lists by name anything that's still missing. Until these steps are done, that run ends green and changes nothing.

### Can wait

Nothing above depends on these.

6. **At Cloudflare: a key that only reads usage (3 minutes).** For the System page, which shows how much of the free plan messages use. On [**Account API tokens**](https://dash.cloudflare.com/?to=/:account/api-tokens), make a second token as in step 3, named `app-messages-usage`, with one permission: **Account Analytics**, with **Read**. It's shown once, so go straight on to step 7. Do it before members use messages.
7. **At Vercel: save it (1 minute).** Add `CLOUDFLARE_ANALYTICS_TOKEN`, for **Production** only, type **Secret**.
   - *Check:* the name is listed, marked **Production**. The day after the next version goes live, the **System** page shows numbers for messages.
8. **At GitHub: the environment `messages-restore` (6 minutes).** For putting one damaged chat back. Make it as in step 4, with the same rule for `main` and the same three secrets. Then select **Required reviewers**, add yourself, leave **Prevent self-review** off, or you couldn't approve a run you started, and click **Save protection rules**. Easiest in the same sitting, while the key from step 3 is still on screen. Later, make a second key for it as in step 3, named `app-messages-restore`.
   - *Check:* it lists `main`, you as reviewer, and the three names. Then, once the service is online, do "Try it on the previews' copy" in `docs/runbooks/restore-a-chat.md`.

## 13. The first system admin, on the live site

System admins have their own accounts, apart from members'. Make the first one once the live site is up, with your own email, not `services@`: that account is only for the outside services above and never signs in to the app. Your member account, if you have one, stays as it is, with its own password: the same email can be both. Allow 10 minutes. You need your phone with an authenticator app (such as Google Authenticator), and the chapter's password manager.

1. **On your computer (3 minutes).** In the app's folder, set `DATABASE_URL` to the production database's address in the terminal (Neon, project `aposdsu-app`, **Connect**), as README.md says under "Recovering the system admin login". Then run `pnpm recover --email <your email>`. It prints a one-time password once: save it in the password manager under "<App> system admin".
   - *Check:* it says "Created the first system admin."
2. **Sign in (1 minute).** Open `https://app.<domain>/system/sign-in`. Type your email in **Email** and the one-time password in **Password**, and press **Sign in**.
3. **Set up two-step sign-in (3 minutes).** The page says **Set up two-step sign-in**. On a phone, press **Add to authenticator app**. On a computer, scan the code with the authenticator app, or type the key shown. Type the app's 6-digit code in **Code** and press **Verify**.
4. **Save your backup codes (1 minute).** On **Save your backup codes**, copy them into the password manager, tick **I've saved my backup codes**, and press **Continue**.
   - *Check:* the **System** page opens, with **System**, **Admins**, **System admins**, **Feature switches** and **Settings** in the menu.
5. **Add a second system admin (2 minutes, when there is one).** Open **System admins** in the menu. Under **Add a system admin**, type their email in **Email** and press **Add**. Press **Copy link** and send them the link yourself: it works once, for 7 days, and HQ doesn't email it. They open it, type a password in **New password** and **Confirm new password**, press **Set password**, then sign in at `/system/sign-in` and do steps 3 and 4.
   - *Check:* their row says **Set up**. Each change is in the chapter's **Audit log**, naming who made it.

If you ever can't sign in, another system admin presses **Reset** on your row and sends you the new link. If nobody can, run `pnpm recover --reset --email <your email>` as in step 1.

## When you're done

Write your chapter's names and settings into its own copy of `docs/accounts.md`, the same day.
