import {
  act,
  createContext,
  createElement,
  Suspense,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { hydrateRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  MessagesBarProvider,
  type MessagesBarSetup,
} from "@/app/(app)/_shell/messages-bar";
import { keepWindow } from "@/lib/messages/window";

// Every page is inside the Messages bar's provider. While part of a page is
// still arriving from the server, nothing the browser alone knows may make React
// draw that part itself: its loading screen would come back, and then its words
// would be there twice until the server's arrive.

const setup: MessagesBarSetup = {
  me: "alex",
  live: false,
  managesChats: false,
  events: false,
  timeZone: "America/New_York",
};

afterEach(() => vi.unstubAllGlobals());

/** Only as much of a page as React needs: one part, which hasn't arrived. */
function pageStillLoading() {
  const page = { nodeType: 9, readyState: "loading", addEventListener() {} };
  const comment = (data: string, nextSibling: unknown) => ({
    nodeType: 8,
    data,
    nextSibling,
    ownerDocument: page,
  });
  return {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    ownerDocument: page,
    firstChild: comment("$?", comment("/$", null)),
    addEventListener() {},
    removeChild() {},
  } as unknown as Element;
}

function browser({ isWide, isOpen }: { isWide: boolean; isOpen: boolean }) {
  const kept = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  keepWindow(sessionStorage, setup.me, {
    open: isOpen,
    chatId: null,
    about: false,
  });
  vi.stubGlobal("window", {
    HTMLIFrameElement: class {},
    sessionStorage,
    matchMedia: () => ({
      matches: isWide,
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
}

/** Something between the two, as in the real page: React passes a change on through it. */
const Between = ({ children }: { children?: ReactNode }) => children;

/** Starts the page inside `Around`, and says whether React drew the part itself. */
async function drawsIt(Around: (props: { children?: ReactNode }) => ReactNode) {
  const Arriving = vi.fn(() => null);
  await act(async () => {
    hydrateRoot(
      pageStillLoading(),
      createElement(
        Around,
        null,
        createElement(
          Between,
          null,
          createElement(Suspense, { fallback: null }, createElement(Arriving)),
        ),
      ),
    );
  });
  return Arriving.mock.calls.length > 0;
}

it.each([
  ["on a phone", { isWide: false, isOpen: false }],
  ["on a computer with the window open", { isWide: true, isOpen: true }],
])("leaves what's still arriving to the server, %s", async (_, screen) => {
  browser(screen);
  const drawn = await drawsIt(({ children }) =>
    createElement(
      MessagesBarProvider,
      { setup } as ComponentProps<typeof MessagesBarProvider>,
      children,
    ),
  );
  expect(drawn).toBe(false);
});

it("would notice one that changes as the page starts", async () => {
  browser({ isWide: false, isOpen: false });
  const Width = createContext(true);
  const drawn = await drawsIt(({ children }) => {
    const isWide = useSyncExternalStore(
      () => () => {},
      () => false,
      () => true,
    );
    return createElement(Width, { value: isWide }, children);
  });
  expect(drawn).toBe(true);
});
