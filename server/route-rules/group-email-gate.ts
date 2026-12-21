import { groupEmailGate } from "@/server/group-email-gate";
import type { RouteRule } from "@/proxy";

// A group email's page for members who can't email a group.
export default {
  order: 50,
  notFound: async (request) =>
    (await groupEmailGate(request.nextUrl.pathname, request.headers)) ===
    "not-found",
} satisfies RouteRule;
