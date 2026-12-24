type Env = Record<string, string | undefined>;

/** The dev site's own database, beside the shared development one. */
export const DEV_DATABASE = "dev_site";

/**
 * Which site this is. The dev site is the copy Vercel builds from `main` while
 * the live site is built from `live`. Vercel sets these names itself, so
 * nothing anyone types makes the live site count as the dev site.
 */
export function siteOf(env: Env = process.env): "live" | "dev" | "other" {
  if (env.VERCEL_ENV === "production") return "live";
  return env.VERCEL_ENV === "preview" &&
    env.VERCEL_GIT_COMMIT_REF === "main" &&
    // A pull request from a fork can come from a branch called main too.
    !env.VERCEL_GIT_PULL_REQUEST_ID &&
    !env.PREVIEW_DATABASE
    ? "dev"
    : "other";
}
