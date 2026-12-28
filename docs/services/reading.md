# What the app can read from each service

What each service's API offers for the system admin's Services and Logs pages, on the plan we have. Checked on 2026-12-25 from each service's own docs, and its public address where noted. "Read today" says what the Services pages read (2026-12-28).

| Service | What it can tell us | How | Key | History | Read today |
|---|---|---|---|---|---|
| Vercel | Deployments: what went live, when, and what failed | The "Vercel" result on each commit: GitHub's `GET /repos/{owner}/{repo}/commits/{ref}/status` (seen on `main`, 2026-12-25). It has no count of the day's deployments. GitHub's own deployments list doesn't have Vercel's. Vercel's `GET /v7/deployments` has both | None through GitHub: the repo is public. Vercel's key can be limited to a project, but its docs don't offer a read-only one, so we don't use it | GitHub keeps them | Yes |
| Vercel's logs | The app's own log lines | Not on Hobby: drains need Pro, and the logs page names only the dashboard and command line | | 1 hour | No |
| Neon | Hours awake, data sent, storage | `GET /api/v2/projects/{id}` | The project's key, which we have. It can also change the project | This month | Yes |
| Neon | Waking, sleeping and failures | `GET /api/v2/projects/{id}/operations` | The same | About 6 months | Yes |
| Upstash QStash | Each message delivered or failed | `GET /v2/logs`, `GET /v2/dlq` | The token we have | 3 days on Free | Yes |
| Cloudflare R2 and Workers | Storage, requests, rows and errors | The GraphQL analytics API | A read-only analytics token | At least 31 days a query for R2 | In part |
| Cloudflare's messages service logs | Its log lines and errors | `POST /accounts/{id}/workers/observability/telemetry/query` | Not stated | 7 days, 0.5 GB on Free | No |
| Cloudflare account | Who changed what in the account | `GET /accounts/{id}/audit_logs` | Audit Logs Read | 18 months | Yes |
| The domain | The date it's paid until, and automatic renewal | `GET /accounts/{id}/registrar/registrations/{domain}` | Registrar Domains Read | Now | Yes |
| GitHub | Backups, tests and releases | `GET /repos/{owner}/{repo}/actions/runs` | None for a public repo, at 60 requests an hour for each address; more with the GitHub App | GitHub keeps them | Yes |
| PostHog | People a day, pages opened, errors | `POST /api/projects/{id}/query/` | A personal key with only Query Read | 1 year on Free | Yes |
| Google Workspace | Sign-ins to the app's own accounts | Admin SDK Reports, `activity/users/all/applications/login` | An administrator's permission, which is wide. Left out for that reason | 180 days | No |
| Status pages | Whether a service reports a problem | `/api/v2/status.json` at vercel-status.com, status.upstash.com, cloudflarestatus.com and githubstatus.com; `incidents.json` at Google's two. All answered with no key on 2026-12-25 | None | | Yes |

**No open status feed found:** Neon and PostHog. Whether they answer our own request stands in for it.

**Not confirmed:**

- Whether the QStash, Neon operations, Cloudflare audit log and PostHog query calls all work on our free plans. Their docs name no plan limit, but don't promise it either. Each is tried once with a real key before it's built.
- Built on 2026-12-28 from the docs alone: no key was on the computer it was built on, so none of the calls above was tried with a real one. The first visit to each page on the live site is that try. Neon's operations, QStash's logs and list of undelivered messages, Cloudflare's audit log and registration, and PostHog's query each need a look then. Cloudflare's token (`CLOUDFLARE_READ_TOKEN`) and PostHog's (`POSTHOG_READ_KEY`) don't exist yet.
- How PostHog's API lists errors or marks one as fixed: its page wouldn't load. The app keeps its own list of errors, so it doesn't rely on this.

**Sources:** [Vercel deployments](https://vercel.com/docs/rest-api/deployments/list-deployments), [Vercel runtime logs](https://vercel.com/docs/logs/runtime), [Vercel drains](https://vercel.com/docs/drains), [Neon project](https://neon.com/docs/reference/api/projects/get-project), [Neon operations](https://neon.com/docs/manage/operations), [QStash logs](https://upstash.com/docs/qstash/api/events/list), [QStash pricing](https://upstash.com/pricing/qstash), [R2 metrics](https://developers.cloudflare.com/r2/platform/metrics-analytics/), [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), [Cloudflare audit logs](https://developers.cloudflare.com/fundamentals/account/account-security/audit-logs/), [Cloudflare Registrar](https://developers.cloudflare.com/api/resources/registrar/), [GitHub runs](https://docs.github.com/en/rest/actions/workflow-runs), [PostHog queries](https://posthog.com/docs/api/queries), [PostHog sharing](https://posthog.com/docs/product-analytics/sharing), [Google login reports](https://developers.google.com/workspace/admin/reports/v1/guides/manage-audit-login), [GitHub's status API](https://www.githubstatus.com/api).
