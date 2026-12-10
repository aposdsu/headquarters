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
| `pnpm test` | Unit and integration tests (Vitest) in `tests/unit/` and `tests/integration/` |
| `pnpm e2e` | The end-to-end suite (Playwright) in `tests/acceptance/`, at phone and desktop width, against a production build. Downloads Chromium the first time |
| `pnpm build` | Builds the app |

CI runs every one of them on each pull request, and a pull request can't merge until they pass.

## Where things go

- `app/`: pages and route handlers. They hold no business rules; they call the actions below.
- `server/actions/`: every business action, one server-side function each, taking who is asking and what they sent. It checks the input with zod, checks permission and does the work in one transaction. Pages, Server Actions, route handlers and a later phone app's API all call these (`docs/adr/0011-ready-for-a-phone-app-without-building-its-api-now.md`).
- `lib/`: shared helpers that aren't actions.
- `tests/acceptance/`: end-to-end tests, written from each ticket before the code. Specs import `test` from `tests/support/test.ts`, which checks every page they visit with axe (WCAG 2.2 AA).
- `tests/unit/`: Vitest tests.

The app's name and address come only from settings, never from the code: `pnpm lint` fails if the chapter's domain appears in code (`docs/accounts.md`).
