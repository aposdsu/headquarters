// Gives HQ lasting access to its own Google accounts, or new access when Google
// ended it: opens Google's page, checks who approved and what, and copies the
// value to paste into HQ's settings on Vercel. Nothing secret is printed, kept
// in a file, or typed where the terminal's history sees it.
// Usage: pnpm google-account [sending|calendar|files] [--made-up]
// Without a name it does all three. --made-up tries it with no Google.

import {
  commandFor,
  GOOGLE_ACCOUNT_IDS,
  GOOGLE_ACCOUNTS,
  isGoogleAccount,
  type GoogleAccount,
} from "../server/google/accounts.ts";
import {
  approve,
  askAddress,
  realGoogle,
  run,
  type Google,
} from "./google/approve.ts";
import { copy } from "./google/clipboard.ts";
import { ask, say } from "./google/terminal.ts";

async function handOver(
  account: GoogleAccount,
  google: Google,
  warning?: string,
) {
  const { label, setting } = GOOGLE_ACCOUNTS[account];
  say();
  say(`${label}, for ${setting}`);
  const address = await askAddress("Its email address: ");
  const { value } = await approve(google, { account, address });
  try {
    await copy(value);
    say(`Approved. The value for ${setting} is on your clipboard.`);
    say(
      warning ??
        "In Vercel, open the app's Settings, Environment Variables. Add or edit it as a Secret for Production only, paste the value and save.",
    );
    await ask("Then press Enter here, which clears the clipboard. ");
  } finally {
    await copy("").catch(() =>
      say("The clipboard wasn't cleared. Copy something else over it."),
    );
  }
}

const args = process.argv.slice(2);
const isMadeUp = args.includes("--made-up");
const [name, ...rest] = args.filter((arg) => arg !== "--made-up");

if (rest.length > 0 || (name !== undefined && !isGoogleAccount(name))) {
  say(`Run one of: ${GOOGLE_ACCOUNT_IDS.map(commandFor).join(", ")}.`);
  say("Without a name, it does all three.");
  process.exitCode = 1;
} else {
  await run(async () => {
    const madeUp = isMadeUp ? await import("./google/made-up.ts") : null;
    if (madeUp) say(madeUp.MADE_UP);
    const google = await (madeUp?.madeUpGoogle() ?? realGoogle());
    for (const account of name ? [name] : GOOGLE_ACCOUNT_IDS)
      await handOver(account, google, madeUp?.MADE_UP);
    say();
    say(
      madeUp?.MADE_UP ??
        "Done. Redeploy the live site in Vercel, then open the app's System page: it tries each new value and says whether it works.",
    );
    return true;
  });
}
