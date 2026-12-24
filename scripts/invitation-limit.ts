// Tries how many calendar invitations Google takes from the chapter's calendar
// account, on a calendar it makes and deletes. It asks Google for an hour's
// access with only the two permissions HQ writes calendars with, so it also
// proves those are enough, and it keeps nothing.
// Usage: pnpm invitation-limit [--made-up], which tries it with no Google.

import { invitationTestCommand } from "../server/google/invite-limit.ts";
import { approve, askAddress, realGoogle, run } from "./google/approve.ts";
import { ask, say } from "./google/terminal.ts";

/** What HQ writes the chapter's calendars with, and nothing more. */
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.app.created",
  "https://www.googleapis.com/auth/calendar.acls",
];

const args = process.argv.slice(2);
const isMadeUp = args[0] === "--made-up";

if (args.length > (isMadeUp ? 1 : 0)) {
  say("Run pnpm invitation-limit, or with --made-up to try it with no Google.");
  process.exitCode = 1;
} else {
  await run(async () => {
    const madeUp = isMadeUp ? await import("./google/made-up.ts") : null;
    if (madeUp) say(madeUp.MADE_UP);
    const google = await (madeUp?.madeUpGoogle() ?? realGoogle());
    const accountEmail = await askAddress(
      "The calendar account's email address: ",
    );
    const { accessToken, scopes } = await approve(google, {
      account: "calendar",
      address: accountEmail,
      onlyNow: SCOPES,
    });
    const worked = await invitationTestCommand(
      { accessToken, accountEmail, scopes, ask, print: say },
      { fetch: google.fetch },
    );
    if (madeUp) say(madeUp.MADE_UP);
    return worked;
  });
}
