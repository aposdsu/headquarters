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
//   ... load --part costs                           what each thing people do costs in rows
//   ... load --part clock                           whether a moved clock holds
//   ... load --part week [--seed 7] [--short]       a made-up chapter lives through a week

import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { busyChapter } from "./chapter.ts";
import { DEFAULT_MESSAGES, holdConnections } from "./connections.ts";
import { refusal } from "./guards.ts";
import { checkClock } from "./clock-check.ts";
import { findCosts } from "./costs.ts";
import { judge, percentile, type Check } from "./judge.ts";
import { findLimits } from "./limits.ts";
import { serviceAt } from "./service.ts";
import { judge as judgeWeek } from "./week/judge.ts";
import "./week/app-files.ts";

const { values } = parseArgs({
  options: {
    address: { type: "string" },
    confirm: { type: "string" },
    part: { type: "string", default: "load" },
    messages: { type: "string", default: String(DEFAULT_MESSAGES) },
    report: { type: "string" },
    seconds: { type: "string", default: "300" },
    seed: { type: "string" },
    short: { type: "boolean", default: false },
  },
});
const seconds = Number(values.seconds);
if (!Number.isInteger(seconds) || seconds < 10)
  throw new Error("--seconds is a whole number, 10 or more.");
const messages = Number(values.messages);
if (!Number.isInteger(messages) || messages < 1)
  throw new Error("--messages is a whole number, 1 or more.");
const parts = [
  "load",
  "limits",
  "connections",
  "costs",
  "clock",
  "week",
] as const;
const part = parts.find((one) => one === values.part);
if (!part) throw new Error(`--part is one of: ${parts.join(", ")}.`);
if (values.address !== undefined && ["costs", "clock", "week"].includes(part))
  throw new Error(
    `--part ${part} runs only on this computer, not at an address.`,
  );
// On this computer nothing has a daily allowance, so connections needs neither.
const refused =
  part === "connections" && values.address === undefined
    ? null
    : refusal({
        part: part === "limits" || part === "connections" ? part : "load",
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
  const tell = (checks: readonly Check[]) => {
    for (const check of checks)
      say(`${check.passed ? "pass" : "FAIL"}  ${check.name}: ${check.found}`);
    const passed = checks.every((check) => check.passed);
    say(passed ? "PASS" : "FAIL");
    if (!passed) process.exitCode = 1;
  };
  if (part === "connections") {
    await holdConnections(service, messages, say);
  } else if (part === "limits") {
    await findLimits(service, say);
  } else if (part === "costs") {
    await findCosts(service, say);
  } else if (part === "week") {
    const seed = Number(values.seed ?? Math.floor(Math.random() * 1e9));
    const { liveThrough } = await import("./week/week.ts");
    tell(judgeWeek(await liveThrough(service, seed, values.short, say)).checks);
    const { answer } = await service.ask({ do: "reads" });
    for (const [query, rows] of answer as [string, number][])
      say(`Read ${rows} rows: ${query}`);
  } else if (part === "clock") {
    tell(await checkClock(service));
  } else {
    const result = await busyChapter(service, seconds, say);
    const { checks } = judge(result);
    const at = (share: number) => Math.round(percentile(result.waits, share));
    say(
      `Arrived after ${at(0.5)} ms (half), ${at(0.95)} ms (95%), ${at(0.99)} ms (99%), ${at(1)} ms (all).`,
    );
    tell(checks);
  }
} finally {
  await service.stop();
}
