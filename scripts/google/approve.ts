import { spawn } from "node:child_process";
import {
  approvalUrl,
  finishApproval,
  letsHQ,
  RETURN_ADDRESS,
  type Approved,
  type NotApproved,
} from "../../server/google/approval.ts";
import type { GoogleAccount } from "../../server/google/accounts.ts";
import {
  START_ADDRESS,
  waitForApproval,
  type Answer,
} from "./approval-page.ts";
import { copy } from "./clipboard.ts";
import { ask, askSecret, askUntil, saidYes, say, Stopped } from "./terminal.ts";

// What the commands that approve one of HQ's Google accounts share: which
// client asks, the way to Google's page and back, and what to say when it
// didn't work.

export type Google = {
  /** The internal project's web client, which the access will belong to. */
  client: { clientId: string; clientSecret: string };
  fetch: typeof fetch;
  /** Where the browser goes to approve, given Google's address for it. */
  page: (approvalUrl: string, address: string) => string | Promise<string>;
};

// Every guard on this is for a wrong paste.
const isClientId = (typed: string) =>
  /^[\w-]+\.apps\.googleusercontent\.com$/.test(typed);
const isSecret = (typed: string) => /^[\w-]{10,100}$/.test(typed);
const isAddress = (typed: string) =>
  /^[^\s:@<>",]+@[^\s:@<>",]+\.[^\s:@<>",]+$/.test(typed);

/** Google itself, with the client the person names. */
export async function realGoogle(): Promise<Google> {
  say("In Google Cloud, open the chapter's internal project, Google Auth");
  say(`Platform, Clients, and HQ's web client. It has to list`);
  say(`${RETURN_ADDRESS} under Authorized redirect URIs.`);
  const client = {
    clientId: await askUntil(
      ask,
      "Client ID: ",
      isClientId,
      "A client ID ends in .apps.googleusercontent.com.",
    ),
    clientSecret: await askUntil(
      askSecret,
      "Client secret (it won't show): ",
      isSecret,
      "That isn't a client secret.",
    ),
  };
  // The secret may still be there. This also shows that copying works here.
  await copy("");
  return { client, fetch, page: (url) => url };
}

export const askAddress = (words: string) =>
  askUntil(ask, words, isAddress, "That isn't an email address.");

/** Opens the browser. When it can't, the person opens the address themselves. */
function open(address: string) {
  const [command, ...args] =
    process.platform === "win32"
      ? ["rundll32", "url.dll,FileProtocolHandler", address]
      : [process.platform === "darwin" ? "open" : "xdg-open", address];
  spawn(command!, args, { stdio: "ignore", detached: true })
    .once("error", () => {})
    .unref();
}

type Wanted = {
  account: GoogleAccount;
  address: string;
  /** An hour's access with these permissions alone, not all of them for good. */
  onlyNow?: string[];
};
type NoAnswer = Exclude<Answer, { kind: "code" }>;

async function approveOnce(
  google: Google,
  wanted: Wanted,
): Promise<Approved | NotApproved | NoAnswer> {
  const { address } = wanted;
  const { clientId } = google.client;
  const page = await waitForApproval((state) =>
    google.page(approvalUrl({ ...wanted, clientId, state }, {}), address),
  );
  try {
    say("Google's page is opening in your browser. If it isn't, open");
    say(START_ADDRESS);
    say(`Sign in there as ${address}, tick every box and press Continue.`);
    open(START_ADDRESS);
    const answer = await page.answer;
    return answer.kind === "code"
      ? await finishApproval(
          { ...wanted, ...google.client, code: answer.code },
          { env: {}, fetch: google.fetch },
        )
      : answer;
  } finally {
    page.stop();
  }
}

/** What to say when it wasn't approved. */
export function whyNot(result: NotApproved | NoAnswer, address: string) {
  switch (result.kind) {
    case "wrong-account":
      return `${result.signedInAs} approved, not ${address}, so nothing was kept. Use a private window and sign in as ${address}. To take back what was approved, sign in to Google as ${result.signedInAs}, open myaccount.google.com/connections and remove HQ.`;
    case "missing-permission":
      return `A box was left unticked, so HQ couldn't ${letsHQ(result.missing)}. Tick every box.`;
    case "client-refused":
      return "Google doesn't take that client ID and secret. Copy both again.";
    case "refused":
      return result.reason === "access_denied"
        ? "It wasn't approved on Google's page."
        : `Google wouldn't go on, and said ${result.reason}.`;
    case "nobody-came":
      return "Nobody finished on Google's page in 10 minutes.";
    case "failed":
      return "Google's answer couldn't be used.";
  }
}

/** Approves the account, as many times as the person wants to try. */
export async function approve(
  google: Google,
  wanted: Wanted,
): Promise<Approved> {
  for (;;) {
    const result = await approveOnce(google, wanted);
    if (result.kind === "approved") return result;
    say(whyNot(result, wanted.address));
    if (
      result.kind === "client-refused" ||
      !(await saidYes("Try again? (y/n) "))
    )
      throw new Stopped();
  }
}

/** Runs a command, says what went wrong, and sets how it ended. */
export async function run(command: () => Promise<boolean>): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    say("Run this in a terminal window, where it can ask you things.");
    process.exitCode = 1;
    return;
  }
  try {
    if (!(await command())) process.exitCode = 1;
  } catch (error) {
    process.exitCode = 1;
    if (error instanceof Stopped) return;
    const { code, message } = error as Error & { code?: string };
    say(
      code === "EADDRINUSE"
        ? `Something else on this computer has ${START_ADDRESS}. Close it, or another copy of this command, and run it again.`
        : message,
    );
  }
}
