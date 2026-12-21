import { featureGate } from "@/server/features/gate";
import type { RouteRule } from "@/proxy";

// Test-only pages and switched-off features.
export default {
  order: 20,
  notFound: async (request) =>
    (await featureGate(request.nextUrl.pathname, request.headers)) ===
    "not-found",
} satisfies RouteRule;
