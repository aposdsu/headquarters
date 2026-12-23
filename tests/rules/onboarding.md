# Onboarding

- Onboarding: a profile field asked during onboarding adds a step for every new member. A test that turns one on uses `changingFieldsTest` from `acceptance/onboarding-helpers.ts` in an `.alone.spec.ts` file, and a test that walks onboarding uses its `test`, so the two never run at the same time.
- Onboarding: the Contact step's email is read only, because it's the address they sign in with, and changing only the member's record would leave them unable to sign in with it.
