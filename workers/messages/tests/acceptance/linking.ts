// What the link card tests share: a made-up web in place of `fetch`, so no test
// ever reads a real site, and the commands a screen sends about links.
import { expect, vi } from "vitest";
import type {
  EventOf,
  MessageView,
} from "../../../../lib/messages/contract.ts";
import { sendCommand, uuid, type Tab } from "./service.ts";
import { tick } from "./helpers.ts";
import { shownIn } from "./changing.ts";

export type Visit = {
  url: string;
  method: string;
  redirect: string;
  headers: [string, string][];
  body: string;
};

type Page = (signal: AbortSignal | undefined) => Response | Promise<Response>;

/** The pages there are, and every visit the service made. Anything else is 404. */
export function fakeWeb() {
  const pages = new Map<string, Page>();
  const visits: Visit[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const given = input instanceof URL ? input.href : (input as RequestInfo);
    const request = new Request(given, init);
    const url = new URL(request.url);
    // What the service asks HQ isn't a visit to anyone's page.
    if (url.pathname.startsWith("/api/messages/"))
      return Response.json({ gone: [] });
    visits.push({
      url: request.url,
      method: request.method,
      redirect: request.redirect,
      headers: [...request.headers],
      body: await request.clone().text(),
    });
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const page = pages.get(request.url);
    return page
      ? page(signal ?? undefined)
      : new Response("<title>Not found</title>", {
          status: 404,
          headers: { "content-type": "text/html" },
        });
  });
  return {
    visits,
    urls: () => visits.map((visit) => visit.url),
    visitsTo: (address: string) =>
      visits.filter((visit) => visit.url === new URL(address).href).length,
    at(address: string, page: Page) {
      pages.set(new URL(address).href, page);
      return address;
    },
    /** A page with these tags in its head. */
    page(address: string, head: string) {
      return this.at(address, () => html(head));
    },
    titled(address: string, title: string, more = "") {
      return this.page(
        address,
        `<meta property="og:title" content="${title}">${more}`,
      );
    },
    redirect(address: string, to: string, status = 302) {
      return this.at(
        address,
        () => new Response(null, { status, headers: { location: to } }),
      );
    },
  };
}

export const html = (head: string) =>
  new Response(
    `<!doctype html><html><head><meta charset="utf-8">${head}</head><body>Hello</body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );

export const readCommandFor = (address: string) => ({
  type: "read-link" as const,
  requestId: uuid(),
  address,
});

/** Has the service read a pasted link, as a screen does, and gives the card. */
export async function readLink(tab: Tab, address: string) {
  const answer = await tab.ask(readCommandFor(address));
  expect(answer, `reading ${address}`).toMatchObject({ type: "link" });
  return (answer as EventOf<"link">).card;
}

/**
 * Sends a message, asking for its first link's card unless told not to. With
 * null the command doesn't say either way.
 */
export async function sendLink(
  tab: Tab,
  chatId: string,
  text: string,
  card: boolean | null = true,
): Promise<string> {
  tick();
  const command = {
    ...sendCommand(chatId, text),
    ...(card !== null && { card }),
  };
  expect(await tab.ask(command), text).toMatchObject({ type: "sent" });
  return command.messageId;
}

export const cardIn = async (
  tab: Tab,
  chatId: string,
  messageId: string,
): Promise<MessageView["card"]> => (await shownIn(tab, chatId, messageId)).card;
