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

## HQ's files account and shared drive (shared file uploads)

HQ uploads shared files into the chapter's Google Drive as its own account. Do this once, as a Google Workspace admin for `aposdsu.org`.

1. In the Google Admin console, create the user `files@hq.aposdsu.org` (first name "HQ", last name "Files"). Turn on two-step sign-in for it and keep its password in the chapter's password manager. Nobody signs in to it day to day.
2. In Google Drive, create a shared drive named "HQ" (or use an existing chapter shared drive) and add `files@hq.aposdsu.org` as a **Content manager**.
3. Check that link sharing outside the chapter is allowed: in the Admin console, **Apps › Google Workspace › Drive and Docs › Sharing settings**, sharing outside `aposdsu.org` must be on, with "anyone with the link" allowed. Shared files already need this.
4. Once HQ is running, sign in to HQ as the system admin, open **Settings › Uploads**, and under "Shared file uploads" choose **Choose folder…**. Sign in to Google as `files@hq.aposdsu.org` and pick (or create) the "HQ shared files" folder in that shared drive. Until then, uploading to shared files says it isn't set up; picking files from Drive still works.

HQ only ever sees the files it uploads or that someone picks for it, never the rest of the chapter's Drive.
