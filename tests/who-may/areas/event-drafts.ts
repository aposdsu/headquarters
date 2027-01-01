import type { Area } from "../line.ts";
import type { World } from "../world.ts";

// Event drafts: whoever may add or suggest events keeps drafts, and a draft is
// its maker's alone.

const DRAFT = "20000000-0000-4000-8000-0000000000d1";
const draftOf = (w: World) =>
  w.db.insert(w.tables.eventDrafts).values({
    id: DRAFT,
    memberId: w.people.plain,
    form: { values: { title: "A draft" } },
  });
const mine = () => ({ id: DRAFT });

export default {
  "event-drafts.saveEventDraft": {
    who: "the calendar's editors and Edit all calendars, and Suggest events",
    input: () => ({ id: DRAFT, form: { values: { title: "A draft" } } }),
    allowed: [
      "editor",
      "only:edit-all-calendars",
      "only:suggest-events",
      "admin",
    ],
    refused: ["plain"],
  },
  "event-drafts.discardEventDraft": {
    who: "the draft's maker",
    given: draftOf,
    input: mine,
    allowed: ["plain"],
    refused: ["editor", "admin"],
  },
  "event-drafts.describeEventDraft": {
    who: "the draft's maker",
    given: draftOf,
    input: mine,
    allowed: ["plain"],
    refused: ["editor", "admin"],
  },
  "POST /api/events/draft": {
    who: "the calendar's editors and Edit all calendars, and Suggest events",
    input: () => ({
      body: { id: DRAFT, form: { values: { title: "A draft" } } },
    }),
    allowed: [
      "editor",
      "only:edit-all-calendars",
      "only:suggest-events",
      "admin",
    ],
    refused: ["plain"],
  },
} satisfies Area;
