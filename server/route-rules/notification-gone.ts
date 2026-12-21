import { NOTIFICATION_GONE } from "@/server/notifications/model";
import type { RouteRule } from "@/proxy";

// The page a notification links to once what it was about is gone.
export default {
  order: 10,
  notFound: (request) => request.nextUrl.pathname === NOTIFICATION_GONE,
} satisfies RouteRule;
