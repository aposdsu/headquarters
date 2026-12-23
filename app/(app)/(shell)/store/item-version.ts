import type { SavedItem } from "./item-form";

/**
 * What an item's form starts from. An order changes nothing in it, and the
 * photo's address differs on every visit.
 */
export const itemVersion = (saved: SavedItem | null) =>
  JSON.stringify({ ...saved, hasOrders: null, photoUrl: null });
