# Requirement targets

- Long account type lists: a test that needs more than 100 account types (`acceptance/requirement-targets.alone.spec.ts`) adds spare ones with one insert, removes them in `afterAll` and goes in an `.alone.spec.ts` file, because every other spec lists and counts the chapter's types, and because a requirement save may only name 100 of them, so the form has to send just the types with an amount.
