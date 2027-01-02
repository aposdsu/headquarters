# Environment variables and keys

Every setting and secret the app needs from outside its code: what each one does, everywhere it's set, how we got it, and how to get it again or replace it.

**Names only.** This repository is public. Never write a value here, or in a ticket, a pull request, a commit or a chat. Values go straight from the service that makes them into the place that uses them.

The names, accounts and dates here are APOSDSU's. Another chapter follows the same steps with its own accounts (`docs/setup-accounts.md`). Who owns each account is in `docs/accounts.md`.

- [Where they're set](#where-theyre-set)
- [Every variable at a glance](#every-variable-at-a-glance)
- [How to change one](#how-to-change-one)
- [Keep these in the password manager](#keep-these-in-the-password-manager)
- [If a key leaks](#if-a-key-leaks)
- [Each service, step by step](#each-service-step-by-step)
- [On your own computer](#on-your-own-computer)
- [Names nobody sets by hand](#names-nobody-sets-by-hand)
- [Adding or removing a variable](#adding-or-removing-a-variable)

## Where they're set

| Place | What reads it | How to open it | Who can |
|---|---|---|---|
| **Vercel** | The app, on the live site (**Production**) and on test copies (**Preview**) | vercel.com › project `headquarters` › **Settings › Environment Variables** | Kingsley's Vercel login, which owns the project |
| **GitHub repository secrets** | The nightly backup, and the job that builds previews | github.com/aposdsu/headquarters › **Settings › Secrets and variables › Actions** | An admin of the repository |
| **GitHub environment `dev`** | The jobs that check each version on the dev site and have it built. Only code on `main` can use it today; the switch preparation adds `staging` | The same repository › **Settings › Environments › dev** | An admin of the repository |
| **GitHub environment `messages-live`** | The job that puts the private messages service online. Only code on `main` can use it, and on `staging` too from the switch | The same repository › **Settings › Environments › messages-live** | An admin of the repository |
| **Cloudflare Workers** `app-messages` and `app-messages-dev` | The private messages service | Nobody types these in. The job above copies them from GitHub | The job |
| **`.env.local`** on your own computer | The app when you run it yourself | A file in the main checkout, which git ignores | You |

Some services need the same value in two places. The table below says where, and the two must always match.

## Every variable at a glance

**Secret** means anyone who has it could do harm. The others are safe to see, though a few are stored in Vercel as type Secret anyway. **Live site needs it** means the site won't build or start without it.

| Variable | What it's for | Where it's set | Secret | Live site needs it |
|---|---|---|---|---|
| [`DATABASE_URL`](#database-neon) | Connects to the database | Vercel: Production, Preview | Yes | Yes |
| [`DATABASE_URL_UNPOOLED`](#database-neon) | Connects directly, to change the database's tables | Vercel: Production, Preview | Yes | Yes |
| [`NEON_API_KEY`](#database-neon) | Reads how many of the month's database hours are used | Vercel: Production | Yes | Yes |
| [`NEON_PROJECT_ID`](#database-neon) | Which database project those hours are for | Vercel: Production | No | Yes |
| [`BETTER_AUTH_SECRET`](#sign-in-and-the-apps-address) | The app's master key | Vercel: Production, Preview | Yes | Yes |
| [`BETTER_AUTH_URL`](#sign-in-and-the-apps-address) | The live site's address | Vercel: Production | No | Yes |
| [`CHAPTER_NAME`](#the-chapters-name-and-contact-address) | The chapter's short name | Vercel: Production | No | Yes |
| [`CHAPTER_CONTACT_EMAIL`](#the-chapters-name-and-contact-address) | The public contact address | Vercel: Production | No | Yes |
| [`QSTASH_URL`](#background-jobs-upstash-qstash) | Where background jobs are sent | Vercel: Production | No | Yes |
| [`QSTASH_TOKEN`](#background-jobs-upstash-qstash) | Lets the app send background jobs | Vercel: Production | Yes | Yes |
| [`QSTASH_CURRENT_SIGNING_KEY`](#background-jobs-upstash-qstash) | Proves a job came from QStash | Vercel: Production | Yes | Yes |
| [`QSTASH_NEXT_SIGNING_KEY`](#background-jobs-upstash-qstash) | The same, for when the keys change | Vercel: Production | Yes | Yes |
| [`R2_ACCOUNT_ID`](#uploaded-files-cloudflare-r2) | Which Cloudflare account holds the files | Vercel: Production, Preview. GitHub repository secret | No | No, but files fail |
| [`R2_BUCKET`](#uploaded-files-cloudflare-r2) | Which bucket holds the files | Vercel: Production, Preview | No | No, but files fail |
| [`R2_ACCESS_KEY_ID`](#uploaded-files-cloudflare-r2) | Opens the files buckets, with the next one | Vercel: Production, Preview | Yes | No, but files fail |
| [`R2_SECRET_ACCESS_KEY`](#uploaded-files-cloudflare-r2) | The password half of the pair | Vercel: Production, Preview | Yes | No, but files fail |
| [`GOOGLE_INTERNAL_CLIENT_ID`](#google-the-apps-own-accounts) | The client the app's own Google accounts approved | Vercel: Production | No | No, but email and calendars stop |
| [`GOOGLE_INTERNAL_CLIENT_SECRET`](#google-the-apps-own-accounts) | The password that goes with it | Vercel: Production | Yes | No, but email and calendars stop |
| [`GOOGLE_SENDING_ACCOUNT`](#google-the-apps-own-accounts) | The account that sends email, and access to it | Vercel: Production | Yes | No, but email waits |
| [`GOOGLE_CALENDAR_ACCOUNT`](#google-the-apps-own-accounts) | The account that owns the calendars, and access to it | Vercel: Production | Yes | No, but calendar changes wait |
| [`GOOGLE_FILES_ACCOUNT`](#google-the-apps-own-accounts) | The account that uploads shared files, and access to it | Vercel: Production | Yes | No, but uploads are off |
| [`GOOGLE_API_KEY`](#google-the-apps-own-accounts) | Looks up Drive files anyone can open | Vercel: Production | Yes | No |
| [`GOOGLE_MEMBERS_CLIENT_ID`](#google-members-signing-in) | Members' Google sign-in and calendars | Vercel: Production | No | No |
| [`GOOGLE_MEMBERS_CLIENT_SECRET`](#google-members-signing-in) | The password that goes with it | Vercel: Production | Yes | No |
| [`VAPID_PUBLIC_KEY`](#push-notifications) | Members' devices save it when they turn push on | Vercel: Production | No | No, but push stops |
| [`VAPID_PRIVATE_KEY`](#push-notifications) | Signs each push notification | Vercel: Production | Yes | No, but push stops |
| [`NEXT_PUBLIC_POSTHOG_KEY`](#usage-and-errors-posthog) | Sends usage and errors to PostHog | Vercel: Production | No | No |
| [`NEXT_PUBLIC_POSTHOG_HOST`](#usage-and-errors-posthog) | PostHog's address | Vercel: Production | No | No |
| [`POSTHOG_API_KEY`](#usage-and-errors-posthog) | Makes error reports readable | Vercel: Production | Yes | No |
| [`POSTHOG_PROJECT_ID`](#usage-and-errors-posthog) | Which PostHog project gets them, and which one Services reads counts from | Vercel: Production | No | Yes, while `POSTHOG_API_KEY` or `POSTHOG_READ_KEY` is set |
| [`POSTHOG_READ_KEY`](#usage-and-errors-posthog) | Reads counts for PostHog's page on Services: a personal key with only "Query: Read" | Vercel: Production | Yes | No |
| [`GITHUB_APP_ID`](#bug-reports-github-app) | Which GitHub App files bug reports | Vercel: Production | No | No, but bug reports fail |
| [`GITHUB_APP_PRIVATE_KEY`](#bug-reports-github-app) | Proves the app is that GitHub App | Vercel: Production | Yes | No, but bug reports fail |
| [`GITHUB_APP_REPOSITORY`](#bug-reports-github-app) | Where bug reports go | Vercel: Production | No | No, but bug reports fail |
| [`DESIGN_PASSWORD`](#the-design-file) | Opens the design file at `/design` | Vercel: Production, Preview, Development | Yes | No |
| [`MESSAGES_URL`](#private-messages-cloudflare-workers) | The messages service's address | Vercel: Production, Preview | No | No, but messages stop |
| [`MESSAGES_SECRET`](#private-messages-cloudflare-workers) | Password shared by the app and the messages service | Vercel: Production, Preview. GitHub `messages-live` | Yes | No, but messages stop |
| [`MESSAGES_SECRET_NEXT`](#private-messages-cloudflare-workers) | A second value both sides accept, only while `MESSAGES_SECRET` is being changed: first the new one, then the old one | Vercel: Production. GitHub `messages-live`. Nowhere, the rest of the time | Yes | No |
| [`MESSAGES_SECRET_DEV`](#private-messages-cloudflare-workers) | GitHub's name for the Preview value of `MESSAGES_SECRET`. The app never reads it, so it isn't in Vercel | GitHub `messages-live` | Yes | No |
| [`MESSAGES_SECRET_DEV_NEXT`](#private-messages-cloudflare-workers) | GitHub's name for the Preview value of `MESSAGES_SECRET_NEXT` | GitHub `messages-live`. Nowhere, the rest of the time | Yes | No |
| [`CLOUDFLARE_DEPLOY_TOKEN`](#private-messages-cloudflare-workers) | Puts the messages service online, and the load test's throwaway copy | GitHub `messages-live` | Yes | No |
| [`CLOUDFLARE_ANALYTICS_TOKEN`](#private-messages-cloudflare-workers) | Reads how much of Cloudflare's free plan messages use | Vercel: Production | Yes | No |
| [`CLOUDFLARE_READ_TOKEN`](#the-services-pages-cloudflare) | Reads the Cloudflare account's changes and the domain's registration for Services | Vercel: Production | Yes | No |
| [`CLOUDFLARE_DOMAIN`](#the-services-pages-cloudflare) | The domain Services watches, when it isn't the one the app's address is on | Vercel: Production | No | No |
| [`CLOUDFLARE_DOMAIN_ACCOUNT_ID`](#the-services-pages-cloudflare) | The Cloudflare account the domain is registered in, when it isn't the app's own (`R2_ACCOUNT_ID`) | Vercel: Production | No | No |
| [`BACKUP_DATABASE_URL`](#the-nightly-backup) | The database the backup copies | GitHub repository secret | Yes | No, but backups stop |
| [`BACKUP_PASSPHRASE`](#the-nightly-backup) | Locks and opens every backup | GitHub repository secret, password manager | Yes | No, but backups stop |
| [`BACKUP_R2_BUCKET`](#the-nightly-backup) | Where backups are kept | GitHub repository secret | No | No, but backups stop |
| [`BACKUP_R2_ACCESS_KEY_ID`](#the-nightly-backup) | Opens the backup bucket, with the next one | GitHub repository secret | Yes | No, but backups stop |
| [`BACKUP_R2_SECRET_ACCESS_KEY`](#the-nightly-backup) | The password half of the pair | GitHub repository secret | Yes | No, but backups stop |
| [`VERCEL_BYPASS_SECRET`](#the-dev-site) | Lets GitHub's check open the dev site | GitHub `dev`, made in Vercel | Yes | No, but new versions stop going live |
| [`DEPLOY_HOOK_URL`](#the-dev-site) | Has Vercel build the live site from `main`, when a push alone didn't | GitHub `dev`, made in Vercel | Yes | No, but new versions stop going live |
| [`STAGING_HOOK_URL`](#the-dev-site) | Has Vercel build the dev site, when a push alone didn't, until the switch | Not made yet. GitHub `dev`, made in Vercel | Yes | No, but the dev site may lag |
| [`DEV_SITE`](#the-dev-site) | `on` puts each version on the live site after the dev site's check, once changes land on `staging` | GitHub repository variable | No | No |
| [`VERCEL_TOKEN`](#building-previews) | Lets GitHub build previews on Vercel | GitHub repository secret | Yes | No |

## How to change one

Most replacements follow the same order, so nothing stops working in between: make the new key, save it everywhere it's used, redeploy, check, and only then delete the old key. The steps for each service below say when that isn't possible.

### In Vercel

1. Open project `headquarters` › **Settings › Environment Variables** and find the name. Several names have one entry for Production and another for Preview, so check which one you're opening.
2. Choose **Edit** from its three-dot menu, paste the new value and press **Save**.
3. Redeploy. A running site keeps the old value until then. Under **Deployments**, open the newest Production one's menu and choose **Redeploy**. For a Preview value, build a new preview instead.

Before you edit one:

- **A Secret can't be read back.** When you edit one, the value box is blank. That doesn't mean it's empty: leave the box alone and the old value stays. The value changes only when you paste a new one or delete the variable.
- **A Config value can be read** by anyone who can open the project.
- Each variable's **Note** in Vercel is a short version of what's here. Update both when something changes.
- The free plan allows 100 deployments a day across the whole account, and each redeploy is one.

### In GitHub

1. For a repository secret, open **Settings › Secrets and variables › Actions**. For one of `messages-live`'s, open **Settings › Environments › messages-live**.
2. Edit the secret and save the new value. GitHub never shows the old one.
3. Run the job that uses it, to check. The next run picks up the new value, with nothing to redeploy.

### Making a random value

Several secrets are random values we made ourselves. Make each one with this command, in Git Bash on Windows or any terminal on a Mac:

```
openssl rand -base64 32
```

Use a different one for Production and Preview, and never use one value for two variables.

## Keep these in the password manager

Any key a service gives out can be replaced by asking that service for another. The keys below came from us, so nobody can give them back. Vercel and GitHub won't show them either. Keep a copy of each in the chapter's password manager from the day it's made. Moving the app to another Vercel project means typing them in again **unchanged**.

| Value | What's lost if there's no copy |
|---|---|
| `BACKUP_PASSPHRASE` | Every backup. None can be opened without it |
| `BETTER_AUTH_SECRET` (Production) | Everyone's two-step sign-in and connected Google Calendars, and the record that keeps deleted members from coming back in an APOonline import |
| `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` | Push notifications for every member, until they turn them on again on each device |
| `MESSAGES_SECRET` (Production and Preview) | Nothing for good. A new one has to go in two places at once |

## If a key leaks

A key has leaked if it was ever in a chat, a screenshot, a commit, a log or a ticket. Deleting the message isn't enough.

1. Replace it now, with the steps for its service below. For a key from a service, delete the old one at that service. Until you do, it still works for whoever has it.
2. Look for anything it was used for: Neon's and Cloudflare's logs, or the sent mail of the Google account.
3. If members' data could have been read, tell the officers, who decide what members are told.

Start with whichever of these leaked, because each can open members' data: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `BACKUP_DATABASE_URL`, `BETTER_AUTH_SECRET`, `MESSAGES_SECRET`, `CLOUDFLARE_DEPLOY_TOKEN`, `VERCEL_TOKEN` or the R2 keys.

## Each service, step by step

`services@app.aposdsu.org` is the login for every service here except Vercel and GitHub. Its password is in the chapter's password manager, and it uses two-step sign-in.

### Database (Neon)

Neon holds the database. Organization **APOSDSU**, with two projects: `aposdsu-app` is the live one, with all members' data, and `aposdsu-app-dev` is the test one. Your own computer uses its shared database, `neondb`. Each pull request's preview has a database of its own beside that one, named `preview_` and the pull request's number, which every build wipes and fills with the made-up chapter. The dev site has one too, `dev_site`. Its first build makes and fills it, and later builds keep what's there.

| Variable | Production | Preview |
|---|---|---|
| `DATABASE_URL` | `aposdsu-app`, pooling on | `aposdsu-app-dev`, pooling on |
| `DATABASE_URL_UNPOOLED` | `aposdsu-app`, pooling off | `aposdsu-app-dev`, pooling off |
| `NEON_API_KEY` | The key named `vercel-production`, for `aposdsu-app` only | Not set |
| `NEON_PROJECT_ID` | The ID of `aposdsu-app` | Not set |

The nightly backup's `BACKUP_DATABASE_URL` in GitHub is the same value as Production's `DATABASE_URL_UNPOOLED`.

**Never put the live address in Preview.** Preview builds make, wipe and delete databases in whichever project that address belongs to.

**How we got them:** copied from Neon's **Connect** box on 2026-12-09, when the projects were made. The API key was made the same day.

**To get an address again:** sign in at neon.com › the project › **Connect**. Choose the database `neondb`, turn pooling on or off, and copy. Neon shows it whenever you ask.

**To replace the database password:** the old one stops working for new connections straight away, so pick a quiet time. The live site can't use the database until step 4 is done.

1. In Neon, open `aposdsu-app`, choose its default branch, then **Postgres database › Roles**. In the role's menu, choose **Reset password**, then **Reset**.
2. Copy both addresses again from **Connect**, with pooling on and with pooling off.
3. Paste them into Vercel's Production `DATABASE_URL` and `DATABASE_URL_UNPOOLED`, and paste the one with pooling off into GitHub's `BACKUP_DATABASE_URL`.
4. Redeploy, and sign in to the live site to check.
5. In GitHub, open **Actions › backup › Run workflow** and check that it passes.

For the test database, do the same in `aposdsu-app-dev`, for Vercel's Preview entries and each developer's `.env.local`.

**If the shared test database is out of step** (`pnpm db:migrate` says something already exists), start it again. Everything saved in it is lost for good.

1. In Neon, open the project `aposdsu-app-dev`, choose the database `neondb`, and open the **SQL Editor**.
2. Run this. It changes nothing unless the made-up members, and only they, are in the database, so it refuses on the live one. If it refuses, stop and check the project's name at the top of the page. If it isn't `aposdsu-app-dev`, you're in the wrong project: change nothing and leave. If it is, someone added other people to the test database, so ask them before going on.

   ```sql
   DO $$
   BEGIN
     IF NOT EXISTS (SELECT FROM members WHERE email = 'avery.lin@example.test')
       OR EXISTS (SELECT FROM members WHERE email IS NULL OR email NOT LIKE '%@example.test')
     THEN
       RAISE EXCEPTION 'Not only made-up members are here, so nothing was changed.';
     END IF;
     DROP SCHEMA IF EXISTS drizzle CASCADE;
     DROP SCHEMA public CASCADE;
     CREATE SCHEMA public;
   END $$;
   ```

3. On your own computer, open a new terminal, so an address set earlier isn't used. Run `pnpm db:migrate`, then `pnpm db:seed`.

**To start the dev site's database again,** for example when someone changed a made-up person the check signs in as: in Neon, open `aposdsu-app-dev`, choose its default branch, and under **Databases** delete `dev_site`. Check the project's name first. Then redeploy the newest build of `main` in Vercel, which makes and fills it again.

**To replace `NEON_API_KEY`:** in Neon, open the organization's **Settings › API keys › Create new**, choose **Project-scoped**, and pick `aposdsu-app`. Only an admin of the organization can. It's shown once. Save it in Vercel, redeploy, check that the app's System page shows the database hours, then revoke the old key from its menu.

**`NEON_PROJECT_ID`** is on the project's **Settings** page. It changes only if the live database moves to another project.

### Sign-in and the app's address

**`BETTER_AUTH_SECRET`** is the app's master key. The app uses it to:

- sign everyone's sign-in session
- lock members' two-step sign-in codes
- lock members' connections to their own Google Calendar
- sign the "Turn off these emails" links
- mark deleted members, so importing APOonline's list again doesn't bring them back

**How we got it:** two random values, one for Production and one for Preview, made with `openssl rand -base64 32` on 2026-12-10.

**To replace it, only if it has leaked:**

1. Make a new random value and put a copy in the password manager.
2. Save it in Vercel's Production entry and redeploy. Everyone is signed out.
3. Get the system admin back in with `pnpm recover --reset` (the README's "Recovering the system admin login").
4. For each member who used two-step sign-in, open the member and choose **Reset two-step sign-in…**, so they can set it up again.
5. Ask members who connected a Google Calendar to choose **Disconnect Google Calendar…** in their settings, then connect it again. Until they disconnect, the page only says it couldn't load their calendars.
6. At the next APOonline import, check the rows the preview warns about. The app no longer recognizes people whose accounts were deleted before the change.

"Turn off these emails" links in email already sent stop working too. Replacing Preview's value only affects test accounts.

**`BETTER_AUTH_URL`** is `https://app.aposdsu.org`. It's used for sign-in, for links in email, and to tell QStash where to call. If the site's address changes, follow "When the name and address are final" in `docs/accounts.md`, because Google needs the new address too. Leave it unset in Preview, so each preview uses its own address.

### The chapter's name and contact address

**`CHAPTER_NAME`** is the chapter's short name. The About page and the privacy notice call the app `<name> App`. Google compares it with the name on its own sign-in screen, so keep the two the same, and keep the App name saved in Settings › Name and logo the same too: the sign-in screens and the rest of the app show that one, and before the first page opens with it they show `<name> App`.

**`CHAPTER_CONTACT_EMAIL`** is where the About page and privacy notice send questions and requests to delete data. Push services get it too, as the sender's contact. Use a Google Group that officers read, never one person's address.

**How we got them:** we chose both and added them on 2026-12-10. They're set for Production only, so a preview shows a placeholder.

**To change one:** edit it in Vercel and redeploy. If the name changes, Google's branding check has to be sent again (`docs/accounts.md`).

### Background jobs (Upstash QStash)

QStash runs the app's work in the background, such as sending email and the daily tasks. Previews don't use it, so all four variables are Production only.

**How we got them:** copied on 2026-12-09 from upstash.com › **QStash › US Region**. All four must come from that same region.

**To get one again:** the same page shows them whenever you ask.

**To replace `QSTASH_TOKEN`** with no interruption:

1. In QStash, choose **US Region**, open **Settings**, and press **Reset…** on the **Reset Token** card. It shows the next token.
2. Save that one in Vercel and redeploy. Both tokens work for now.
3. Check that background work still runs, for example with an email from the app.
4. Go back to the card and press **Rotate Tokens**. The old token stops.

**To replace the two signing keys:** press **Roll keys** in QStash. The "next" key becomes the current one, and QStash makes a new next one. Copy both into Vercel and redeploy. The app accepts either key, so jobs keep running meanwhile. **Never roll twice before redeploying:** the app would refuse every job.

If the keys leaked, one roll isn't enough, because the old "next" key is now the current one. Roll, copy both into Vercel and redeploy, then do all three again.

### Uploaded files (Cloudflare R2)

Files uploaded to the app are kept in R2, in the Cloudflare account **APOSDSU**.

| Variable | Production | Preview |
|---|---|---|
| `R2_ACCOUNT_ID` | The account's ID | The same |
| `R2_BUCKET` | `aposdsu-app-files` | `aposdsu-app-files-dev` |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | An Account API token limited to `aposdsu-app-files` | An Account API token limited to `aposdsu-app-files-dev` |

The nightly backup and the messages service use `R2_ACCOUNT_ID` too, from a GitHub repository secret with the same name and value.

**How we got them:** we made the buckets and the token on 2026-12-09, following `docs/setup-accounts.md`, section 2.

**To find the account ID again:** Cloudflare › account **APOSDSU** › **R2 › Overview**.

**To replace the two keys,** or get them again (Cloudflare shows the secret only once, so a lost one means a new token):

1. In Cloudflare, open **R2 › Overview**. Under **Account Details**, press **Manage** beside **API Tokens**, then **Create Account API token**. Choose the account kind, not the user kind, so it keeps working when people leave.
2. Give it **Object Read & Write**, limited to the one bucket that environment uses: `aposdsu-app-files` for Production, `aposdsu-app-files-dev` for Preview.
3. Copy the **Access Key ID** and the **Secret Access Key** into that environment's entries in Vercel. Both change, so replace both.
4. Redeploy, then upload a file and open it to check.
5. Delete the old token once nothing uses it. Previews built before the change can't open files any more, so build a new one if you need it.

Changing `R2_BUCKET` doesn't move any files. Copy them to the new bucket first.

### Google, the app's own accounts

The app signs in to Google as three accounts of its own: `notifications@app.aposdsu.org` sends email, `calendar@` owns the calendars, and `files@` uploads shared files. Each has approved the client **App internal**, in the Google Cloud project `aposdsu-app-internal`. Nothing about them is set in the app.

| Variable | What it is |
|---|---|
| `GOOGLE_INTERNAL_CLIENT_ID` | The client's ID. Stored as Secret, but not secret |
| `GOOGLE_INTERNAL_CLIENT_SECRET` | The client's password |
| `GOOGLE_SENDING_ACCOUNT` | The sending account's address, a colon, and the access Google gave the app to it. `pnpm google-account sending` makes the whole value |
| `GOOGLE_CALENDAR_ACCOUNT` | The same for the calendar account, from `pnpm google-account calendar` |
| `GOOGLE_FILES_ACCOUNT` | The same for the files account, from `pnpm google-account files` |
| `GOOGLE_API_KEY` | The key **App shared-file check**, which can only use the Google Drive API. It looks up files anyone can open: when an officer adds a shared file by link, and in the daily check for broken files |

They're Production only. The dev site and previews never get them: the dev site has made-up accounts of its own, and won't start with a real one.

**How we got them:** the client and the API key were made in Google Cloud on 2026-12-10. The three accounts' values come from the command.

**What the client is set to,** in case it has to be made again:

- Type: **Web application**
- **Authorized redirect URIs:** `http://127.0.0.1:4180/approved`, where the command takes Google's answer
- **Authorized JavaScript origins:** `https://app.aposdsu.org`, and `http://localhost:3000`
- The project has the Gmail, Google Calendar, Google Drive and Google Picker APIs turned on. Officers pick shared files with Google's picker, which signs in through this client too

#### Give the app an account, or new access to one

Do this at setup, when the System page says an account is **Disconnected** or **Needs a permission**, and to change which account does a job. Changing the sending account's password always ends its access. What was waiting is kept, and goes out afterwards.

You need this code on a computer, with its packages installed, and the logins for Google Cloud, the account and Vercel.

1. In Google Cloud, open `aposdsu-app-internal`, then **Google Auth Platform › Clients › App internal**. Check that `http://127.0.0.1:4180/approved` is under **Authorized redirect URIs**. A new one can take from 5 minutes to a few hours to work.
2. On the same page, press **Add Secret** and copy it. The live site keeps using the older one. Google allows two at a time.
3. In a terminal, in the code's folder, run `pnpm google-account sending` (or `calendar`, `files`, or no name for all three). Paste the client's ID and the new secret when it asks. The secret doesn't show.
4. Type the account's address. On Google's page, sign in as that account, tick every box and press **Continue**. If your browser is signed in as someone else, choose **Use another account**.
5. The value is now on your clipboard. In Vercel, under **Settings › Environment Variables**, add or edit the variable the terminal names, as a **Secret** for **Production** only. Paste, save, and press Enter in the terminal, which clears the clipboard.
6. Redeploy, sign in as the system admin and open **System**. That tries each new value, and once they work, the **Google accounts** box goes.
7. Back in Google Cloud, press **Disable** on the secret from step 2, then delete it. The access stays. Take care not to delete the older one.

The values don't need a copy in the password manager: the command makes new ones. To see how it goes without Google, add `--made-up` to the command.

**To change which account does a job,** approve the new one and save it in the same variable. The system admin then picks the uploads folder again for a new files account. A new calendar account can't change the calendars the old one made: [Setting up the accounts](setup-accounts.md#9-the-files-account-and-shared-drive-shared-file-uploads) says what to try first. Then take away the old account's access, as below.

**If one of the three values has leaked:** sign in to Google as that account, open myaccount.google.com/linkedapps, choose the app and remove its access. That ends the leaked value at once. Then do the steps above. Don't remove the access afterwards, because that ends the new one too.

**To replace the client secret** (Google shows it only when it's made):

1. Sign in at console.cloud.google.com, choose `aposdsu-app-internal`, and open **Google Auth Platform › Clients › App internal**.
2. Press **Add Secret** and copy the new one into Vercel. Both work until you turn the old one off.
3. Redeploy, then check with a real email: ask for a password reset for your own account and wait for it to arrive. If it doesn't, the System page says why.
4. Back in Google, press **Disable** on the old secret, and check with another email. Then delete it.

**If you make a new client** instead of a new secret, its ID changes too, and access belongs to the client that got it. Approve all three accounts with the new client's ID and secret, save all five variables, then redeploy once.

**`GOOGLE_TOKEN_ENCRYPTION_KEY`** isn't used anymore. It locked the access kept in the database before 2026-12-24. Leave it in Vercel until the next release, in case this one has to be taken back, then delete it.

**To make `GOOGLE_API_KEY`:** in the same project, open **APIs & Services › Credentials › Create credentials › API key**. Name it, and under **API restrictions** limit it to the Google Drive API.

**To replace it:** in the same project, open **APIs & Services › Credentials** and the key **App shared-file check**, and press **Rotate key**. The new one keeps the limit to the Drive API. Save it in Vercel, redeploy, add a shared file by link to check, then delete the previous key.

### Google, members signing in

`GOOGLE_MEMBERS_CLIENT_ID` and `GOOGLE_MEMBERS_CLIENT_SECRET` are what members use for **Continue with Google** and **Connect Google Calendar**. They come from a separate Google Cloud project, `aposdsu-app-members`, which Google checks because anyone can sign in through it. They're Production only: each preview has its own address, and Google accepts only addresses on its list.

**How we got them:** made in Google Cloud and added to Vercel on 2026-12-22.

**What the client is set to:**

- Type: **Web application**
- **Authorized redirect URIs:** `https://app.aposdsu.org/api/auth/callback/google-calendar` and `https://app.aposdsu.org/api/auth/callback/google`, and the same two starting with `http://localhost:3000` for your own computer
- Under **Data access:** `.../auth/calendar.calendarlist.readonly`, `.../auth/calendar.events.readonly`, `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`

**To replace the secret:** the same steps as the app's own client above, in `aposdsu-app-members`. To check, sign in to the live site with Google. While it's wrong, members can still sign in with their email and password.

### Push notifications

`VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` are a pair. The app signs every push notification with the private one, and members' devices check it against the public one they saved when they turned push on. The public one isn't secret.

**How we got them:** we made the pair ourselves and added it on 2026-12-22, for Production only.

**Keep this pair for good.** After a change, every member has to turn push off and on again, on each device. Replace it only if the private key has leaked:

1. In the project folder, run `pnpm exec web-push generate-vapid-keys`.
2. Save both in the password manager and in Vercel. Never change only one.
3. Redeploy, then tell members to turn push on again in their notification settings, which say "Push stopped on this device." after the change. Devices where nobody has yet get no push.

Changed by mistake? Put the old pair back and redeploy: every device that used it gets push again.

### Usage and errors (PostHog)

PostHog shows how members use the app, and its errors. Organization **APOSDSU**, on US Cloud. All five are Production only, so test visits never mix with real ones.

| Variable | What it is | Where to find it |
|---|---|---|
| `NEXT_PUBLIC_POSTHOG_KEY` | The project token. It can only send data, and every visitor's browser gets it | **Settings › Project** |
| `NEXT_PUBLIC_POSTHOG_HOST` | Always `https://us.i.posthog.com` | Fixed for US Cloud |
| `POSTHOG_PROJECT_ID` | The project's number | **Settings › Project** |
| `POSTHOG_API_KEY` | A personal key that lets each live build upload its source maps, so an error points to the right line of code | Shown once, when it's made |
| `POSTHOG_READ_KEY` | A personal key with only **Query: Read**, for this project, so Services can show people a day, the most opened pages and the month's errors. Counts only (`docs/adr/0024-reading-counts-from-posthog.md`) | Shown once, when it's made: account settings › **Personal API keys › Create a personal API key**, limited to this project, scope **Query: Read** only |

**How we got them:** the token and address on 2026-12-09, and the other two on 2026-12-22.

**To replace `POSTHOG_API_KEY`:** it belongs to the person who made it, so it stops working if they leave the PostHog organization. Someone else then makes one:

1. In PostHog, open your account's settings › **Personal API keys › Create a personal API key**.
2. Limit it to this project, with only **Error tracking: Write**.
3. Save it in Vercel and redeploy. A failed upload doesn't stop a build, so look for a source map error in the build's log.
4. Delete the old key.

`POSTHOG_READ_KEY` is replaced the same way, with only **Query: Read**. Without it, PostHog's page on Services says the app has no key yet.

**To replace the project token:** regenerate it in **Settings › Project**. The old one stops at once, so nothing is recorded until you save the new one in Vercel and redeploy. There's rarely a reason to, because it's public.

### The Services pages (Cloudflare)

Services reads two things from Cloudflare's API: who changed what in the app's account, and when the domain is paid until and whether it renews by itself. Both need **`CLOUDFLARE_READ_TOKEN`**, a token that can only read, made at **Cloudflare › My Profile › API Tokens › Create Token › Custom token** with two permissions: **Account › Audit Logs › Read** for account **APOSDSU**, and **Account › Registrar: Domains › Read** for the account the domain is in. Save it as a Secret in Vercel's Production, then redeploy and open Services › Cloudflare and the domain's page. Without it, both pages say the app has no key yet, and nothing else changes.

The domain is the app's address with its first part left off (`app.aposdsu.org` is on `aposdsu.org`). Set **`CLOUDFLARE_DOMAIN`** only to watch another one. While the domain is in someone's own Cloudflare account rather than the app's, set **`CLOUDFLARE_DOMAIN_ACCOUNT_ID`** to that account's id (the dashboard's address shows it), and make the token from a login that's a member of both.

To replace the token, make a new one with the same two permissions, save it, redeploy, check both pages show their numbers, then delete the old one in Cloudflare.

### Bug reports (GitHub App)

Bug reports sent from the app become GitHub issues, filed by a GitHub App that the `aposdsu` organization owns. It's installed only on this repository, with **Issues: Read and write** to file reports, and for Services' GitHub page **Contents**, **Commit statuses** and **Actions**, each **Read-only**. Services asks GitHub for a token narrowed to read only, so it can't write. Until the three read permissions are added to the App and the installation accepts them, GitHub's page on Services says it didn't answer; bug reports are unaffected.

**How we got them:** we made the GitHub App and added all three on 2026-12-22, for Production only.

**To find `GITHUB_APP_ID` again:** GitHub › your profile picture › **Your organizations** › **Settings** beside `aposdsu` › **Developer settings › GitHub Apps** › **Edit** beside the app. `GITHUB_APP_REPOSITORY` is the repository's name, written `owner/name`. Change it if the repository is renamed or moved.

**To replace `GITHUB_APP_PRIVATE_KEY`:**

1. On the same page, open **Key pairs** and press **New key**. A `.pem` file downloads. GitHub can't show it again.
2. Paste the file's whole text into Vercel, the `BEGIN` and `END` lines included.
3. Redeploy, and send a bug report from the app to check.
4. Delete the old key on GitHub, and the downloaded file from your computer.

### Private messages (Cloudflare Workers)

Private messages run in their own service, a Cloudflare Worker in the account **APOSDSU**. There are two copies: `app-messages` for the live site and `app-messages-dev` for previews.

The accounts and keys were set up on 2026-12-23, before the service went online. The workflow `messages` puts it there and gives each Worker its secret.

| What | Live | Previews |
|---|---|---|
| Address, as `MESSAGES_URL` in Vercel | `https://app-messages.aposdsu.workers.dev` | `https://app-messages-dev.aposdsu.workers.dev` |
| Shared password in Vercel | `MESSAGES_SECRET`, Production | `MESSAGES_SECRET`, Preview |
| The same password in GitHub `messages-live` | `MESSAGES_SECRET` | `MESSAGES_SECRET_DEV` |
| Files bucket in R2 | `app-messages-files` | `app-messages-files-dev` |

GitHub needs two names because both values sit in one environment there. Vercel keeps Production and Preview apart by itself, so it uses one name.

**How we got them:** the two shared passwords are random values we made. The addresses use the account's `workers.dev` name, `aposdsu`. The deploy token was made in Cloudflare.

**To put the service online, go back a version, or see which copy a site uses:** [the runbook](runbooks/messages-service.md). In short, a merge that changes the service deploys it, and this takes the live copy back to the version before:

```
gh workflow run messages.yml --ref main -f do=go-back
```

**The load test:** the workflow `messages-load-test`, started by hand, uses `CLOUDFLARE_DEPLOY_TOKEN` and `R2_ACCOUNT_ID` to put a throwaway copy online and remove it again. It makes a `MESSAGES_SECRET` of its own for each run and never uses the real one.

**To replace a shared password:** it must be the same in Vercel and GitHub, and different for live and previews. The order that keeps messages working, with `MESSAGES_SECRET_NEXT`, is in [the runbook](runbooks/messages-service.md#replace-the-shared-password).

**To replace `CLOUDFLARE_DEPLOY_TOKEN`:** whoever has this token could read everyone's messages, so it's kept where only code on `main` can use it.

1. Make a new one, as in `docs/setup-accounts.md`, section 12, step 3.
2. It's shown once. Save it in GitHub › **Settings › Environments › messages-live**, and in **messages-restore** if that's there with the same key.
3. Run the workflow `messages` with **deploy** to check, then delete the old token.

**`CLOUDFLARE_ANALYTICS_TOKEN`** is the Cloudflare token `aposdsu-app-usage`, which can only read how much of Cloudflare's free plan is used, with one permission, **Account Analytics: Read**, for account **APOSDSU**. It's in Vercel's Production. To replace it, make a new token with the same permission, save it in Vercel, redeploy, check that the System page shows Cloudflare's numbers, then delete the old token. The daily check uses it with `R2_ACCOUNT_ID`. Without it messages work the same, and the System page says it can't read Cloudflare's numbers yet.

**The GitHub environment `messages-restore`:** it's for the workflow that puts one damaged chat back: see [the runbook](runbooks/restore-a-chat.md). It holds the same values as `messages-live` under the same names: `CLOUDFLARE_DEPLOY_TOKEN`, `MESSAGES_SECRET` and `MESSAGES_SECRET_DEV`. Only code on `main` can use it, and Kingsley approves each run. When you replace one of these in `messages-live`, replace it here too.

### The nightly backup

`.github/workflows/backup.yml` copies the live database every night into the private R2 bucket `aposdsu-app-backups`, encrypted, and keeps each copy for 30 days. The app never uses these, so they aren't in Vercel. They're all stored as secrets, even the ones that aren't, because GitHub then hides them in its public logs.

| Secret | What it is |
|---|---|
| `BACKUP_DATABASE_URL` | The same value as Production's `DATABASE_URL_UNPOOLED` |
| `BACKUP_PASSPHRASE` | A random value we made. It locks and opens every backup |
| `R2_ACCOUNT_ID` | The same value as in Vercel |
| `BACKUP_R2_BUCKET` | `aposdsu-app-backups` |
| `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY` | The Account API token `aposdsu-app-backups`, which can only use the backup bucket. It's separate so the app can never read or delete a backup |

**How we got them:** made and added on 2026-12-22, following `docs/setup-accounts.md`, section 2, step 8.

**To replace the R2 keys:** the same steps as [the app's files keys](#uploaded-files-cloudflare-r2), with a token limited to `aposdsu-app-backups`. Save both in GitHub, then run **Actions › backup › Run workflow** and check that it passes before deleting the old token.

**To replace `BACKUP_PASSPHRASE`:** save the new one in GitHub and the password manager. **Keep the old one for 30 days,** marked with the date it ended, because the backups made before then still need it.

To restore a backup, follow "Restoring a backup" in the README.

### The dev site

Each version runs on the dev site before it goes live. [Turn on the dev site](runbooks/turn-on-the-dev-site.md) has the steps that make all of these.

- **`VERCEL_BYPASS_SECRET`** opens every address of the project that asks for a Vercel login: the dev site and the previews, which have only made-up people. It doesn't sign anyone in to the app.
- **`VERCEL_AUTOMATION_BYPASS_SECRET`** is the same secret, which Vercel puts in each deployment by itself. A preview sends it to the previews' messages service so the service's calls back get past the sign-in, and the service keeps a copy. If the secret is replaced, a preview sends the new one the next time someone connects to it.
- **`DEPLOY_HOOK_URL`** is an address that builds `main`, the live site, when it's called. Anyone who has it can build again what's already live, and use up the day's 100 versions.
- **`STAGING_HOOK_URL`** builds the branch `staging`, the dev site. It's used only before the switch.
- **`DEV_SITE`** isn't secret. After the switch, `on` moves `main` after each check, and `hold` keeps it where it is. Before the switch it changes nothing that reaches members.

| Secret | Made in Vercel, project `headquarters` | Used from |
|---|---|---|
| `VERCEL_BYPASS_SECRET` | **Settings › Deployment Protection › Protection Bypass for Automation** | GitHub environment `dev` |
| `DEPLOY_HOOK_URL` | **Settings › Git › Deploy Hooks**, the hook named `main` (made in preparation; the one saved on 2026-12-24 was for the old branch `live`) | GitHub environment `dev` |
| `STAGING_HOOK_URL` | **Settings › Git › Deploy Hooks**, the hook named `staging` | GitHub environment `dev` |

**If one is lost, or someone else may have seen it,** replace it. GitHub never shows a saved secret again, but Vercel makes a new one in a minute, so none needs to be in the password manager. The live site stays up meanwhile.

1. In Vercel, open the place in the table and make a new one. A hook's name and branch are the same.
2. In GitHub, open **Settings › Environments › dev**, and change the secret of the same name to the new value.
3. After the next landing has gone live, delete the old one in Vercel. If someone may have seen it, delete it at once instead.

The dev site uses Vercel's **Preview** values, like every preview. It won't start with a key or an account that reaches a real person: Google's, QStash's, the push key or the GitHub App's.

### Building previews

`VERCEL_TOKEN` lets `.github/workflows/preview.yml` build a preview on Vercel when a pull request gets the `preview` label. Without it, or once it has expired, that job fails and says so. The live site isn't affected. The Vercel team and project it builds for aren't secret, so their IDs are written in that file.

**How we got it:** made in Vercel under the account that owns the project.

**To replace it:** sign in to Vercel as that account, open **Account Settings › Tokens**, and create one named `aposdsu-app-github-previews`, limited to the project's team, with the longest expiry offered. It's shown once. Save it in GitHub, build a preview to check, then delete the old token.

### The design file

`DESIGN_PASSWORD` opens the design file at `/design`, which shows every screen as a mockup. The browser asks for a username too, and anything works. We chose the password ourselves. It doesn't open the app or any member's data.

**To change it:** edit it in Vercel and redeploy. **To take the design file offline:** delete the variable and redeploy.

## On your own computer

Copy `.env.example` to `.env.local` in the main checkout and fill in only what you're working on. Always use test values, never Production's. The tests need none of these.

| Working on | What to set |
|---|---|
| Anything with the database | `DATABASE_URL` and `DATABASE_URL_UNPOOLED`, from Neon's `aposdsu-app-dev` |
| Signing in | `BETTER_AUTH_SECRET`, any random value of your own, and `BETTER_AUTH_URL=http://localhost:3000` |
| Email, background jobs, calendars, files and push, with no outside account | `APP_MOCKS=1`, and a database on this computer. Mocks answer for Gmail, Google sign-in, Google Calendar, Google Drive, QStash, R2 and push, with their own keys in place of any you have, and `/test/mocks` has the inbox, the files and pushes, and what each one answers. The app won't start with it beside a real GitHub key, so take that out while you use it |
| Uploaded files | A second R2 token of your own, limited to `aposdsu-app-files-dev`, and `R2_BUCKET=aposdsu-app-files-dev` |
| The design file | `DESIGN_PASSWORD`, anything you like |

Leave PostHog and Google unset. `vercel env pull` can't fill this file, because Secrets can't be read back.

## Names nobody sets by hand

You may see these in the code. Don't add them to Vercel.

- **Set by the host:** `VERCEL`, `VERCEL_ENV` and the `VERCEL_GIT_` names from Vercel, the `GITHUB_` names from GitHub Actions (except the three `GITHUB_APP_` ones above), and `NODE_ENV`, `NEXT_RUNTIME` and `PORT`.
- **Set by the app's own settings as it's built:** `APP_STAND_IN`, which keeps the made-up messages service out of the live site.
- **Test only:** `APP_MOCKS`, `APP_SWITCHES`, `APP_TEST_PAGES`, `GOOGLE_TEST_URL`, `GITHUB_TEST_URL`, `NEON_API_URL`, `R2_TEST_URL`, `CLOUDFLARE_TEST_URL`, `POSTHOG_TEST_URL`, `STATUS_TEST_URL` and `LINK_TEST_ADDRESS`. The live site refuses to start if one of them is set. The tests also set `TEST_DATABASE_FOLDER`, `TEST_WORKER_INDEX`, `FAKE_GITHUB_PRIVATE_KEY`, `BOX_COLOR`, `MESSAGES_PORT`, `MESSAGES_STATE` and the names starting with `E2E_`.
- **Preview only:** `PREVIEW_DATABASE` is the name of the preview's own database, and `OPEN_PULL_REQUESTS` lists the pull requests whose databases to keep. The preview job sets both for each build.

## Adding or removing a variable

In the same pull request as the code that reads it:

1. Add it to the table and its service's section here, with how to get it and how to replace it.
2. Add its name, never a value, to `.env.example`.
3. If the live site can't work without it, add it to the list in `server/features/startup.ts`.
4. Add it in Vercel before the code lands, with a **Note** saying what it's for, which account it comes from and what breaks without it.

When code stops using one, remove it from all of those places, and delete the key at the service that made it.

## Sources

Checked on the services' own pages, 2026-12-23:

- Vercel: [environment variables](https://vercel.com/docs/environment-variables), [secrets](https://vercel.com/docs/environment-variables/sensitive-environment-variables), [access tokens](https://vercel.com/docs/rest-api)
- Neon: [roles and passwords](https://neon.com/docs/manage/roles), [API keys](https://neon.com/docs/manage/api-keys)
- Upstash: [replacing the token](https://upstash.com/docs/qstash/howto/reset-token), [rolling signing keys](https://upstash.com/docs/qstash/howto/roll-signing-keys)
- Cloudflare: [R2 tokens](https://developers.cloudflare.com/r2/api/tokens/), [account tokens](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/), [Workers permissions](https://developers.cloudflare.com/workers/authorization/workers/)
- Google: [OAuth clients and secrets](https://support.google.com/cloud/answer/15549257), [API keys](https://docs.cloud.google.com/docs/authentication/api-keys)
- PostHog: [projects](https://posthog.com/docs/settings/projects), [personal API keys](https://posthog.com/docs/api/personal-api-keys)
- GitHub: [a GitHub App's private keys](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps), [secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)
- Push: [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292), section 4.2
