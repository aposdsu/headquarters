"use client";

// What the Account page's dialogs hand to the setup, change and backup codes
// pages: kept in memory only, never in the address or the browser's storage,
// since it holds a new authenticator key or backup codes. A reload loses it,
// and the page goes back to Account.

export type Handover =
  | { kind: "setup"; uri: string; codes: string[]; app: boolean; to: string }
  | { kind: "change"; uri: string }
  | {
      kind: "codes";
      codes: string[];
      /** The toast once they are saved. */
      saved: string;
    };

let handover: Handover | null = null;
// Counts handovers. Next keeps a page's state when it's opened again, so a
// page compares this to tell a new handover from the one it already shows.
let serial = 0;

export function handOver(next: Handover) {
  handover = next;
  serial++;
}

export const handoverSerial = () => serial;

/** The handover for this page, if it's the kind it expects. */
export function received<K extends Handover["kind"]>(
  kind: K,
): Extract<Handover, { kind: K }> | null {
  return handover?.kind === kind
    ? (handover as Extract<Handover, { kind: K }>)
    : null;
}

export function forget() {
  handover = null;
}
