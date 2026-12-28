import { isFeature } from "@/server/features/list";
import type { RouteRule } from "@/proxy";

const ONE_SWITCH = /^\/system\/feature-switches\/([^/]+)\/?$/;

// A feature switch's own address with a name that isn't a feature. Its page
// streams under the system shell, so it can't set the status itself.
export default {
  order: 30,
  notFound: (request) => {
    const name = ONE_SWITCH.exec(request.nextUrl.pathname)?.[1];
    return name !== undefined && !isFeature(name);
  },
} satisfies RouteRule;
