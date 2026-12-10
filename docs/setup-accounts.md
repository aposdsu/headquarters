# Setting up HQ's accounts and secrets

Steps for each outside account and secret HQ needs. Names only: values go straight into Vercel, or into your own `.env.local` when running HQ on your computer, and never into git, a ticket, a pull request or a chat. `docs/accounts.md` says who owns each account and how to move it later.

To see which variables are missing on your computer, run `python3 scripts/agency/check_env.py`. It prints names only, never values.

## Design file password (`DESIGN_PASSWORD`)

Opens the design file inside the app: `/design` shows every screen, and `/design/live` opens straight into the clickable demo. Both work on a desktop and a phone. Without this variable both addresses show "Not found". Search engines are told to skip them, and nothing in the app links to them.

1. Choose a password you can type on a phone, such as four random words.
2. In Vercel, open the HQ project, then **Settings**, then **Environment Variables**.
3. Add a variable named `DESIGN_PASSWORD` with the password as its value, for **Production** and **Preview**. If Vercel offers **Sensitive**, turn it on so the value can't be read back later.
4. Redeploy: a changed variable only reaches new deployments. Under **Deployments**, open the latest one and choose **Redeploy**.
5. Open `/design` on the site. The browser asks for a username and a password: type anything as the username (for example `hq`) and the password.

To change the password, edit the value and redeploy. To take the design file offline, delete the variable and redeploy.

To use it on your own computer, add `DESIGN_PASSWORD=` with a password of your choice to `.env.local`, then run `pnpm dev` and open `http://localhost:3000/design`.

## HQ's subdomain and Google accounts

HQ's Google accounts live on `app.aposdsu.org`, a subdomain that doesn't name the app (`docs/accounts.md`). Do this once, as a Google Workspace admin for `aposdsu.org`.

1. In the Google Admin console, open **Account › Domains › Manage domains** and add `app.aposdsu.org` as a secondary domain. Google shows a verification record: add it wherever `aposdsu.org`'s DNS is managed.
2. Set up email for it, all on `app.aposdsu.org`: Google's MX records, an SPF record, DKIM (**Apps › Google Workspace › Gmail › Authenticate email**) and a DMARC record. The website stays on `hq.aposdsu.org`, so its DNS record isn't touched.
3. Create the users `services@app.aposdsu.org`, `notifications@app.aposdsu.org` and `calendar@app.aposdsu.org` (`files@` is in the next section). Turn on two-step sign-in for each and keep their passwords in the chapter's password manager.

## HQ's outside services

Sign up for each as `services@app.aposdsu.org`, except Vercel. Your card goes on any that ask for one.

- **Neon:** sign up at neon.com directly, never through Vercel's marketplace. Create two projects: production and "dev".
- **Cloudflare:** turning on R2 asks for a card. Make API tokens at the account level, not your user's.
- **Upstash:** don't create a team.
- **PostHog:** US hosting. Then invite your own login, and any admins you choose.
- **Google Cloud:** create both projects (the internal one and the external one) inside the chapter's Workspace, then add your own `@aposdsu.org` account as an Owner of both.
- **Vercel:** HQ's project stays on your own account. Also create a free Vercel account for `services@`, for the handover later (`docs/accounts.md`).

## HQ's files account and shared drive (shared file uploads)

HQ uploads shared files into the chapter's Google Drive as its own account. Do this once, as a Google Workspace admin for `aposdsu.org`.

1. In the Google Admin console, create the user `files@app.aposdsu.org` (first name "HQ", last name "Files"). Turn on two-step sign-in for it and keep its password in the chapter's password manager. Nobody signs in to it day to day.
2. In Google Drive, create a shared drive named "HQ" (or use an existing chapter shared drive) and add `files@app.aposdsu.org` as a **Content manager**.
3. Check that link sharing outside the chapter is allowed: in the Admin console, **Apps › Google Workspace › Drive and Docs › Sharing settings**, sharing outside `aposdsu.org` must be on, with "anyone with the link" allowed. Shared files already need this.
4. Once HQ is running, sign in to HQ as the system admin, open **Settings › Uploads**, and under "Shared file uploads" choose **Choose folder…**. Sign in to Google as `files@app.aposdsu.org` and pick (or create) the "HQ shared files" folder in that shared drive. Until then, uploading to shared files says it isn't set up; picking files from Drive still works.

HQ only ever sees the files it uploads or that someone picks for it, never the rest of the chapter's Drive.
