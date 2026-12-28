# Feature switches

- **Status:** Proposed
- **Decided by:** tech lead, after the client's answer to question 7 in the Decisions needed issue
- **Date:** 2026-12-03, changed 2026-12-09 (a page for the system admin, and choosing who sees a feature) and 2026-12-25 (only system admins change switches; admins can no longer be given it)

## In plain English

Every feature that's still being built has its own switch, kept in HQ's database. A switch is off, on for some people, or on for everyone. "Some people" can be any mix of groups (such as Testers), positions, account types and individual members. As soon as a feature is ready to test, it's switched on for the testers, and they try it straight away. Once it has passed, it's switched on for everyone, and later the switch is taken out of the code.

System admins change switches on a Feature switches page (client decision, 2026-12-09, replacing "developers only, no screen" from 2026-12-08). Admins can't, and no permission gives it to them (changed 2026-12-25, the client's decision; until then a system admin could give an admin "Change feature switches"). Developers keep a command for when nobody can sign in. Features the chapter turns on or off for good (the store, leaderboards, the blog once it's out) are chapter settings, not switches. Vercel has its own flag service, but its free plan allows 10,000 flag checks a month, which HQ would use up in about ten days of normal use. HQ's own switches cost nothing, have no monthly limit, and come with the permission check and audit log HQ already has.

## Context

- The client chose one date for all of Launch and wants every feature built behind a switch, so nothing waits on anything else being released, and each feature can be tested the moment it's ready (question 7).
- The roadmap already plans feature switches in milestone 1, without saying how they work.
- Options checked on 2026-12-03 (details in `docs/services.md`):
  - **Vercel Flags**, Vercel's own flag service. Free on Hobby, but capped at 10,000 flag requests a month. Every page load or action that reads flags counts as one. Around 70 members opening a few pages a few times a day reach that in about ten days. Vercel doesn't say what happens to flags over the cap on Hobby; Hobby's general rule is to wait until 30 days have passed. Features vanishing mid-month isn't acceptable.
  - **Vercel Global Config** (formerly Edge Config). Free on Hobby: 1 store, 100,000 reads and 100 writes a month. It holds on and off values; switching on for named testers would be HQ's own code anyway, and over-limit behaviour on Hobby isn't documented.
  - **PostHog feature flags.** 1,000,000 free flag requests a month. On serverless each check is a network call, or the server polls PostHog for the flag list, and flags read as empty until that list loads. It adds an outside service to every page.
  - **HQ's own switches in Postgres.** No cost, no monthly limit, nothing new to sign up for.
- Switches are read only by signed-in pages and actions, which already read the database. Public pages don't read switches. So switches add no awake time for Neon (`docs/adr/0004-keeping-the-database-inside-its-free-hours.md`).
- 2026-12-09: the client asked for the page back, for the system admin only, with admins able to get it, and for switching a feature on for chosen people as well as everyone. Neither changes the choice of HQ's own table: choosing people is a few rows per switch, read with the rest.
- 2026-12-25: the client took the admins' way in away. Only system admins open the Feature switches page, as with the rest of the system admin area.

## Decision

### What a switch is

- One row per feature in a `feature_switch` table: its name, its state, and when and by whom it was last changed.
- Three states:
  - **Off.** Nobody sees the feature.
  - **Some people.** Only the people chosen for it see it. A second table, `feature_switch_audience`, holds who: rows naming a group, a position, an account type or a member. A position means whoever holds it now, and a group or account type means whoever is in it now, so the list follows changes without anyone editing the switch. The Testers group is chosen to start.
  - **Everyone.**
- A new switch starts **off** in production and **on** in development.
- No percentage rollouts or experiments. With about 70 members, choosing people does the same job, and a percentage of 70 isn't a useful sample.

### How the code uses it

- One function, `isOn(feature, member)`, in the server layer (`docs/adr/0011-ready-for-a-phone-app-without-building-its-api-now.md`). Pages use it to decide what to show, and every action behind a feature checks it too. A switched-off feature's actions refuse on the server, not only in the menus.
- A switched-off feature's pages answer "not found", and no menu, link or notification points to it.
- Each server keeps the switch list, with who each one is for, in memory for up to 60 seconds, so a page doesn't read the table on every request. A change shows everywhere within a minute.
- `isOn` decides "some people" from the member's groups, positions and account type, which the permission check has already loaded for that request. Choosing people adds no database read per page.
- Switch names are a fixed list in the code, so a typo fails the type check instead of silently hiding a feature.

### Who changes switches

- **System admins,** on the Feature switches page (`DESIGN.md` › Feature switches). Client decision, 2026-12-09.
- **Not admins.** Changed 2026-12-25, the client's decision: this replaces "Change feature switches", a permission a system admin could give an admin on the system admin's Admins page. A switch reaches every member within a minute, and it hides work that's still being built, so it belongs with the people who keep the app running, not the people who run the chapter. A chapter admin who needs a feature turned off asks a system admin. No permission opens the page, and the server refuses a change from anyone who isn't a system admin.
- **Developers,** with a command run against the database, for when nobody can sign in: `pnpm switch <name> off|everyone`, `pnpm switch <name> some <group|position|account-type|member>…`, and `pnpm switch list` to see every switch and who it's for. It works the same way as the recovery command.
- The Testers group is an ordinary group in Groups and positions; the client decides who is in it.
- Every change goes in the audit log, with who made it, or "a developer" for the command.

### Tests and previews

- In CI, a test-only setting turns every switch on, and a short set of tests runs with them off (`docs/adr/0014-catching-bugs-early.md`). HQ refuses to start in production if that setting is present.
- Preview deployments use the development database, so switches can be set there freely without touching production.

### Removing switches

- Release switches are temporary. Once a feature has been on for everyone for two weeks after launch with no open bugs, a cleanup ticket removes its switch from the code and the table.
- A feature the chapter should be able to turn on or off for good, such as the store, becomes a chapter setting instead of a switch.

## Consequences

- No new service, package or cost. The page and choosing people add no outside calls and no database reads per page (see How the code uses it).
- The switch command, the Testers group and `isOn` are built in milestone 1, step 1, before any feature that uses them. The Feature switches page and choosing people can follow in milestone 1: until the page exists, developers use the command.
- Testers see unfinished work on the live site with real data. Testers are officers chosen by the client, and a feature is switched on for them only after review and QA have passed.
- If HQ later needs gradual rollouts by percentage or experiments, the tech lead looks again at Vercel Flags, which by then may suit a paid plan, or PostHog. The `isOn` function is the only place that would change.

## Alternatives considered

- **Vercel Flags.** The best features (targeting, segments, a dashboard), but the free plan's 10,000 requests a month is too few for HQ, and what happens over the cap isn't documented.
- **The Flags SDK (the `flags` package) with HQ's own table behind it.** MIT-licensed, and it would add the Vercel Toolbar's Flags Explorer for trying a switch in one's own session on previews. On Hobby that allows 150 overrides a month, probably only for the account owner. The Testers state covers the same need without a new package.
- **Global Config.** Free and doesn't touch the database, but targeting testers would still be HQ's own code, and there's one store for production and previews together.
- **PostHog flags.** Adds a network call or background polling to every page for something a table does. Choosing people in PostHog also means telling PostHog who each member is and which groups they're in, which HQ otherwise never does (`docs/adr/0015-recording-how-members-use-hq.md`).

## Sources

- [Vercel Flags limits and pricing](https://vercel.com/docs/flags/vercel-flags/limits-and-pricing) and [Vercel Flags](https://vercel.com/docs/flags/vercel-flags)
- [Flags Explorer limits](https://vercel.com/docs/flags/flags-explorer/limits-and-pricing)
- [Global Config limits](https://vercel.com/docs/global-config/global-config-limits)
- [Vercel Hobby plan](https://vercel.com/docs/plans/hobby)
- [Flags SDK](https://flags-sdk.dev/)
- [PostHog pricing](https://posthog.com/pricing) and [local evaluation](https://posthog.com/docs/feature-flags/local-evaluation)
