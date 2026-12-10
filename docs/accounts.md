# Accounts, and handing them over

Who owns each outside service HQ uses, and what changes when HQ is handed over. Names only: no keys, passwords or card numbers ever go in this file. Update it the same day a service is added or changes hands.

## HQ's own accounts

HQ's Google accounts live on `app.aposdsu.org`, a subdomain that doesn't name the app, so they never need renaming when the app's name is settled (decided 2026-12-09). They are:

- `notifications@app.aposdsu.org` sends all app email.
- `calendar@app.aposdsu.org` owns the chapter's Google calendars.
- `files@app.aposdsu.org` uploads shared files to the chapter's shared drive.
- `services@app.aposdsu.org` is the login for every outside service except Vercel. HQ's code never signs in as it.

`services@` is the position account of whoever maintains HQ, so it changes hands through the transition task, like any position account. Because the services are on it from the start, nothing needs moving when Kingsley hands HQ over. One login opens every service, so it always has two-step sign-in on, and its password lives in the chapter's password manager.

Kingsley's card pays for any paid plan for now. Billing is separate from the login, so the card is swapped as its own step at handover.

| Service | Set up for launch | What HQ stores (names only) | At handover |
|---|---|---|---|
| GitHub | Already owned by the `aposdsu` organization | The GitHub App's id and private key | Nothing |
| Vercel | A project on Kingsley's own account, connected to the chapter's GitHub repo. See "Vercel" below | Every environment variable HQ needs lives here | See "Vercel" below |
| Neon | Signed up as `services@`, directly with Neon (never through Vercel's marketplace, which can't move). Two projects: production and "dev" | The database addresses, a Neon API key | Swap the card, if it's on the paid plan |
| Cloudflare (R2, and private messages later) | Signed up as `services@`. Keys are account-level API tokens, not personal ones | The account id, R2 access keys | Swap the card |
| Upstash (QStash) | Signed up as `services@`. No "team": a team's owner can never be changed | The QStash token and signing keys | Nothing |
| PostHog | An organization owned by `services@`, US hosting. Kingsley and the admins he chooses join with their own logins | The project key | Nothing |
| Google Cloud | The two projects, created as `services@` inside the chapter's Google Workspace (the internal project has to be inside it). Kingsley's own `@aposdsu.org` account is a second owner of both, so one account having a problem can't lock anyone out | Google sign-in ids and secrets, the API key | Nothing |

### Vercel

HQ's project stays on Kingsley's own Vercel account, because if HQ outgrows the free Hobby plan, he pays for Pro.

- `services@` has its own free Vercel account from the start. Hobby has no teams, so it can't be a member of Kingsley's project while HQ is on Hobby. It's used once, early on, to test with an empty project whether Vercel's transfer request works between two free accounts; Vercel's docs don't say.
- **If HQ stays within Hobby,** the project transfers to `services@` at handover. If the test showed transfers don't work, the project is recreated there instead: connect the same GitHub repo, re-enter the environment variables, add the domain. That takes about 30 minutes and loses nothing, because HQ's code lives in GitHub and its data in Neon and R2.
- **If HQ outgrows Hobby,** it moves to Kingsley's Pro team, and `services@` joins that team as a Viewer, which is free and read-only, so the chapter can always see what's running. At handover it becomes an Owner ($20 a month for that seat) and Kingsley leaves. If Kingsley's Pro team holds his own projects too, HQ's project moves into a chapter-owned Pro team instead.
- Kingsley's own Vercel login never changes.

## When the name and address are final

The app's name and its website address (`hq.aposdsu.org` for now) may change. HQ's email addresses stay on `app.aposdsu.org` whatever the name. HQ keeps the name and address in settings, never in its code, a check in CI (added with the project setup, #21) fails if anyone writes the address into the code, and the reviewer checks the name always comes from settings. Changing them later:

1. In Vercel, add the new address to the project and set the old one to redirect to it.
2. Update HQ's settings and environment: its address, its name, and the Google sign-in return addresses in both Google Cloud projects.
3. Send Google's branding check again (a new name, home page or privacy notice address all need it). It usually takes 2 to 3 business days, and the approved version stays live meanwhile, so members never see Google's warning screen.

None of this needs to wait for the name: Google's first branding check goes ahead now under the current name.

## Handing HQ over

When someone else takes over maintaining HQ:

1. Hand over `services@` through its position's transition task: the incoming maintainer changes its backup phone, backup email, two-step sign-in and password.
2. Swap the card on each paid service.
3. Move Vercel as "Vercel" above says.
4. Kingsley leaves PostHog's organization and the Google Cloud projects' owners, if he no longer needs them.
5. Update this file: who owns each service now.

## Sources

Checked on the providers' own pages, 2026-12-04:

- [Vercel: transferring projects](https://vercel.com/docs/projects/transferring-projects), [claiming deployments](https://vercel.com/docs/deployments/claim-deployments), [Hobby plan](https://vercel.com/docs/plans/hobby), [Pro plan seats](https://vercel.com/docs/plans/pro-plan), [redirecting domains](https://vercel.com/docs/domains/working-with-domains/deploying-and-redirecting)
- [Neon: transferring projects](https://neon.com/docs/manage/orgs-project-transfer), [organizations](https://neon.com/docs/manage/orgs-manage)
- [Cloudflare: changing the Super Administrator](https://developers.cloudflare.com/fundamentals/subscriptions-and-billing/change-super-admin/), [account-owned tokens](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/)
- [Upstash: teams](https://upstash.com/docs/common/account/teams)
- [PostHog: access control](https://posthog.com/docs/settings/access-control)
- [Google Workspace: adding a secondary domain](https://knowledge.workspace.google.com/admin/domains/add-a-user-alias-domain-or-secondary-domain)
- [Google: brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification), [OAuth app branding](https://support.google.com/cloud/answer/13464018)
