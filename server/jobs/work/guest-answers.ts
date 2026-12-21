import {
  guestAnswersHandlers,
  readUpcomingGuestAnswers,
} from "../../guest-answers.ts";
import type { Work } from "../handlers.ts";

export default {
  // Guests' answers from Google, just before an event's sign-ups lock.
  handlers: guestAnswersHandlers(),
  daily: [
    // Guests' answers for the next two weeks' events, once Google's copies
    // are back in line.
    { order: 75, task: readUpcomingGuestAnswers() },
  ],
} satisfies Work;
