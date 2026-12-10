import { checkTestSettings } from "./server/features/startup.ts";

// Runs once when a server starts, before it handles requests.
export function register() {
  checkTestSettings(process.env);
}
