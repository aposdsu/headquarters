import { memberCopyHandlers } from "../../google/member-copies.ts";
import type { Work } from "../handlers.ts";

export default {
  // Members' own copies of the events they sign up for.
  handlers: memberCopyHandlers(),
} satisfies Work;
