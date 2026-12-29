// Plays the whole chapter at once against the messages service, and says whether
// one object carries it.
//
//   pnpm --dir workers/messages load                on this computer, 5 minutes
//   ... load --seconds 60                           a shorter look
//   ... load --address https://...                  the throwaway copy on Cloudflare
//   ... load --report file.md                       adds what it says to a file
//   ... load --part limits --address https://...    what the free plan's limits do.
//                                                   It says what to add first
//   ... load --part connections --address https://... [--messages n]
//                                                   holds 100 connections open and
//                                                   sends small messages

import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { busyChapter } from "./chapter.ts";
import { DEFAULT_MESSAGES, holdConnections } from "./connections.ts";
import { refusal } from "./guards.ts";
import { judge, percentile } from "./judge.ts";
import { findLimits } from "./limits.ts";
import { serviceAt } from "./service.ts";

const { values } = parseArgs({
  options: {
    address: { type: "string" },
    confirm: { type: "string" },
    part: { type: "string", default: "load" },
    messages: { type: "string", default: String(DEFAULT_MESSAGES) },
    report: { type: "string" },
    seconds: { type: "string", default: "300" },
  },
});
const seconds = Number(values.seconds);
if (!Number.isInteger(seconds) || seconds < 10)
  throw new Error("--seconds is a whole number, 10 or more.");
const messages = Number(values.messages);
if (!Number.isInteger(messages) || messages < 1)
  throw new Error("--messages is a whole number, 1 or more.");
if (
  values.part !== "load" &&
  values.part !== "limits" &&
  values.part !== "connections"
)
  throw new Error('--part is "load", "limits" or "connections".');
// On this computer nothing has a daily allowance, so connections needs neither.
const refused =
  values.part === "connections" && values.address === undefined
    ? null
    : refusal({
        part: values.part,
        address: values.address,
        confirm: values.confirm,
      });
if (refused) throw new Error(refused);

const say = (words: string) => {
  console.log(words);
  if (values.report) appendFileSync(values.report, `- ${words}\n`);
};

const service = await serviceAt(values.address);
const stopped = () => void service.stop().finally(() => process.exit(1));
process.once("SIGINT", stopped).once("SIGTERM", stopped);
try {
  if (values.part === "connections") {
    await holdConnections(service, messages, say);
  } else if (values.part === "limits") {
    await findLimits(service, say);
  } else {
    const result = await busyChapter(service, seconds, say);
    const { passed, checks } = judge(result);
    const at = (share: number) => Math.round(percentile(result.waits, share));
    say(
      `Arrived after ${at(0.5)} ms (half), ${at(0.95)} ms (95%), ${at(0.99)} ms (99%), ${at(1)} ms (all).`,
    );
    for (const check of checks)
      say(`${check.passed ? "pass" : "FAIL"}  ${check.name}: ${check.found}`);
    say(passed ? "PASS" : "FAIL");
    if (!passed) process.exitCode = 1;
  }
} finally {
  await service.stop();
}
