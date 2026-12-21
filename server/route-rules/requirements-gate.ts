import { requirementsGate } from "@/server/requirements-gate";
import type { RouteRule } from "@/proxy";

// A requirement's pages for members who can't set requirements.
export default {
  order: 30,
  notFound: async (request) =>
    (await requirementsGate(request.nextUrl.pathname, request.headers)) ===
    "not-found",
} satisfies RouteRule;
