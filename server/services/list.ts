// Every outside service the app runs on, in the order the Services page and
// the menu list them: the ones that stop the app first. A service added to the
// app gets its entry here in the same change.

export const SERVICE_SLUGS = [
  "vercel",
  "neon",
  "qstash",
  "domain",
  "cloudflare",
  "google-workspace",
  "google-cloud",
  "google-search-console",
  "github",
  "posthog",
] as const;

export type ServiceSlug = (typeof SERVICE_SLUGS)[number];

export const isServiceSlug = (value: string): value is ServiceSlug =>
  (SERVICE_SLUGS as readonly string[]).includes(value);

export type ServiceGroup =
  | "Running the app"
  | "Domain, files and messages"
  | "Google"
  | "Code and errors";

export type Service = {
  slug: ServiceSlug;
  name: string;
  group: ServiceGroup;
  /** What it does for the app. */
  does: string;
  /** What stops while it's down, as a sentence. */
  ifDown: string;
  dashboard: string;
  /** Its own status page; none for a service without one. */
  statusPage: string | null;
  /** The app's guide to it, a file in the code's repository. */
  guide: string;
  /** Where its numbers come from; none when it has none to read. */
  source: string | null;
  /** The word for what it did lately, when the app can read that. */
  activity: string | null;
};

export const SERVICES: readonly Service[] = [
  {
    slug: "vercel",
    name: "Vercel",
    group: "Running the app",
    does: "Runs the app and holds its keys and settings.",
    ifDown: "The app doesn't open. Nothing is lost.",
    dashboard: "https://vercel.com/dashboard",
    statusPage: "https://www.vercel-status.com",
    guide: "docs/services/vercel.md",
    source:
      "GitHub's record of each deployment. Vercel's own dashboard has the day's count and the last hour of logs",
    activity: "Deployments",
  },
  {
    slug: "neon",
    name: "Neon",
    group: "Running the app",
    does: "The database: members, events, money, every record.",
    ifDown: "Nobody can use the app.",
    dashboard: "https://console.neon.tech",
    statusPage: "https://neonstatus.com",
    guide: "docs/services/neon.md",
    source: "Neon's API",
    activity: "Operations",
  },
  {
    slug: "qstash",
    name: "Upstash QStash",
    group: "Running the app",
    does: "Starts background jobs, such as reminders, on time.",
    ifDown: "Reminders and other timed work run late.",
    dashboard: "https://console.upstash.com/qstash",
    statusPage: "https://status.upstash.com",
    guide: "docs/services/qstash.md",
    source: "Upstash's API, which keeps 3 days",
    activity: "Deliveries",
  },
  {
    slug: "domain",
    // Replaced by the domain's own name where the app knows it.
    name: "The domain",
    group: "Domain, files and messages",
    does: "The domain: the app's web address, and the chapter's email addresses.",
    ifDown: "Nobody can reach the app, and email to the chapter stops.",
    dashboard: "https://dash.cloudflare.com/?to=/:account/domains",
    statusPage: "https://www.cloudflarestatus.com",
    guide: "docs/accounts.md",
    source: "Cloudflare's API",
    activity: null,
  },
  {
    slug: "cloudflare",
    name: "Cloudflare",
    group: "Domain, files and messages",
    does: "Keeps photos, uploads and backups, and carries private messages.",
    ifDown: "Photos and files don't load, and private messages stop.",
    dashboard: "https://dash.cloudflare.com",
    statusPage: "https://www.cloudflarestatus.com",
    guide: "docs/services/r2.md",
    source: "Cloudflare's API",
    activity: "Account changes",
  },
  {
    slug: "google-workspace",
    name: "Google Workspace",
    group: "Google",
    does: "Holds the accounts the app uses for email, calendars and shared files.",
    ifDown:
      "Emails and calendar changes wait, and shared files can't be uploaded.",
    dashboard: "https://admin.google.com",
    statusPage: "https://www.google.com/appsstatus/dashboard/",
    guide: "docs/services/gmail.md",
    source: "The app's own records, and a check of each account",
    activity: null,
  },
  {
    slug: "google-cloud",
    name: "Google Cloud",
    group: "Google",
    does: "Lets the app use Gmail, Calendar, Drive and Google sign-in.",
    ifDown:
      "The same, and nobody can sign in with Google. Passwords still work.",
    dashboard: "https://console.cloud.google.com",
    statusPage: "https://status.cloud.google.com",
    guide: "docs/services/google-sign-in.md",
    source: "Google's status page",
    activity: null,
  },
  {
    slug: "google-search-console",
    name: "Google Search Console",
    group: "Google",
    does: "Proves to Google that the chapter owns the app's web address.",
    ifDown: "Nothing stops.",
    dashboard: "https://search.google.com/search-console",
    statusPage: null,
    guide:
      "docs/setup-accounts.md#8-google-search-console-proof-the-chapter-owns-its-domain",
    source: null,
    activity: null,
  },
  {
    slug: "github",
    name: "GitHub",
    group: "Code and errors",
    does: "Keeps the app's code, runs the nightly backup and receives bug reports.",
    ifDown: "Updates, backups and bug reports stop. The app keeps running.",
    // Replaced by the code's own address where the app knows it.
    dashboard: "https://github.com",
    statusPage: "https://www.githubstatus.com",
    guide: "docs/services/github-actions.md",
    source: "GitHub's API",
    activity: "Runs",
  },
  {
    slug: "posthog",
    name: "PostHog",
    group: "Code and errors",
    does: "Records errors and how members use the app.",
    ifDown: "Members notice nothing, but new errors aren't recorded.",
    dashboard: "https://us.posthog.com",
    statusPage: "https://www.posthogstatus.com",
    guide: "docs/services/posthog.md",
    source: "PostHog's API. Counts only: it never says who",
    activity: "Most opened pages, last 7 days",
  },
];

export const SERVICE_GROUPS: readonly ServiceGroup[] = [
  "Running the app",
  "Domain, files and messages",
  "Google",
  "Code and errors",
];

type Env = Record<string, string | undefined>;

/** The code's repository, "owner/name", from the app's settings. */
export const repositoryOf = (env: Env = process.env): string | null =>
  env.GITHUB_APP_REPOSITORY || null;

/**
 * The domain the app's address is on: "app.example.org" is on "example.org".
 * Null when the address isn't set or is a plain host such as localhost.
 */
export function domainOf(env: Env = process.env): string | null {
  // Set when the domain to watch isn't the one the app's address is on.
  if (env.CLOUDFLARE_DOMAIN) return env.CLOUDFLARE_DOMAIN;
  const url = env.BETTER_AUTH_URL;
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  const parts = host.split(".");
  if (parts.length < 2 || /^\d+$/.test(parts.at(-1) ?? "")) return null;
  return parts.slice(-2).join(".");
}

/** A service as this copy of the app shows it: its own domain and repository. */
export function serviceFor(slug: ServiceSlug, env: Env = process.env): Service {
  const service = SERVICES.find((s) => s.slug === slug);
  if (!service) throw new Error(`There's no service called ${slug}.`);
  if (slug === "domain") {
    const domain = domainOf(env);
    return domain ? { ...service, name: domain } : service;
  }
  if (slug === "github") {
    const repo = repositoryOf(env);
    return repo
      ? { ...service, dashboard: `https://github.com/${repo}` }
      : service;
  }
  return service;
}

/** A file in the code's repository, as a link anyone can open. */
export function repositoryLink(file: string, env: Env = process.env): string {
  const repo = repositoryOf(env);
  // Without a repository set there's no file to open.
  if (!repo) return "https://github.com";
  const [path, anchor] = file.split("#");
  // A folder has no file to show, so it opens as a tree.
  const kind = /\.[a-z]+$/i.test(path) ? "blob" : "tree";
  return `https://github.com/${repo}/${kind}/main/${path}${anchor ? `#${anchor}` : ""}`;
}
