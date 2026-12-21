# Setup checklist

- Setup checklist: the seeded chapter counts as set up (`chapter_settings` rows `setupFinishedAt` and `treasurerPositionId`), so admins have no setup box and Setup checklist is last in the Admin group. A test that unfinishes setup, or that depends on it being finished (menu order, what the seeded executive board lacks), holds `holdSetupState` from `acceptance/setup-checklist-helpers.ts`, because every spec shares that state. One that unfinishes it also goes in an `.alone.spec.ts` file.
