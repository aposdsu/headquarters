import { eventsGate } from "@/server/events-gate";
import type { RouteRule } from "@/proxy";

// An event's pages for members who may not see it.
export default {
  order: 40,
  notFound: async (request) =>
    (await eventsGate(
      request.method,
      request.nextUrl.pathname,
      request.headers,
    )) === "not-found",
} satisfies RouteRule;
