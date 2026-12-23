// A real browser opens a connection to the service running under `wrangler dev`.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { offerProtocols, PROTOCOL } from "../../../../lib/messages/contract.ts";
import { signToken } from "../../../../lib/messages/sign.ts";

/** The made-up secret the service was started with. */
const secret = readFileSync(
  new URL("../../example.vars", import.meta.url),
  "utf8",
).match(/^MESSAGES_SECRET="?([^"\r\n]+)"?/m)![1];

/** An address that's on no network: the test answers it itself. */
const HQ = "http://hq.made-up.test";

test("Confirm a connection opens in a browser and the answer names app-messages.v1", async ({
  page,
  baseURL,
}) => {
  await page.route(`${HQ}/**`, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto(`${HQ}/`);
  const token = await signToken(
    { current: secret },
    { memberId: crypto.randomUUID(), name: "Made Up Person", origin: HQ },
    Date.now(),
  );

  const opened = await page.evaluate(
    ({ address, protocols }) =>
      new Promise<{ open: boolean; protocol: string; code?: number }>(
        (resolve) => {
          const socket = new WebSocket(address, protocols);
          socket.onopen = () => {
            resolve({ open: true, protocol: socket.protocol });
            socket.close(1000);
          };
          socket.onclose = (event) =>
            resolve({ open: false, protocol: "", code: event.code });
        },
      ),
    {
      address: `${baseURL!.replace("http", "ws")}/v1/connect`,
      protocols: offerProtocols(token),
    },
  );

  expect(opened).toEqual({ open: true, protocol: PROTOCOL });
});
