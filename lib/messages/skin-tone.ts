// The skin tone a member chose for emoji, kept on this device until they sign
// out. Signing out forgets it (lib/leave.ts), so this file loads nothing.

const KEY = "hq:emoji-skin-tone";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const readSkinTone = (store: Store) => store.getItem(KEY);
export const keepSkinTone = (store: Store, tone: string) =>
  store.setItem(KEY, tone);
/** For signing out. */
export const forgetSkinTone = (store: Store) => store.removeItem(KEY);
