# headquarters

The chapter's web app: Next.js 16 (App Router) on Vercel. The brief is in `docs/brief.md`, the plan in `docs/roadmap.md`, and the decisions behind it in `docs/adr/`.

## Commands

The project's commands live in `agency.json` under `commands`. Run them with pnpm (Node.js 24):

| Command | What it does |
|---|---|
| `pnpm install --frozen-lockfile` | Installs the packages in `pnpm-lock.yaml` |
| `pnpm dev` | Runs the app at http://localhost:3000 |
| `pnpm lint` | ESLint, Prettier's format check, and the address check (`scripts/check-address.ts`) |
| `pnpm format` | Formats the code with Prettier and its Tailwind plugin |
| `pnpm exec next typegen && pnpm exec tsc --noEmit` | Type checks app, scripts and tests, in strict mode |
| `pnpm test` | Unit and integration tests (Vitest) in `tests/unit/` and `tests/integration/`, plus acceptance tests for criteria with no screen (`tests/acceptance/*.test.ts`). Database tests run on PGlite, so they need no keys and no Docker |
| `pnpm e2e` | The end-to-end suite (Playwright) in `tests/acceptance/`, at phone and desktop width, against a production build. Downloads Chromium the first time. Like `pnpm test`, it refuses to run when `DATABASE_URL` is a database on another computer |
| `pnpm build` | Builds the app |

CI runs every one of them on each pull request, and a pull request can't merge until they pass.

### The messages service

Private messages run in a small service of their own on Cloudflare (`workers/messages/`), with its own `package.json` and lockfile. The app never installs, type checks or builds it. All of it runs on your own computer, with no Cloudflare account. Install the app's packages first: the service shares its zod, ESLint, TypeScript and Playwright.

| Command | What it does |
|---|---|
| `pnpm --dir workers/messages install --frozen-lockfile` | Installs its packages |
| `pnpm --dir workers/messages dev` | Runs the service at http://localhost:8787, with its database, a pretend bucket and the made-up secret in `workers/messages/example.vars` |
| `pnpm --dir workers/messages lint` | ESLint. `pnpm lint` checks its formatting |
| `pnpm --dir workers/messages typecheck` | Writes the types of its settings from `wrangler.jsonc`, then type checks it |
| `pnpm --dir workers/messages test` | Its tests, inside Cloudflare's runtime |
| `pnpm --dir workers/messages load` | The load test: 150 people and 10 messages a second for 5 minutes, then pass or fail with the numbers. Add `--seconds 60` for a shorter look |
| `pnpm --dir workers/messages browsers` | Connects to it from Chromium, Firefox and WebKit. Downloads them the first time |

CI runs these when the service or `lib/messages/` changed, and in the merge queue for every change but a docs-only one.

### Database

| Command | What it does |
|---|---|
| `pnpm db:generate` | Writes a SQL migration in `drizzle/` from the changes in `server/db/schema.ts`. Commit it with the schema change |
| `pnpm db:migrate` | Applies the migrations in `drizzle/` to `DATABASE_URL_UNPOOLED` (or `DATABASE_URL`) |
| `pnpm db:seed` | Fills an empty, migrated database with the same made-up chapter every time. Never run it on production |

On your own computer these use the development database from `.env.local` (`docs/environment-variables.md`, "On your own computer"), which they load themselves; variables already set (as in CI) win. Migrations are expand-then-contract: the code already deployed must keep working against the new schema.

### Recovering the system admin login

System admins add, reset and remove each other on the System admins page. When nobody can sign in as one, someone with the production database's address runs the recovery command from their own computer (`docs/adr/0012`). It doesn't read `.env.local`, so it only touches the database you name:

| Command | What it does |
|---|---|
| `pnpm recover --email <address>` | Creates the first system admin, when there's none. The email may also be a member's: the two are separate logins, and the member's is never touched |
| `pnpm recover --reset --email <address>` | Resets that system admin after a lost password or authenticator: new password, two-step sign-in removed, every session signed out. With only one system admin, `--email` can be left out |
| `pnpm recover --first-member --first-name <name> --last-name <name> --email <address>` | Adds a new chapter's first member, as an admin, and prints a link where they set their password. Only while HQ has never had a member |
| `pnpm recover --first-member --new-link` | Prints a new link when theirs was lost or ran out, until they've joined. The old one stops working |

Set `DATABASE_URL` to the database's address in the same terminal first (PowerShell: `$env:DATABASE_URL = "<address>"`; macOS or Linux: `export DATABASE_URL="<address>"`). Without it the command stops and changes nothing. It prints a one-time password once; the system admin signs in with it at `/system/sign-in` and must set up an authenticator app before going any further. Each run adds an entry to the audit log saying the recovery command made the change.

The first member's two commands also need `BETTER_AUTH_URL`, set to HQ's own address, so the link leads there. The link works once, for 7 days, and only while the Invitations feature switch is on. It isn't emailed: HQ can't send email until an admin has connected the sending account. The member starts with no status, and adds the chapter's terms and statuses from the setup checklist.

### Changing feature switches from a command

When nobody can sign in to change a feature switch, a developer runs the switch command from their own computer, against the database named by `DATABASE_URL` (set it the same way as for the recovery command; it doesn't read `.env.local`):

| Command | What it does |
|---|---|
| `pnpm finish-deletions` | Says how many deleted accounts there are to go through, for a database on this computer |
| `pnpm finish-deletions --go-ahead` | Finishes the clean-up for any deleted account. Safe to run again. `BETTER_AUTH_SECRET` must be the one the app uses with that database; it stops before changing anything when it isn't. `CHAPTER_CONTACT_EMAIL` must be the app's too, so that address keeps its calendars; it stops when that's missing |
| `pnpm redact-advisor-email` | Says how many older audit log entries spell out the advisor's email address, and changes nothing |
| `pnpm redact-advisor-email --go-ahead` | Replaces the address in those entries with "withheld". Safe to run again |
| `pnpm switch list` | Prints every switch with its state, who it's on for, and when and by whom it last changed |
| `pnpm switch <name> off` | Nobody sees the feature |
| `pnpm switch <name> everyone` | Every member sees it |
| `pnpm switch <name> some <who>...` | Only the people named see it, for example `pnpm switch calendar-reading some testers` |

`<who>` is a group, position, account type or member by name (a member by full name or email). Write `group:Testers`, `position:...`, `type:...` or `member:...` when a name could be more than one of them. A name that isn't in the fixed list, or a person who can't be found, is refused and nothing changes. People see a change within a minute, and each one goes in the audit log as made by a developer. Who is in the Testers group is chosen in Groups and positions.

### Going back a version

When a new version breaks the live site, follow [Put the version before back](docs/runbooks/go-back-a-version.md).

### Restoring a backup

Every night `.github/workflows/backup.yml` dumps the production database, encrypts it and uploads it to the private backup bucket, which deletes backups after 30 days (`docs/adr/0005`). The same run then downloads the backup and restores it into a throwaway database, so each night's run checks that backup restores. To run it now, open **Actions › backup › Run workflow**. The daily sweep reports to error tracking when the newest backup is more than 48 hours old.

To restore one yourself, on Linux, macOS or WSL with bash, `gpg` and the Postgres 18 client tools (`psql`, `pg_restore`):

1. In Cloudflare, open **R2 › `<slug>-backups`** and download the backup you want. Each backup is named after the time it was made, in UTC.
2. Make an empty database to restore into. To test, run a throwaway one: `docker run --rm -d --name hq-restore -e POSTGRES_PASSWORD=restore -p 5433:5432 postgres:18` gives `postgres://postgres:restore@localhost:5433/postgres`. In a disaster, make a new empty Neon project or branch instead.
3. Type the backup passphrase (`BACKUP_PASSPHRASE`, in the chapter's password manager) without it showing or going into your shell history: `read -rs BACKUP_PASSPHRASE && export BACKUP_PASSPHRASE`.
4. Run `bash scripts/backup/restore.sh <downloaded file> <empty database address>`. It decrypts the file, restores it and compares every table's row count with the count saved when the backup was made. "Row counts match" means the restore is complete. Otherwise it names the tables that differ.
5. In a disaster, point the app's `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in Vercel at the restored database and redeploy. To clean up after a test, run `docker stop hq-restore`.

## Where things go

Where code goes and how files are named: `docs/code-layout.md`.

- `app/`: pages and route handlers. They hold no business rules; they call the actions below.
- `server/actions/`: every change in HQ, one action each, taking who is asking and what they sent. Each is defined with `defineAction` (`define.ts`): input checked with zod, permission checked, then the work and one audit log entry in one transaction. `getRequestActor()` (`server/request.ts`) gives the signed-in member to pass in, read once per request. How to add one: `.claude/skills/actions/SKILL.md`.
- `server/db/`: the database connection (`getDb()`), the schema and the seed.
- `server/auth.ts`, `server/accounts.ts`, `server/session.ts`: sign-in with Better Auth. Public sign-up is off; accounts are made only by `createAccount` (invitations, the recovery command). `getSignedInAccount(headers)` says who is signed in, from the signed cookie for up to 5 minutes.
- `server/features/`: feature switches for features still being built (`docs/adr/0013`): the fixed list (`list.ts`, built from one file per switch in `entries/`), `isOn(db, feature, access)` (`check.ts`, with the switch list kept in memory for a minute), the proxy's 404 for a switched-off feature's paths and test pages (`gate.ts`, called from `proxy.ts`), `requireFeature(feature)` for pages when a switch is on for some people (`page.ts`), and the check that refuses to start production with the test-only `APP_SWITCHES` (`startup.ts`, called from `instrumentation.ts`).
- Lists kept as one file per entry, so adding a feature edits no shared line: feature switches (`server/features/entries/`), menu pages (`server/menu-entries/`), background work (`server/jobs/work/`) and the proxy's 404 rules (`server/route-rules/`). Each file has an `order` where order matters. `pnpm lists` builds each folder's `index.generated.ts` (gitignored); install, typecheck and every package script that loads the app (`pnpm dev`, `pnpm build`, `pnpm test`, `pnpm db:migrate` and the rest) run it first, and Next and Vitest stop with a message when one is missing or out of date.
- `server/permissions/`: HQ's fixed list of permissions (`list.ts`) and the one permission check (`check.ts`): `loadAccess(db, memberId)` reads a member's admin role, positions, account type and grants for today once per request (the term whose dates include today decides, not the term marked current), then `can(access, permission)` and `listPermissions(access)` answer without the database.
- `server/clock.ts`: the only place server code reads the current time (`now()`), so tests can pin it.
- `lib/`: shared helpers that aren't actions.
- `tests/acceptance/`: end-to-end tests, written from each ticket before the code. Specs import `test` from `tests/support/test.ts`, which checks every page they visit with axe (WCAG 2.2 AA).
- `tests/support/auth.ts`: `signIn(context, email)` signs an end-to-end test's browser in as a seeded account in one step. Seeded accounts use the members' emails in `server/db/seed.ts` and the password `SEED_PASSWORD`.
- `tests/unit/`: Vitest tests. `tests/support/db.ts` gives each test its own fresh PGlite database with every migration applied.

The app's name and address come only from settings, never from the code: `pnpm lint` fails if the chapter's domain appears in code (`docs/accounts.md`).
