# Feature switches

- **Status:** Proposed
- **Decided by:** tech lead, after the client's answer to question 7 in the Decisions needed issue
- **Date:** 2026-12-03

## In plain English

Every feature has its own switch, kept in HQ's database and changed by developers with a command (no screen in HQ, client decision 2026-12-08). A switch can be off, on for testers only, or on for everyone. As soon as a feature is ready to test, it's switched on for the testers, the officers the client names, and they try it straight away. Once it has passed, it's switched on for everyone. Vercel has its own flag service, but its free plan allows 10,000 flag checks a month, which HQ would use up in about ten days of normal use. HQ's own switches cost nothing, have no monthly limit, and come with the permission check and audit log HQ already has.

## Context

- The client chose one date for all of Launch and wants every feature built behind a switch, so nothing waits on anything else being released, and each feature can be tested the moment it's ready (question 7).
- The roadmap already plans feature switches in milestone 1, without saying how they work.
- Options checked on 2026-12-03 (details in `docs/services.md`):
  - **Vercel Flags**, Vercel's own flag service. Free on Hobby, but capped at 10,000 flag requests a month. Every page load or action that reads flags counts as one. Around 70 members opening a few pages a few times a day reach that in about ten days. Vercel doesn't say what happens to flags over the cap on Hobby; Hobby's general rule is to wait until 30 days have passed. Features vanishing mid-month isn't acceptable.
  - **Vercel Global Config** (formerly Edge Config). Free on Hobby: 1 store, 100,000 reads and 100 writes a month. It holds on and off values; switching on for named testers would be HQ's own code anyway, and over-limit behaviour on Hobby isn't documented.
  - **PostHog feature flags.** 1,000,000 free flag requests a month. On serverless each check is a network call, or the server polls PostHog for the flag list, and flags read as empty until that list loads. It adds an outside service to every page.
  - **HQ's own switches in Postgres.** No cost, no monthly limit, nothing new to sign up for.
- Switches are read only by signed-in pages and actions, which already read the database. Public pages don't read switches. So switches add no awake time for Neon (`docs/adr/0004-keeping-the-database-inside-its-free-hours.md`).

## Decision

### What a switch is

- One row per feature in a `feature_switch` table: its name, its state, and when and by whom it was last changed.
- Three states:
  - **Off.** Nobody sees the feature.
  - **Testers.** Only members of the Testers group see it. The client decides who is in the group.
  - **Everyone.**
- A new switch starts **off** in production and **on** in development.

### How the code uses it

- One function, `isOn(feature, member)`, in the server layer (`docs/adr/0011-ready-for-a-phone-app-without-building-its-api-now.md`). Pages use it to decide what to show, and every action behind a feature checks it too. A switched-off feature's actions refuse on the server, not only in the menus.
- A switched-off feature's pages answer "not found", and no menu, link or notification points to it.
- Each server keeps the switch list in memory for up to 60 seconds, so a page doesn't read the table on every request. A change shows everywhere within a minute.
- Switch names are a fixed list in the code, so a typo fails the type check instead of silently hiding a feature.

### Who changes switches

- Developers only (client decision, 2026-12-08: feature switches are not a feature of the app). There is no admin screen and no permission for them.
- A command run against the database (`pnpm switch <name> off|testers|everyone`, and `pnpm switch list` to see every switch and the members of the Testers group) changes them, the same way the recovery command works.
- The Testers group is an ordinary group in Groups and positions; the client decides who is in it.
- Every change goes in the audit log, as "changed by a developer".

### Tests and previews

- In CI, a test-only setting turns every switch on, and a short set of tests runs with them off (`docs/adr/0014-catching-bugs-early.md`). HQ refuses to start in production if that setting is present.
- Preview deployments use the development database, so switches can be set there freely without touching production.

### Removing switches

- Release switches are temporary. Once a feature has been on for everyone for two weeks after launch with no open bugs, a cleanup ticket removes its switch from the code and the table.
- A feature the chapter should be able to turn on or off for good, such as the store, becomes a chapter setting instead of a switch.

## Consequences

- No new service, package or cost.
- The switch command, the Testers group and `isOn` are built in milestone 1, step 1, before any feature that uses them.
- Testers see unfinished work on the live site with real data. Testers are officers chosen by the client, and a feature is switched on for them only after review and QA have passed.
- If HQ later needs gradual rollouts by percentage or experiments, the tech lead looks again at Vercel Flags, which by then may suit a paid plan, or PostHog. The `isOn` function is the only place that would change.

## Alternatives considered

- **Vercel Flags.** The best features (targeting, segments, a dashboard), but the free plan's 10,000 requests a month is too few for HQ, and what happens over the cap isn't documented.
- **The Flags SDK (the `flags` package) with HQ's own table behind it.** MIT-licensed, and it would add the Vercel Toolbar's Flags Explorer for trying a switch in one's own session on previews. On Hobby that allows 150 overrides a month, probably only for the account owner. The Testers state covers the same need without a new package.
- **Global Config.** Free and doesn't touch the database, but targeting testers would still be HQ's own code, and there's one store for production and previews together.
- **PostHog flags.** Adds a network call or background polling to every page for something a table does.

## Sources

- [Vercel Flags limits and pricing](https://vercel.com/docs/flags/vercel-flags/limits-and-pricing) and [Vercel Flags](https://vercel.com/docs/flags/vercel-flags)
- [Flags Explorer limits](https://vercel.com/docs/flags/flags-explorer/limits-and-pricing)
- [Global Config limits](https://vercel.com/docs/global-config/global-config-limits)
- [Vercel Hobby plan](https://vercel.com/docs/plans/hobby)
- [Flags SDK](https://flags-sdk.dev/)
- [PostHog pricing](https://posthog.com/pricing) and [local evaluation](https://posthog.com/docs/feature-flags/local-evaluation)
