// Where the end-to-end tests' copy of the messages service is, and the secret
// HQ and the tests share with it. It runs on this computer beside the app, with
// no Cloudflare account and nothing real in it. The Playwright config starts it
// and gives the app both values.
export { MESSAGES_PORT, messagesURL } from "./ports";

/** Made up, and the same as the one in workers/messages/example.vars. */
export const MESSAGES_SECRET = "made-up-secret-for-this-computer-only";
