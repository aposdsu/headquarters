import {
  problemWith,
  rawValue,
  shownAs,
  type Column,
  type TableMember,
} from "@/server/members/table-view";
import type { Note } from "../grid-popups";

/** A cell: the header row's `row` is "". */
export type At = { row: string; col: string };

export type GridDrafts = Record<string, Record<string, string>>;

export const CHOSEN = new Set([
  "choice",
  "positions",
  "names",
  "date",
  "birthday",
]);
export const SEVERAL = new Set(["positions", "names"]);
export const isText = (c: Column) =>
  c.type === "text" || c.type === "email" || c.type === "paragraph";

export const key = (at: At) => `${at.row}/${at.col}`;

/** What a cell holds now, and how it stands. */
export function read(
  m: TableMember,
  c: Column,
  draft: string | undefined,
  editing: boolean,
  failure: string | undefined,
) {
  const raw = rawValue(m, c.id);
  const value = draft ?? raw;
  const changed = draft !== undefined && draft !== raw;
  const locked = c.id === "email" && c.editable && !m.emailEditable;
  const canChange = editing && c.editable && !locked;
  const error = changed
    ? (problemWith(c, value) ?? failure)
    : (failure ?? undefined);
  const noEmail = !value && !!m.noEmail && c.id === "email";
  const shown = shownAs(m, c, value);
  const waiting = c.id === "email" && !changed && !!m.emailWaiting;
  const lock = editing && !canChange ? (locked ? m.emailLock : c.lock) : "";
  const note: Note | undefined = error
    ? { kind: "error", text: error }
    : changed
      ? {
          kind: "was",
          text: `Previous: ${
            shownAs(m, c, raw) ||
            (c.type === "positions" ? "Not assigned" : "Empty")
          }`,
        }
      : lock
        ? { kind: "lock", text: lock }
        : waiting
          ? { kind: "say", text: "Waiting to confirm" }
          : c.id === "email" && m.bouncedOn
            ? { kind: "say", text: `Bounced ${m.bouncedOn}` }
            : undefined;
  return {
    raw,
    value,
    changed,
    locked,
    canChange,
    error,
    noEmail,
    shown,
    waiting,
    note,
  };
}
