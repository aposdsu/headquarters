# Accounts, and moving them later

Who owns each outside service HQ uses, and how to move it to a chapter account later. Names only: no keys, passwords or card numbers ever go in this file. Update it the same day a service is added or changes hands.

## For launch: Kingsley's own accounts

HQ's outside services start on Kingsley's own accounts, with his card, because he maintains HQ for now and the app's name and address aren't final (decided 2026-12-04). They move to a chapter-owned services account once the name and address are settled and HQ has someone else to maintain it.

So that moving never touches Kingsley's own account, HQ is kept separate inside each service: its own project, organization or login, never mixed with anything personal.

| Service | Set up for launch | What HQ stores (names only) | Moving it later | What changes in HQ when it moves |
|---|---|---|---|---|
| GitHub | Already owned by the `aposdsu` organization | The GitHub App's id and private key | Nothing to move | Nothing |
| Vercel | A project on Kingsley's account, connected to the chapter's GitHub repo | Every environment variable HQ needs lives here | See "Vercel" below | Nothing, or re-entering the environment variables if the project is recreated |
| Neon | A Neon organization just for HQ, on Kingsley's account, signed up directly with Neon (never through Vercel's marketplace, which can't move). Two projects in it: production and "dev" | The database addresses, a Neon API key | Invite the chapter account to HQ's organization as Admin, then leave it. Kingsley's own account is untouched | Nothing: Neon says moving doesn't change a project's database address |
| Cloudflare (R2) | A Cloudflare login used only for HQ, signed up with an address Kingsley owns just for this. Keys are account-level API tokens, not personal ones | The account id, R2 access keys | Add the chapter account as Super Administrator, change billing, then remove Kingsley's login. Files can't move between Cloudflare accounts, but this whole HQ-only account can | Nothing: account-level tokens keep working after a person is removed |
| Upstash (QStash) | An Upstash login used only for HQ, signed up the same way. No "team": a team's owner can never be changed | The QStash token and signing keys | Change that login's email to the chapter account | Not confirmed: test once whether the token and keys stay the same |
| PostHog | A PostHog organization just for HQ, on Kingsley's account | The project key | Make the chapter account an Owner of HQ's organization, then leave it | Nothing expected |
| Google Cloud | The two projects, created with Kingsley's `@aposdsu.org` account inside the chapter's Google Workspace (the internal project has to be inside it) | Google sign-in ids and secrets, the API key | Add the chapter account as Owner of both projects | Nothing |

The card on each paid account is Kingsley's for now. Billing is separate from who logs in, so on moving day the card is swapped as its own step.

### Vercel

HQ runs on Kingsley's Vercel account for as long as that suits:

- **If HQ stays within the free Hobby plan's limits,** the HQ project moves to a chapter-owned Vercel account. Vercel's transfer request is the first try; its docs don't say whether it works between two free accounts, so it's tested once with an empty project first. If it doesn't work, the project is recreated in the chapter's account: connect the same GitHub repo, re-enter the environment variables, add the domain. That takes about 30 minutes and loses nothing, because HQ's code lives in GitHub and its data in Neon and R2.
- **If HQ outgrows Hobby,** it stays on Kingsley's Pro team. The chapter's services account joins that team as a Viewer, which is free and read-only, so the chapter can always see what's running. On handover day it becomes an Owner ($20 a month for that seat) and Kingsley leaves. If Kingsley's Pro team holds his own projects too, HQ's project moves into a chapter-owned Pro team instead.
- Kingsley's own Vercel login never changes.

## When the name and address are final

The app's name and its subdomain (`hq.aposdsu.org` for now) may change. HQ keeps both in settings, never in its code, a check in CI (added with the project setup, #21) fails if anyone writes the address into the code, and the reviewer checks the name always comes from settings. Changing them later:

1. Add the new subdomain to the chapter's Google Workspace as a secondary domain, with its email records: Google's verification record, MX, SPF, DKIM and DMARC.
2. Rename HQ's Google accounts (`notifications@`, `calendar@`, `files@`) to the new subdomain. Google keeps each old address as an alias, so mail sent to it still arrives. Sign-in uses the new address from then on.
3. In Vercel, add the new address to the project and set the old one to redirect to it.
4. Update HQ's settings and environment: its address, its name, its email addresses, and the Google sign-in return addresses in both Google Cloud projects.
5. Send Google's branding check again (a new name, home page or privacy notice address all need it). It usually takes 2 to 3 business days, and the approved version stays live meanwhile, so members never see Google's warning screen.

None of this needs to wait for the name: Google's first branding check goes ahead now under the current name.

## Moving to the chapter's services account

Once the name and address are final, and before Kingsley hands HQ over:

1. Create the chapter's services account in Google Workspace (`services@` on the final subdomain). It's the position account of whoever maintains HQ, so it changes hands through the transition task, and it always has two-step sign-in on.
2. Move each service as the table above says, one at a time, and check HQ still works after each.
3. Swap the card on each paid account.
4. Update this file: who owns each service now.

## Sources

Checked on the providers' own pages, 2026-12-04:

- [Vercel: transferring projects](https://vercel.com/docs/projects/transferring-projects), [claiming deployments](https://vercel.com/docs/deployments/claim-deployments), [Pro plan seats](https://vercel.com/docs/plans/pro-plan), [redirecting domains](https://vercel.com/docs/domains/working-with-domains/deploying-and-redirecting)
- [Neon: transferring projects](https://neon.com/docs/manage/orgs-project-transfer), [organizations](https://neon.com/docs/manage/orgs-manage)
- [Cloudflare: changing the Super Administrator](https://developers.cloudflare.com/fundamentals/subscriptions-and-billing/change-super-admin/), [account-owned tokens](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/), [moving R2 data](https://developers.cloudflare.com/r2/data-migration/super-slurper/)
- [Upstash: teams](https://upstash.com/docs/common/account/teams)
- [PostHog: access control](https://posthog.com/docs/settings/access-control)
- [Google Workspace: changing a user's email address](https://knowledge.workspace.google.com/admin/users/overview-changing-a-directory-users-name-or-email-address), [adding a secondary domain](https://knowledge.workspace.google.com/admin/domains/add-a-user-alias-domain-or-secondary-domain)
- [Google: brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification), [OAuth app branding](https://support.google.com/cloud/answer/13464018)
