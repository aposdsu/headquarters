# Event audiences

- Event audiences: a test that hides an event makes its own account type and members (`makeAccountType`, `makeMember`) and gives the event a title with a word only it uses (`events-helpers.ts`), so search tests in parallel never see each other's events and nothing seeded changes.
