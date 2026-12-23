// A real browser opens a connection to the service running under `wrangler dev`.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  callPath,
  offerProtocols,
  PROTOCOL,
  type MemberState,
} from "../../../../lib/messages/contract.ts";
import { signCall, signToken } from "../../../../lib/messages/sign.ts";

/** The made-up secret the service was started with. */
const secret = readFileSync(
  new URL("../../example.vars", import.meta.url),
  "utf8",
).match(/^MESSAGES_SECRET="?([^"\r\n]+)"?/m)![1];

test("Confirm a connection opens in a browser and the answer names app-messages.v1", async ({
  page,
  request,
  baseURL,
}) => {
  // HQ says this member may use messages: nobody connects before that.
  const memberId = crypto.randomUUID();
  const path = callPath("member", memberId);
  const body = JSON.stringify({
    version: 1,
    name: "Made Up Person",
    mayUse: true,
    maySend: true,
    showSeen: true,
    showOnline: true,
    blocked: [],
    devices: [],
    push: false,
  } satisfies MemberState);
  const sent = await request.put(`${baseURL}${path}`, {
    data: body,
    headers: {
      ...(await signCall(
        { current: secret },
        { method: "PUT", path, body },
        Date.now(),
      )),
      "Content-Type": "application/json",
      "User-Agent": "messages-browser-test",
    },
  });
  expect(sent.status(), await sent.text()).toBe(200);

  // The page stands in for HQ. It comes from the service's own address: a browser
  // stops a page from anywhere else reaching a server on this computer, which
  // says nothing about the service, deployed at a public address.
  await page.goto(`${baseURL}/v1/status`);
  const token = await signToken(
    { current: secret },
    {
      memberId,
      name: "Made Up Person",
      origin: new URL(baseURL!).origin,
    },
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
