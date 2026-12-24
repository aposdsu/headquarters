import { request } from "node:http";
import { PassThrough } from "node:stream";
import { afterEach, expect, it } from "vitest";
import {
  START_ADDRESS,
  waitForApproval,
  type Answer,
} from "../../scripts/google/approval-page.ts";
import { copy } from "../../scripts/google/clipboard.ts";
import { question } from "../../scripts/google/terminal.ts";

// The parts of the commands that approve HQ's Google accounts which a secret
// passes through: Google's answer, the clipboard, and what's typed.

let stop = () => {};
afterEach(() => stop());

/** Starts the page, and what it takes to answer it as Google would. */
async function page(waitMs?: number) {
  let state = "";
  const waiting = await waitForApproval(
    (its) => {
      state = its;
      return "https://accounts.google.com/made-up";
    },
    waitMs === undefined ? {} : { waitMs },
  );
  stop = waiting.stop;
  const get = (path: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; to?: string }>((resolve, reject) =>
      request(new URL(path, START_ADDRESS), { headers }, (answer) => {
        answer.resume();
        resolve({ status: answer.statusCode!, to: answer.headers.location });
      })
        .once("error", reject)
        .end(),
    );
  return { ...waiting, get, state: () => state };
}
const settled = (answer: Promise<Answer>) =>
  Promise.race([answer, Promise.resolve("still waiting")]);

it("takes only the answer to the approval it started, and leaves no code in the browser's address", async () => {
  const p = await page();
  expect(await p.get("/")).toEqual({
    status: 303,
    to: "https://accounts.google.com/made-up",
  });
  expect((await p.get("/approved?code=another&state=wrong")).status).toBe(400);
  expect((await p.get("/approved?code=another")).status).toBe(400);
  const right = `/approved?code=the-code&state=${p.state()}`;
  // Another site's name, made to lead to this computer.
  expect(
    (await p.get(right, { Host: "elsewhere.example.org:4180" })).status,
  ).toBe(404);
  expect(await settled(p.answer)).toBe("still waiting");

  expect(await p.get(right)).toEqual({ status: 303, to: "/done" });
  // Not yet: whoever waits stops the page, and the browser would show an error.
  expect(await settled(p.answer)).toBe("still waiting");
  expect((await p.get("/done")).status).toBe(200);
  expect(await p.answer).toEqual({ kind: "code", code: "the-code" });
});

it("says when it was refused on Google's page, and when nobody finished there", async () => {
  const refused = await page();
  await refused.get("/");
  await refused.get(`/approved?error=access_denied&state=${refused.state()}`);
  expect(await refused.answer).toEqual({
    kind: "refused",
    reason: "access_denied",
  });
  refused.stop();
  const slow = await page(10);
  expect(await slow.answer).toEqual({ kind: "nobody-came" });
});

it("hands the clipboard's program the value through its input, and says nothing of it when that fails", async () => {
  const program = (exitsWith: string): [string, ...string[]] => [
    process.execPath,
    "-e",
    `let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>process.exit(${exitsWith}))`,
  ];
  await copy("the-value", program('s==="the-value"?0:1'));
  const failed = await copy("the-value", program("1")).catch((e: Error) => e);
  expect(failed).toBeInstanceOf(Error);
  expect(String(failed)).not.toContain("the-value");
});

it("never shows a secret that's typed, and stops at Ctrl+C", async () => {
  const typed = async (isHidden: boolean, keys: string) => {
    const [input, output] = [new PassThrough(), new PassThrough()];
    let shown = "";
    output.on("data", (chunk) => (shown += chunk));
    const answer = question("Asked: ", isHidden, { input, output });
    input.write(keys);
    const got = await answer.catch(() => "stopped");
    await new Promise(setImmediate);
    return { got, shown };
  };
  const secret = await typed(true, "the-secret\r");
  expect(secret.got).toBe("the-secret");
  expect(secret.shown).toBe("Asked: \n");
  expect((await typed(false, "an-address\r")).shown).toContain("an-address");
  expect((await typed(true, "half\u0003")).got).toBe("stopped");
});
