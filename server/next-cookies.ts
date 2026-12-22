import { nextCookies } from "better-auth/next-js";

/**
 * Better Auth's nextCookies, except that finding nobody signed in leaves the
 * dead session's cookies alone. Next re-renders the page when an action
 * changes a cookie, and a signed-out page redirects, which would lose the
 * action's answer and what the member typed. /session-ended clears them.
 */
export function nextCookiesWhenSignedIn() {
  const plugin = nextCookies();
  return {
    ...plugin,
    hooks: {
      ...plugin.hooks,
      after: plugin.hooks.after.map((hook) => ({
        ...hook,
        matcher: (ctx: Parameters<typeof hook.matcher>[0]) =>
          hook.matcher(ctx) &&
          !(ctx.path === "/get-session" && ctx.context.returned === null),
      })),
    },
  };
}
