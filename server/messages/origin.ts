type Env = Record<string, string | undefined>;

/**
 * The address the messages service must see on a member's connection: HQ's own,
 * from its settings, never the one a request names. A preview has no address
 * setting, so it uses its own deployment's address, which is where its pages
 * open. Without this its sign-ins would name the local address and the service
 * would refuse every connection.
 */
export function signInOrigin(env: Env = process.env): string {
  if (env.BETTER_AUTH_URL) return new URL(env.BETTER_AUTH_URL).origin;
  if (env.VERCEL_ENV === "preview" && env.VERCEL_URL) {
    return `https://${env.VERCEL_URL}`;
  }
  return "http://localhost:3000";
}
