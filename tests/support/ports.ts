// The e2e servers' ports. E2E_PORT moves all of them together, so several test
// runs can share one machine (`pnpm e2e:local`). Unset, they
// are 3100 to 3109.
const base = Number(process.env.E2E_PORT || 3100);

/** The app with every feature switch on. */
export const PORT = base;
/** The app with every feature switch off. */
export const OFF_PORT = base + 1;
/** The component screenshots' app (playwright.screenshots.config.ts). */
export const SCREENSHOTS_PORT = base + 2;
/** The fake Google. */
export const GOOGLE_PORT = base + 3;
/** The fake R2. */
export const R2_PORT = base + 4;
/** The fake Neon. */
export const NEON_PORT = base + 5;
/** The fake GitHub. */
export const GITHUB_PORT = base + 6;
/** The fake web that pasted links are read from. */
export const LINK_PORT = base + 7;
/** The messages service, run on this computer beside the app. */
export const MESSAGES_PORT = base + 8;
/** The fake services the Services pages read that have no fake of their own. */
export const SERVICES_PORT = base + 9;

export const baseURL = `http://localhost:${PORT}`;
export const offURL = `http://localhost:${OFF_PORT}`;
export const googleURL = `http://localhost:${GOOGLE_PORT}`;
export const r2URL = `http://localhost:${R2_PORT}`;
export const neonURL = `http://localhost:${NEON_PORT}`;
export const githubURL = `http://localhost:${GITHUB_PORT}`;
export const linkURL = `http://127.0.0.1:${LINK_PORT}`;
export const messagesURL = `http://localhost:${MESSAGES_PORT}`;
export const servicesURL = `http://localhost:${SERVICES_PORT}`;
