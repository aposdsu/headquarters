// Asks Google Drive for a file anyone with the link can open, with the API key
// alone, and says what Google answered. Run it on a file while it's shared,
// then in the trash, then private. What it prints is safe to post publicly, but
// not the line pnpm prints above it, which repeats the link.
// Usage: pnpm drive:check "<link to the file>"

import { checkDriveKey } from "../server/shared-files/key-check.ts";

const link = process.argv[2];
if (!link) {
  console.error('Give it a link: pnpm drive:check "<link to the file>"');
  process.exit(1);
}
const { ok, lines } = await checkDriveKey(link, {
  key: process.env.GOOGLE_API_KEY,
});
for (const line of lines) console.log(line);
process.exitCode = ok ? 0 : 1;
