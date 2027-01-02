// Not a test file. The test servers run with every feature switch on (the main
// one) or every one off (the second, offURL), and both ignore the stored rows,
// so a spec that needs one switch off starts a server of its own on a free port
// from the same build and database, with APP_SWITCHES set as a launch run sets
// it ("on except invitations"). It is stopped when the body ends, failed or not.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

/** Runs `body` with the address of an app server with only these switches off. */
export async function withSwitchesOff(
  names: string[],
  body: (url: string) => Promise<void>,
) {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const next = createRequire(`${process.cwd()}/package.json`).resolve(
    "next/dist/bin/next",
  );
  const server = spawn(process.execPath, [next, "start", "--port", `${port}`], {
    env: {
      ...process.env,
      APP_TEST_PAGES: "1",
      BETTER_AUTH_SECRET:
        process.env.BETTER_AUTH_SECRET ??
        "e2e-only-secret-not-used-anywhere-else-0123456789",
      BETTER_AUTH_URL: url,
      CHAPTER_NAME: "APO",
      CHAPTER_CONTACT_EMAIL: "contact@example.org",
      APP_SWITCHES: `on except ${names.join(",")}`,
    },
    stdio: "ignore",
  });
  try {
    const deadline = Date.now() + 120_000;
    for (;;) {
      if (server.exitCode !== null)
        throw new Error("The app server with a switch off stopped at start.");
      try {
        if ((await fetch(url)).status < 500) break;
      } catch {
        // Not listening yet.
      }
      if (Date.now() > deadline)
        throw new Error("The app server with a switch off didn't start.");
      await new Promise((r) => setTimeout(r, 500));
    }
    await body(url);
  } finally {
    server.kill();
  }
}
