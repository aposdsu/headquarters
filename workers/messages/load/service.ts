import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  callPath,
  STATUS_PATH,
  type CallBody,
  type CallName,
} from "../../../lib/messages/contract.ts";
import { signCall } from "../../../lib/messages/sign.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const windows = process.platform === "win32";

/** Where HQ would be. The service only compares it with the one in the token. */
export const HQ = "https://hq.made-up.test";
/** `workers.dev` refuses callers that go by a library's own name. */
export const CALLER = "app-messages-load-test";

/** The service being tested, and how to talk to it as HQ does. */
export type Service = {
  address: string;
  secret: string;
  call<N extends CallName>(
    name: N,
    about: string | undefined,
    body: CallBody<N>,
  ): Promise<void>;
  /** Asks the throwaway Worker for something the real one doesn't do. */
  ask(what: object): Promise<{ status: number; answer: unknown }>;
  stop(): Promise<void>;
  /** What time it is for the service. */
  now(): number;
  /** Moves its clock on. Only a copy on this computer can. */
  moveOn(by: number): Promise<void>;
  /** Stops it and starts it again with everything it had saved. */
  restart(): Promise<void>;
};

const onlyHere = async (): Promise<void> => {
  throw new Error("Only a copy on this computer can do that.");
};

function talkTo(
  address: string,
  secret: string,
  stop: () => Promise<void>,
  ahead = () => 0,
): Service {
  const now = () => Date.now() + ahead();
  const signed = async (method: string, at: string, body: string) =>
    fetch(address + at, {
      method,
      body,
      headers: {
        "User-Agent": CALLER,
        ...(await signCall(
          { current: secret },
          { method, path: at, body },
          now(),
        )),
      },
    });
  return {
    address,
    secret,
    stop,
    now,
    moveOn: onlyHere,
    restart: onlyHere,
    async call(name, about, body) {
      const answer = await signed(
        name === "close" || name === "versions" ? "POST" : "PUT",
        callPath(name, about),
        JSON.stringify(body),
      );
      // What came back is what says why: a pause, an error page, or nothing.
      if (!answer.ok)
        throw new Error(
          `The call "${name}" was answered ${answer.status}: ${(await answer.text()).slice(0, 500) || "nothing"}`,
        );
      await answer.arrayBuffer();
    },
    async ask(what) {
      const answer = await signed("POST", "/load", JSON.stringify(what));
      const text = await answer.text();
      let read: unknown = null;
      try {
        read = JSON.parse(text);
      } catch {
        // Cloudflare's own error pages aren't JSON: their first words will do.
        read = { failure: { name: "page", message: text.slice(0, 500) } };
      }
      return { status: answer.status, answer: read };
    },
  };
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

/** Runs the throwaway Worker on this computer, with nothing kept afterwards. */
async function onThisComputer(): Promise<Service> {
  const secret = readFileSync(path.join(root, "example.vars"), "utf8").match(
    /^MESSAGES_SECRET="?([^"\r\n]+)"?/m,
  )![1];
  const kept = mkdtempSync(path.join(tmpdir(), "messages-load-"));
  const port = await freePort();
  const address = `http://127.0.0.1:${port}`;
  let ahead = 0;
  let dev: ChildProcess;
  let ended = true;
  const start = async () => {
    dev = spawn(
      process.execPath,
      [
        path.join(root, "node_modules/wrangler/bin/wrangler.js"),
        ...["dev", "--config", "load/wrangler.jsonc"],
        ...["--env-file", "example.vars", "--persist-to", kept],
        ...["--var", `CLOCK_AHEAD:${ahead}`],
        ...["--ip", "127.0.0.1", "--port", String(port)],
        ...["--inspector-port", "0", "--log-level", "error"],
      ],
      // A group of its own elsewhere than on Windows, so all of it can be stopped.
      {
        cwd: root,
        // Wrangler's own tracing can't keep up with this, and holds it up.
        env: { ...process.env, X_LOCAL_OBSERVABILITY: "false" },
        stdio: ["ignore", "ignore", "inherit"],
        detached: !windows,
      },
    );
    ended = false;
    dev.once("exit", () => {
      ended = true;
    });
    await answering(address, () => ended);
  };
  const end = async () => {
    if (!ended && dev.pid !== undefined) {
      const gone = new Promise((resolve) => dev.once("exit", resolve));
      if (windows)
        spawnSync("taskkill", ["/pid", String(dev.pid), "/T", "/F"], {
          stdio: "ignore",
        });
      else process.kill(-dev.pid, "SIGKILL");
      await gone;
    }
  };
  const stop = async () => {
    await end();
    try {
      rmSync(kept, { recursive: true, force: true, maxRetries: 10 });
    } catch {
      // Windows can hold a file of a program that just stopped for a moment.
    }
  };
  try {
    await start();
  } catch (error) {
    await stop();
    throw error;
  }
  const service = talkTo(address, secret, stop, () => ahead);
  return {
    ...service,
    async moveOn(by) {
      const { status } = await service.ask({ do: "clock", ahead: ahead + by });
      if (status !== 200) throw new Error("The clock couldn't be moved.");
      ahead += by;
    },
    async restart() {
      await end();
      await start();
    },
  };
}

async function answering(address: string, ended = () => false): Promise<void> {
  for (let i = 0; i < 120; i += 1) {
    if (ended()) throw new Error("The service stopped while it was starting.");
    try {
      const { ok } = await fetch(address + STATUS_PATH, {
        headers: { "User-Agent": CALLER },
      });
      if (ok) return;
    } catch {
      // Not listening yet.
    }
    await wait(500);
  }
  throw new Error("The service didn't answer within a minute.");
}

/** The copy at an address, or one started on this computer. */
export async function serviceAt(address: string | undefined): Promise<Service> {
  if (!address) return onThisComputer();
  const secret = process.env.MESSAGES_SECRET;
  if (!secret) throw new Error("Set MESSAGES_SECRET to that copy's secret.");
  await answering(address);
  return talkTo(address, secret, async () => {});
}
