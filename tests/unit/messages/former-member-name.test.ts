import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MessagesScreens } from "@/app/(app)/(shell)/messages/messages";
import {
  useMessages,
  type Messages,
} from "@/app/(app)/(shell)/messages/context";
import type { MessagesService } from "@/app/(app)/(shell)/messages/service";
import type { Nav } from "@/app/(app)/(shell)/messages/use-view";
import type { PersonView } from "@/lib/messages/shapes";
import { createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// The name on a gray line (such as "Noah left the chat") for someone who isn't
// in the list of people. Nothing is drawn but a probe that asks for names.

vi.mock("@/app/(app)/(shell)/messages/sheets", () => ({ Sheets: () => null }));

const page = { nodeType: 9, addEventListener() {} };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  ownerDocument: page,
  addEventListener() {},
};
let root: Root;

beforeEach(() => {
  vi.stubGlobal("window", { HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(container as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const person = (
  memberId: string,
  name: string,
  gone: PersonView["gone"],
): PersonView => ({ memberId, name, isAdmin: false, gone });

const ERASED = person("erased-member", "Erin Erased", "account-deleted");
const LEFT = person("left-member", "Lee Left", "left-chapter");
const LISTED_ERASED = person("listed-member", "Old Name", "account-deleted");

/** A service whose chats name these people first, with these listed. */
function serving(listed: { id: string; name: string }[]) {
  const connection = createStandIn().connect(MEMBERS.maya);
  const onEvent = connection.onEvent.bind(connection);
  connection.onEvent = (listener) =>
    onEvent((event) =>
      listener(
        event.type === "list"
          ? {
              ...event,
              chats: event.chats.map((chat) => ({
                ...chat,
                first: [ERASED, LEFT, LISTED_ERASED],
              })),
            }
          : event,
      ),
    );
  const service = {
    me: MEMBERS.maya,
    connect: () => connection,
    people: async () => listed,
  } as unknown as MessagesService;
  return async () => service;
}

async function namesFor(
  listed: { id: string; name: string }[],
  ids: string[],
  inChat?: string,
) {
  let ask: Messages["nameOf"] = () => "";
  const Probe = () => {
    ask = useMessages().nameOf;
    return null;
  };
  await act(async () =>
    root.render(
      createElement(MessagesScreens, {
        load: serving(listed),
        timeZone: "America/New_York",
        parts: [],
        nav: { view: { chatId: null, about: false } } as unknown as Nav,
        children: createElement(Probe),
      } as unknown as ComponentProps<typeof MessagesScreens>),
    ),
  );
  // Let the list arrive and be read.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  return ids.map((id) => ask(id, inChat));
}

it("reads Former member for someone whose account was deleted, though a chat's first people know their name", async () => {
  expect(await namesFor([], [ERASED.memberId])).toEqual(["Former member"]);
});

it("keeps the name of someone who only left the chapter", async () => {
  expect(await namesFor([], [LEFT.memberId])).toEqual(["Lee Left"]);
});

it("uses the listed name for a listed person", async () => {
  expect(
    await namesFor(
      [{ id: LISTED_ERASED.memberId, name: "Listed Name" }],
      [LISTED_ERASED.memberId],
    ),
  ).toEqual(["Listed Name"]);
});

it("reads Former member for someone nobody knows", async () => {
  expect(await namesFor([], ["nobody"])).toEqual(["Former member"]);
});
