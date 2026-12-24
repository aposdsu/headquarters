# Testing and environments

Where HQ runs, what each place is for, and how outside services are stood in for. How to run and write tests is in [`tests/README.md`](../tests/README.md).

## Environments

| Environment | For | Data | Outside services |
|---|---|---|---|
| Your computer | Building and trying whole features | Made up, in a database on the computer | Mocks (`APP_MOCKS=1`) |
| CI | The checks on every pull request and in the merge queue | Made up, in a throwaway database | Mocks and the tests' own small servers |
| Preview of one pull request | Looking at something that behaves differently on Vercel | Made up, in its own database, refilled by each build | No Google, QStash, push or PostHog keys. Real test bucket and test copy of the messages service |
| Dev site ([not on yet](runbooks/turn-on-the-dev-site.md)) | Every version, checked before members get it | Made up, in its own database that's kept | Mocks, with the same test bucket and messages service |
| Live, `app.aposdsu.org` | Members | Real | Real |

Real members' details stay in the live database and its backups.

## Run the whole app with no outside account

1. Start an empty Postgres on this computer. Point `DATABASE_URL` and `DATABASE_URL_UNPOOLED` at it, and set the sign-in values and `APP_MOCKS=1` ([On your own computer](environment-variables.md#on-your-own-computer)).
2. Run `pnpm db:migrate`, then `pnpm db:seed` for the made-up chapter, then `pnpm dev`.
3. Open `/test/mocks` for the inbox, the files and the pushes, and to choose what each service answers next.

To start over, empty the database and repeat step 2. For one browser spec, `pnpm e2e:local <spec>` does all of this in a throwaway database.

## Outside services

- **One mock each,** in `server/mocks/`, built from the service's page in [`docs/services/`](services/). A test that needs the service uses that mock. If it can't do what the test needs, extend it.
- **Failures on demand:** `server/mocks/failures.ts` lists what each one can be told to do, such as refuse, run out of time or hit its limit. A change to a request covers success and each failure that can happen to it, and checks what the person sees.
- **Never mock HQ's own code or its database.** Tests use a real Postgres, or PGlite for integration tests.
- The page, the mock and its saved answers change together, in the pull request that changes the request.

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

- Today a landing on `main` goes straight to the live site. With the dev site on, it goes there first ([0022](adr/0022-a-dev-site-before-the-live-site.md)).
- [Put the version before back](runbooks/go-back-a-version.md) restores code, never data. So a database change has to work with the version before it: add the new structure in one release, and remove the old one in a later release.
