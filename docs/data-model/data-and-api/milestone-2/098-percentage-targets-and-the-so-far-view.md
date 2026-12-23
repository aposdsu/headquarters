# HQ's data model: Data and API: #98 Percentage targets and the "so far" view (switch `requirements`)

Part of [HQ's data model](../../../data-model.md).

#### #98 Percentage targets and the "so far" view (switch `requirements`)

- **Tables read:** `requirements`, `requirement_terms`, `requirement_targets`, `requirement_overrides`, `events`, `event_attendance_decisions`, `chapter_settings`.
- **Tables added:** chapter setting key `progressSoFar` (boolean, default false).
- **Server functions:** `chapter-settings.change` accepts `progressSoFar` · change-chapter-settings. `requirements.set-targets` accepts 0%: `readAmount` (`lib/targets.ts`) takes 0 to 100 for a percentage, so a type that builds on another can override its parent with 0 and still have the requirement, owing 0 (Kingsley, 2026-12-17: a type overrides values but never drops them).
- **Queries:** in `server/progress.ts`, `percentageProgress(db, memberId, requirementId, termId)`: counted events are this term's events whose main requirement is the requirement, not cancelled, that the member could sign up for (`server/audience.ts`), minus those where their decision is 'excused'; attended are approved decisions. An event is done once its close is approved (`close_approved_at` set, which the close itself does when the chapter needs no second approval), and only then do its approved and excused decisions count; every other counted event is left, including ended ones waiting to be closed or approved, and the "so far" total is the done events. Someone signed up or approved as attending counts as able to sign up. Returns attended, total, left, needed, `behind` (attended less than the required percentage of the counted events done so far, as the brief says) and `cantMeet`. `memberProgress` uses it for percentage requirements.
- **Routes:** existing `/requirements`, `/requirements/[id]`, home's My progress; `/settings/chapter/general` gets the setting.
