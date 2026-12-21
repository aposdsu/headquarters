import { groupEmailHandlers } from "../../email/group-email.ts";
import type { Work } from "../handlers.ts";

export default {
  // An officer's email to a chosen group: each member's own copy.
  handlers: groupEmailHandlers(),
} satisfies Work;
