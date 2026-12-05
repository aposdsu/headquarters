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
