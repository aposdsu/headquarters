// The e2e servers' ports. E2E_PORT moves all four together, so several test
// runs can share one machine (`pnpm e2e:local`, tests/README.md). Unset, they
// are 3100 to 3103.
const base = Number(process.env.E2E_PORT || 3100);

/** The app with every feature switch on. */
export const PORT = base;
/** The app with every feature switch off (docs/adr/0013). */
export const OFF_PORT = base + 1;
/** The component screenshots' app (playwright.screenshots.config.ts). */
export const SCREENSHOTS_PORT = base + 2;
/** The fake Google (#113, tests/acceptance/113-fake-google-server.ts). */
export const GOOGLE_PORT = base + 3;

export const baseURL = `http://localhost:${PORT}`;
export const offURL = `http://localhost:${OFF_PORT}`;
export const googleURL = `http://localhost:${GOOGLE_PORT}`;
