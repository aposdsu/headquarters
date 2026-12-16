// The e2e servers' ports. E2E_PORT moves all of them together, so several test
// runs can share one machine (`pnpm e2e:local`). Unset, they
// are 3100 to 3106.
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
/** The fake QStash's logs. */
export const QSTASH_PORT = base + 6;

export const baseURL = `http://localhost:${PORT}`;
export const offURL = `http://localhost:${OFF_PORT}`;
export const googleURL = `http://localhost:${GOOGLE_PORT}`;
export const r2URL = `http://localhost:${R2_PORT}`;
export const neonURL = `http://localhost:${NEON_PORT}`;
export const qstashURL = `http://localhost:${QSTASH_PORT}`;
