/** An answer this late gets a "Still loading…", then counts as failed. */
export const SLOW_MS = 10_000;
export const GIVE_UP_MS = 15_000;
/** Reconnecting shows only once it has taken this long. */
export const RECONNECTING_MS = 3_000;
/** How long until the list is asked for again when a mute hadn't ended yet. */
export const ASK_AGAIN_MS = 60_000;
/** Filters show once there are more chats than this. */
export const FEW_CHATS = 8;
