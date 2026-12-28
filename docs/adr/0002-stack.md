# Stack: Next.js on Vercel, Postgres on Neon, files on Cloudflare R2

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review. The client chose the main services before the review (see `docs/brief.md`, Constraints); this record confirms them and settles the rest.
- **Date:** 2026-12-02, changed 2026-12-25 (photo quality, size and the image limit have no setting)

## In plain English

HQ is one TypeScript web app built with Next.js, hosted on Vercel's free plan. Chapter records live in a Postgres database on Neon's free plan, files live in Cloudflare R2, background jobs run through Upstash QStash, and errors go to PostHog. These were the client's choices and they hold up, except error tracking, which moved from Sentry to PostHog on 2026-12-03 (`docs/adr/0015-recording-how-members-use-hq.md`). Each is free at our size and swappable later without rewriting the app.

The tech lead changed three smaller things. HQ connects to Neon the way Neon now recommends for Vercel. It uses a much smaller package for R2 than Amazon's. And it calls Google's APIs directly instead of installing Google's very large package. Every package HQ needs is listed below, so the client approves them all in this PR instead of one at a time.

## Decision

### Language, framework and hosting

- TypeScript in strict mode, everywhere: app, scripts and tests.
- Next.js 16 with the App Router and React 19. HQ already runs it. Engineers read the Next.js docs bundled in `node_modules/next/dist/docs/` before writing code (see `AGENTS.md`).
- Vercel Hobby with Fluid compute and the Node.js runtime. Nothing that touches the database runs on the Edge runtime.
- Node.js 24 LTS and pnpm, as in `package.json` and CI.
- The app's name, its address and its email addresses come only from settings, never written into the code, because the name and subdomain aren't final and other chapters use their own. A check in CI fails if `aposdsu` (which covers the address and the chapter's domain) appears in code outside the settings and test data, and the reviewer checks that the app's name is never written into screens or emails (`docs/accounts.md`, decided 2026-12-04).

### How each kind of page is rendered

| Page | Rendering |
|---|---|
| Sign-in screen at `/`, About page, privacy notice, help page | Static, built at deploy. A signed-in member's home page is also at `/`: Next.js's proxy reads only the session cookie and shows the home page in place of the sign-in screen, without changing the address |
| Public event and calendar pages for guests | Cached, and refreshed when the event changes, so visitors and crawlers don't wake the database |
| Everything a signed-in member sees | Rendered on the server for each request |
| Interactive parts (check-in scanner, month calendar, heat map, file picker) | Small client components inside server-rendered pages |

### Data

- Postgres on Neon Free, fixed at the smallest size (0.25). How HQ stays inside its free hours is in "Keeping the database inside its free hours".
- Drizzle ORM for queries and schema. Migrations are written by `drizzle-kit`, committed as SQL, and follow expand-then-contract.
- Connection: node-postgres (`pg`) over TCP to Neon's pooled address, with a pool of one or two connections and a short idle timeout, attached with `attachDatabasePool` from `@vercel/functions` so idle connections close before Vercel pauses the function. Neon's Vercel guide recommends this for Fluid compute. It replaces Neon's serverless driver from `docs/services.md`, and it lets tests and CI use an ordinary Postgres with the same driver.
- Every business action runs in one transaction, with constraints in the database (see `docs/engineering-principles.md`).

### Services the code talks to

| Need | Choice |
|---|---|
| Sign-in | Better Auth: email and password, Google, two-step sign-in. Session cookie cache on (5 minutes), rate limits stored in the database, Google tokens encrypted |
| Input checks | zod, at every boundary: forms, route handlers, job payloads and Google's responses |
| Background jobs | An outbox table in Postgres, delivered through QStash (see "Background jobs") |
| Files | Cloudflare R2 through `aws4fetch`, a small S3-signing package. Uploads go straight from the browser to R2 with a signed link for one file of an exact size and type. Files are private, and members open them through links that last one hour. Every upload is made small in the browser first (see "Uploads are made small before they leave the phone") |
| Email | Gmail API from HQ's sending account. Messages are built with nodemailer's message composer (see "App email") |
| Google Calendar, Gmail, Drive | Called with `fetch` through one small client in HQ that sets timeouts, retries on rate limits and outages with backoff, and checks responses with zod. Google's `googleapis` package isn't used: it's very large and HQ calls about fifteen endpoints |
| Push notifications | Standard Web Push with `web-push` |
| QR codes | `qrcode`. The changing check-in code is computed in HQ |
| Spreadsheet imports | CSV, read with `papaparse`. Excel and Google Sheets both save CSV. Downloads are CSV written by HQ |
| Dates, time zones, repeating events | `date-fns` with `@date-fns/tz`. Repeating events use `rrule`, which reads Google Calendar's repeat rules |
| Errors | PostHog error tracking, from the browser and the server, with no personal data in error reports (`docs/adr/0015-recording-how-members-use-hq.md`) |
| Interface | Tailwind 4 and shadcn/ui, built from `DESIGN.md` tokens |

### Tests and tools

- Vitest for unit and integration tests. Integration tests run against PGlite, a real Postgres that runs inside the test process, so no one needs Docker.
- Playwright for acceptance tests, with axe for accessibility checks. In CI they run against a throwaway Postgres in the GitHub runner. Locally they use a separate Neon project for development, never the production one.
- Prettier, with its Tailwind plugin, for formatting. ESLint with Next's config, as now.

### Uploads are made small before they leave the phone

Like a social network, HQ never stores an original image. Every image uploaded anywhere in HQ is made small in the member's browser first, using the browser's built-in canvas (no package, no server work). Social networks don't publish their compression settings; what they publish is size (Instagram keeps photos up to 1,080 pixels wide). HQ uses two levels, chosen by where the image is uploaded:

- **Photo:** compressed more, because the eye doesn't notice it in photographs. Quality 80.
- **Graphic:** compressed lightly and kept larger, so text and sharp edges in flyers and screenshots stay crisp. Quality 92.

| Upload | Level | Longest side | Typical result from a 4 to 20 MB original |
|---|---|---|---|
| Profile photo | Not compressed beyond the crop (client decision, 2026-12-08): saved at quality 92 so faces stay sharp | The circle the member chose, as a square, saved twice: 512 and 128 pixels | About 120 KB for both |
| Check-in photo | Photo | 1,280 pixels | About 150 KB, deleted when the event closes |
| Event photos | Photo | 1,600 pixels | 200 to 400 KB |
| Announcement images, flyers, event flyers, blog-style images | Graphic | 2,048 pixels | 400 KB to 1 MB |
| Images for a task or form (such as a photo of a transcript) | Graphic | 2,048 pixels | 400 KB to 1 MB, deleted after approval by default |
| Chapter logo | Kept as PNG (keeps a transparent background) | 512 pixels | Under 100 KB |
| Any other image added later | Graphic, unless it's clearly a photo | 2,048 pixels | |
| PDFs and other documents | Kept as they are: shrinking them in the browser can make scans unreadable | | Capped at 10 MB |

- **Format:** WebP where the browser can produce it (Chrome and Android), otherwise JPEG at the same quality. Safari on iPhone can show WebP but can't produce it from the browser, and silently hands back a much larger PNG instead, so HQ checks what it got and uses JPEG.
- If the re-saved image would be bigger than the original (common for a small flyer that's already optimised), HQ keeps the original, unless it's a photo carrying location data.
- Re-saving drops a photo's hidden details, including the GPS location phones record, so a photo never reveals where someone lives.
- The signed upload link accepts only the made-small file's exact size and type, and HQ refuses any image over 2 MB, so nobody can skip the step and upload a large original. Videos aren't accepted.
- Images are shown straight from R2 at the size they were saved, not through Vercel's image optimisation, which has its own free-plan limit and works poorly with links that expire after an hour.
- Uploads from iPhones and Android phones are tested in December, including iPhone photos in Apple's HEIC format.
- **These values are fixed in the code** (changed 2026-12-25, the client's decision). From 2026-12-03 until then, the system admin could change the quality and longest side for each level (photo and graphic), and the image and document size caps. Nobody can judge a quality of 80, and a wrong value makes every photo blurry or fills the storage, so the table above is what HQ uses, with the 2 MB image cap. Only the document cap is a system admin setting: 10 MB to start, from 1 to 100 MB. A change applies to new uploads only; files already stored aren't re-processed.

### Every stored file has a record (client decision, 2026-12-08)

- Every object HQ puts in R2 has a row in a `stored_files` table: its key, bucket, kind (profile photo, announcement image, description image, event file, check-in photo, task upload, store photo, logo), size, content type, who uploaded it and when, and what it belongs to (the kind of record and its id). The row is written when the signed upload link is made, and confirmed when the browser reports the upload done.
- HQ adds and deletes R2 objects only through this table, so nothing is ever deleted by hand in Cloudflare's dashboard. Deleting marks the row deleted (who, when, why) and keeps it, and writes an audit log entry.
- **Replacing deletes the old file at once:** a new profile photo deletes the previous one, so old profile photos never pile up. A removed photo, check-in photos when their event closes, task uploads after approval, and uploads never confirmed after a day are deleted the same way by the daily sweep. Backups aren't stored files: they're in their own bucket, and R2 deletes them after 30 days (see 0005).
- **The daily check** lists the bucket and compares it with the table. A file with no record is flagged on the System page, never deleted automatically.
- **Stored files** (DESIGN.md › Stored files) is the system admin's page over this table: by kind and size, what each file belongs to, "In use", "Not in use" or "Leftover" (called "No record" until 2026-12-25: the words say what it is to someone who doesn't know the table). Current profile photos and the logo can't be deleted there.

### Performance budget

- Under 500 KB transferred on first load of any page.
- Largest Contentful Paint under 2.5 seconds, and Interaction to Next Paint under 200 ms, on a mid-range phone over 4G.
- Images sized and lazy-loaded below the fold. Fonts self-hosted, as `DESIGN.md` says.

### Packages to approve

Already installed: `next`, `react`, `react-dom`, `tailwindcss`, `@tailwindcss/turbopack`, `typescript`, `eslint`, `eslint-config-next`, and the `@types` packages for Node and React.

| Package | Why | License |
|---|---|---|
| `better-auth` | Sign-in, sessions, two-step sign-in, Google | MIT |
| `drizzle-orm` | Database queries and schema | Apache-2.0 |
| `pg` | Postgres connection | MIT |
| `@vercel/functions` | `attachDatabasePool`, so idle database connections close | Apache-2.0 |
| `zod` | Input and response checks | MIT |
| `@upstash/qstash` | Sending jobs and checking QStash's signature on delivery | MIT |
| `aws4fetch` | Signing R2 requests and upload links (the one S3 package approved with R2) | MIT |
| `nodemailer` | Building correct email messages for the Gmail API | MIT-0 |
| `web-push` | Push notifications to installed phones | MPL-2.0 |
| `qrcode` | Check-in QR codes | MIT |
| `papaparse` | Reading imported CSV files | MIT |
| `date-fns`, `@date-fns/tz` | Dates in the chapter's time zone | MIT |
| `rrule` | Repeating events in Google Calendar's format | BSD-3-Clause |
| `posthog-node` | Error tracking on the server: Next.js's own error hook (`onRequestError` in `instrumentation.ts`) sends errors from pages, form actions and route handlers to PostHog (`docs/adr/0015-recording-how-members-use-hq.md`) | MIT |
| `posthog-js` | Click tracking, recordings of visits, heat maps and browser errors, approved by the client with question 21 (`docs/adr/0015-recording-how-members-use-hq.md`) | Apache-2.0 and MIT |
| `recharts` | Charts in the report builder, through shadcn/ui's chart component and styled to match `DESIGN.md`, approved by the client on 2026-12-04 (#155) | MIT |
| `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `tw-animate-css`, `sonner` | What shadcn/ui components are built on | MIT, Apache-2.0, ISC |
| Development: `drizzle-kit` | Writing and running migrations | MIT |
| Development: `vitest`, `@electric-sql/pglite` | Unit and integration tests | MIT, Apache-2.0 |
| Development: `@playwright/test`, `@axe-core/playwright` | Acceptance and accessibility tests | Apache-2.0, MPL-2.0 |
| Development: `prettier`, `prettier-plugin-tailwindcss` | Formatting | MIT |
| Development: `@posthog/nextjs-config` | Uploads source maps to PostHog at each production build, so errors point to the right line of code | MIT |
| Development: `@types/pg`, `@types/web-push`, `@types/qrcode`, `@types/papaparse`, `@types/nodemailer` | Types for the packages above | MIT |

No other development packages are needed. Node.js 24 runs TypeScript scripts (the recovery command, seeding) directly and loads `.env` files itself, screens are tested with Playwright rather than a simulated browser, and the shadcn command-line tool runs with `pnpm dlx` when components are added, without being installed.

MPL-2.0 (`web-push`, `@axe-core/playwright`) only asks that changes to those packages' own files be shared. HQ uses them unchanged, so it doesn't affect HQ's MIT license.

Fonts are chosen by the designer and approved in `DESIGN.md`. A rich-text editor isn't in this list. If a later answer needs one (meeting minutes written in HQ, for example), it comes back for approval.

### Stack pack

The agency has no stack pack for Next.js; the only one is for Astro. The tech lead sets up the project by hand right after this PR merges: the scaffold above, test tools, the `agency.json` commands and the CI steps. A Next.js stack pack is recorded as a gap in the agency's tools.

## Consequences

- `docs/services.md` changes: Neon is reached over TCP, not the serverless driver.
- Some Google API calls take a little more code than with Google's package, all in one client file.
- CSV is the only import format. If the APOonline export turns out to be Excel-only, reading `.xlsx` needs another package and another approval. The export is tested in milestone 1.
- `rrule` is mature but changes rarely. If it fails on a Google repeat rule, HQ falls back to the repeat options its own form offers.

## Alternatives considered

- **Neon's serverless driver.** What `docs/services.md` planned. Neon now recommends it for classic serverless, and TCP with a pool for Vercel's Fluid compute. TCP also means tests use the same driver as production.
- **The AWS SDK for R2.** Two large packages (`@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`) where `aws4fetch` does the same signing.
- **Vercel Blob instead of R2.** The client compared them on 2026-12-02 (`docs/services.md`). The tech lead agrees with R2: ten times the space, free downloads, and it bills cents over the free tier instead of stopping. Its risks are handled as the roadmap says: a $1 budget alert, size and type limits on uploads, and uploads only by signed-in members.
- **Docker for local Postgres.** Not installed on the client's computer, and PGlite covers tests without it.

## Sources

- [Neon: connecting from Vercel](https://neon.com/docs/guides/vercel-connection-methods)
- [Vercel: `@vercel/functions` and `attachDatabasePool`](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package)
- [Better Auth: session cookie cache](https://better-auth.com/docs/concepts/session-management), [rate limits](https://better-auth.com/docs/concepts/rate-limit), [OAuth tokens](https://better-auth.com/docs/concepts/oauth)
- License and version of each package from the npm registry, 2026-12-02
- [Can I use: canvas WebP export](https://caniuse.com/mdn-api_htmlcanvaselement_todataurl_type_parameter_webp) and [WebKit bug 226950](https://bugs.webkit.org/show_bug.cgi?id=226950): Safari can't export WebP from a canvas
- [Instagram Help: image resolution of photos you share](https://help.instagram.com/1631821640426723/)
