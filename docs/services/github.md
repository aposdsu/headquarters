# GitHub: bug reports

What GitHub does with each request the app makes when a member reports a bug. A mock and its tests should be built from this page.

- **Kept true by:** whoever changes the code that makes these calls, in the same PR. The tech lead checks it.
- **Last checked:** 2026-12-23, by reading each source below. No issue was filed.
- **Compared with:** GitHub's reference pages for version `2022-11-28`, the one HQ asks for, and `2026-03-10`, the newest. GitHub also has a [machine-readable description](https://github.com/github/rest-api-description), which wasn't compared.
- **How to read it:** a fact ends with its source, such as [H1]. **HQ** marks what this app does. **Unknown** marks what no source says, with what would settle it. A line with none of these is a mistake.
- **Where HQ does this:** `server/github.ts` (all four requests) and `server/actions/bugs.ts`.

## The short version

1. **A report becomes a public issue,** and GitHub tells everyone who watches the repository [H1].
2. **GitHub can leave out the label without saying so** when the App may not set it [H1].
3. **404 often means "you may not see this"** [H4], not "it doesn't exist".
4. **The version we ask for works until March 10, 2028** [H5].

## The workflow

Four requests, 10 seconds for all of them, while the member waits:

| | Request | Proof | We read |
|---|---|---|---|
| 1 | `GET /repos/{owner/name}/installation` | A signed token that says we're the App | `id` |
| 2 | `POST /app/installations/{id}/access_tokens` | The same | `token`. Works for an hour [H2] |
| 3 | `GET /repos/{owner/name}/issues?labels=bug&state=all&per_page=30` | The token from 2 | `number`, `html_url`, `body` |
| 4 | `POST /repos/{owner/name}/issues` | The same | `number`, `html_url` |

3 looks for a report with this one's hidden mark. If it's there, 4 is skipped.

- **The App's token** is signed with RS256, says when it was made and when it ends (at most 10 minutes ahead), and GitHub recommends dating it a minute back [H3]. Ours does, and lasts 9.
- **The token from 2 has a new, longer form** since April 27, 2026 [H2]. HQ doesn't look at its length, so it's fine.
- **The App needs** permission to write issues for 4, and to read them for 3 [H1]. **Unknown:** that ours has it. *Find out:* one report on the live site, when it's ready.
- GitHub also counts pull requests as issues, so 3 can list them too [H1]. Harmless: they don't have the mark.

**What we send in 4:** `title`, `body` (the member's words, the page, the device, a recording if there is one, and the mark) and `labels: ["bug"]`.

**What comes back:** 201 with the whole issue [H1].

## Errors

| Status | Meaning | What to do | What HQ does | What a person notices |
|---|---|---|---|---|
| 401 | The token is wrong or old [H1, H2] | Fix the App's id or key | The report fails | "Your report didn't go through. Your text is still here. Try again in a few minutes." |
| 403 or 429, with `x-ratelimit-remaining: 0` | The hour's requests are used up [H6] | Wait until `x-ratelimit-reset` | The same | The same |
| 403 or 429, about a "secondary" limit | Too much in a short time [H6] | Wait as long as `retry-after` says, or a minute | The same | The same |
| 403 | We may not do this [H1] | Fix the App's permissions | The same | The same, and trying again won't help |
| 404 | It isn't there, or we may not see it [H4] | Check the App is installed on the repository | The same | The same |
| 410 | Issues are turned off in the repository [H1] | Turn them on | The same | The same |
| 422 | Something we sent isn't allowed, or it looks like spam [H1] | Fix it | The same | The same |
| 400 | Broken JSON, or a version that doesn't exist [H4] | Fix it | The same | The same |
| 500, 503, or nothing for 10 seconds | GitHub's own trouble. It stops a request itself after 10 seconds [H4] | Try later | The same | The same |

**Example answers** are in `server/mocks/answers/github/`, shortened to the fields HQ reads. `examples/README.md` says which are GitHub's own.

**About "What a person notices":** read from the code of HQ's screens, not seen running.

Every failure is also reported to us through PostHog, with its status.

## When an answer is lost

The issue may be there. The member presses send again, and request 3 finds it by the mark.

**Unknown**
- Whether an App with only the issues permission counts as having "push access". GitHub says labels are "silently dropped" for anyone without it [H1]. *Find out:* the first real report, which either has its label or doesn't.
- The longest title and body GitHub takes. The page doesn't say. Ours stay under about 2,500 characters.

## Limits [H6]

| Limit | Amount |
|---|---|
| For our App | At least 5,000 requests an hour |
| New content | 80 a minute and 500 an hour, for most requests |
| At the same time | 100 |

We allow 5 reports a day for each member, and each is 4 requests.

## Side effects on people

- Everyone who watches the repository is told [H1].
- **The report is public.** Our form says so before it's sent, and asks people to leave out names and anything private. The page's address has its ids removed, and the member's name isn't sent.

## What a mock has to be able to do

- Check the App's token: signature, times, and who it's from.
- **Drop the label,** file the issue and lose the answer, and both together
- 401, 403 for permission, 403 and 429 for limits with their headers, 404, 410, 422
- Refuse a version it doesn't know

## Read for Services

Services' Vercel and GitHub pages read the public repository with the App's token where it's set (5,000 requests an hour, where an address alone gets 60): `GET /repos/{owner}/{repo}/commits?sha=main&per_page=5` and each commit's `GET .../commits/{sha}/status` (the result Vercel posts), `GET .../actions/runs?status=completed&per_page=5`, and the open issues labelled `bug`. Nothing here changes the repository. Asked when a page opens, on coming back after more than a minute and on Refresh, never within 30 seconds of the last answer.

## Sources

Read on 2026-12-23. These pages don't show when they were updated.

| | Page |
|---|---|
| H1 | [Issues](https://docs.github.com/en/rest/issues/issues) |
| H2 | [Making an installation token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) and [Apps](https://docs.github.com/en/rest/apps/apps) |
| H3 | [Making the App's own token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app) |
| H4 | [Troubleshooting](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api) |
| H5 | [Versions](https://docs.github.com/en/rest/about-the-rest-api/api-versions) |
| H6 | [Rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) |
