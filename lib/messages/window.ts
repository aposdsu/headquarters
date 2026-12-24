// Where the small Messages window is in this tab: open or closed, and which
// chat it shows. Kept in sessionStorage, so another page or a reload finds it as
// it was. What's typed is kept with Messages' own drafts, never here.
//
// Every page's shell loads this file, so it loads nothing of Messages.

export type WindowView = {
  chatId: string | null;
  /** The chat's page is open. */
  about: boolean;
};
export type WindowState = WindowView & { open: boolean };

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "hq:messages-window";
export const CLOSED_WINDOW: WindowState = {
  open: false,
  chatId: null,
  about: false,
};

/** One step back, or null from the list, where the next step closes it. */
export function stepBack({ chatId, about }: WindowView): WindowView | null {
  if (about) return { chatId, about: false };
  return chatId ? { chatId: null, about: false } : null;
}

export function readWindow(store: Store, owner: string): WindowState {
  try {
    const kept = JSON.parse(store.getItem(KEY) ?? "null") as {
      owner?: unknown;
      open?: unknown;
      chatId?: unknown;
    } | null;
    // Someone else may have used this tab before.
    if (kept?.owner !== owner) return CLOSED_WINDOW;
    return {
      open: kept.open === true,
      chatId: typeof kept.chatId === "string" ? kept.chatId : null,
      about: false,
    };
  } catch {
    return CLOSED_WINDOW;
  }
}

export function keepWindow(
  store: Store,
  owner: string,
  { open, chatId }: WindowState,
) {
  try {
    store.setItem(KEY, JSON.stringify({ owner, open, chatId }));
  } catch {
    // Storage is full or turned off: it lasts until the page is loaded again.
  }
}

/** For signing out. */
export const forgetWindow = (store: Store) => store.removeItem(KEY);

/** This tab's window, for the member its page was made for. */
export function createWindowState(owner: string, store: () => Store | null) {
  let state: WindowState | null = null;
  const listeners = new Set<() => void>();
  const get = () => {
    const from = state ? null : store();
    return (state ??= from ? readWindow(from, owner) : CLOSED_WINDOW);
  };
  return {
    get,
    change(change: Partial<WindowState>) {
      state = { ...get(), ...change };
      const to = store();
      if (to) keepWindow(to, owner, state);
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
