# Testing and environments

Where HQ runs, what each place is for, and how outside services are stood in for. How to run and write tests is in [`tests/README.md`](../tests/README.md).

## Environments

| Environment | For | Data | Outside services |
|---|---|---|---|
| Your computer | Building and trying whole features | Made up, in a database on the computer | Mocks (`APP_MOCKS=1`) |
| CI | The checks on every pull request and in the merge queue | Made up, in throwaway databases | The tests' own fakes, and the mocks where a test is about them |
| Preview, from the `preview` label | Looking at something that behaves differently on Vercel | Made up, in its own database, refilled by each build | No Google, QStash, push or PostHog keys. Real test bucket and test copy of the messages service |
| Dev site ([not on yet](runbooks/turn-on-the-dev-site.md)) | Every version, checked before members get it | Made up, in its own database that's kept | Mocks, with the same test bucket and messages service |
| Live, `app.aposdsu.org` | Members | Real | Real |

Real members' details stay in the live services and their backups, never in the other four.

## Run the whole app with no outside account

1. Run `pnpm install`, and start an empty Postgres on this computer. In `.env.local`, point `DATABASE_URL` and `DATABASE_URL_UNPOOLED` at it, and set the sign-in values and `APP_MOCKS=1` ([On your own computer](environment-variables.md#on-your-own-computer)).
2. Run `pnpm db:migrate`, then `pnpm db:seed` for the made-up chapter, then `pnpm dev`.
3. Sign in as any made-up member: their emails and the password, `SEED_PASSWORD`, are in `server/db/seed.ts`.
4. Open `/test/mocks` for the inbox, the files and the pushes, and to choose what each service answers next.

To start over, empty the database and repeat step 2. To run one browser spec, use `pnpm e2e:local <spec>`: it needs Docker, makes its own throwaway database, and uses the tests' fakes instead of the mocks.

## Outside services

- **The app's mocks,** in `server/mocks/`, are built from each service's page in [`docs/services/`](services/). They answer on your computer and on the dev site.
- **The tests' fakes** are what browser specs talk to: `tests/acceptance/fake-*-server.ts` for Google, GitHub, Neon and link previews, and `tests/support/fake-r2-server.ts` for storage.
- **Extend the one that's there.** A test never brings a new stand-in for a service that has one.
- **Failures on demand:** `server/mocks/failures.ts` lists what each mock can be told to do, such as refuse, run out of time or hit its limit. A change to a request covers success and each failure that can happen to it, and checks what the person sees.
- **Never mock the behavior the test is about.** Replacing what's around it is fine: the database connection with a test database, the queue, the clock or the request.
- The page, the mock and its saved answers change together, in the pull request that changes the request.
- **A weekly check keeps them true.** The `mock-drift` workflow (Mondays, no pull request waits for it) compares what `scripts/mock-drift/relied-on.json` lists, and the example answers it names, with each service's published description, and opens a ticket titled `Mock check: ...` for each difference in something listed. A service with no such description (Web Push, PostHog, Vercel, GitHub Actions, Better Auth, Cloudflare Messages) gets a ticket when its page's "Last checked" is over 90 days old. It only downloads public files and uses no key. A request, permission, field or error added to the code goes in that list in the same pull request. Errors are compared only where the description lists them: GitHub and QStash by status, S3 by name. Google's descriptions (APIs and sign-in) and Neon's list none HQ could be checked against, so those errors are not checked. Run it by hand with `node scripts/mock-drift.ts`.

## The journeys that must never break

Each has browser specs in `tests/acceptance/`. When one is broken on `main` or on the live site, fixing it comes before other work.

| Journey | Specs |
|---|---|
| Accept an invitation and join | `invitations*`, `onboarding*` |
| Sign in, with and without Google | `sign-in*`, `two-step-sign-in*`, `google-sign-in*` |
| Check in at an event, seventy people at once | `check-in*`, and `pnpm rehearse` |
| Get credit and see progress | `credit*`, `requirement-progress*` |
| See what's owed | `dues*` |
| Only see and do what your position allows | `roles-and-grants*`, `system-page-access*` |

Anything else is tested at the lowest level that can catch the problem: a rule in a unit test, saving and permissions in an integration test, and a browser spec for what only a browser shows.

## Releases

- Today a landing on `main` goes straight to the live site. After the switch, changes land on `staging`, run on the dev site first, and move to `main` when its check passes ([0022](adr/0022-a-dev-site-before-the-live-site.md)).
- [Put the version before back](runbooks/go-back-a-version.md) restores code, never data. So a database change has to work with the version before it: add the new structure in one release, and remove the old one in a later release.
