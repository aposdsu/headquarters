import { attendanceNoticeHandlers } from "../../attendance-notices.ts";
import type { Work } from "../handlers.ts";

export default {
  // The "New task" notice when an event ends without a member's attendance.
  handlers: attendanceNoticeHandlers(),
} satisfies Work;
