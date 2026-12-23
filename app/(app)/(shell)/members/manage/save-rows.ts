import { within15s } from "@/lib/utils";
import type { AddressToCheck } from "@/server/members/address-check";
import { saveRows } from "./actions";

/**
 * Saves rows, asking first about any address that needs checking, then saves
 * those rows too. Going back leaves them failed, with the rest saved.
 */
export async function saveCheckedRows(
  rows: { memberId: string }[],
  ask: (people: AddressToCheck[]) => Promise<boolean>,
) {
  const first = await within15s(saveRows(rows));
  if (!first || "error" in first) return first;
  const waiting = first.failed.filter((f) => f.check);
  if (!waiting.length || !(await ask(waiting.flatMap((f) => f.check!)))) {
    return first;
  }
  const ids = new Set(waiting.map((f) => f.memberId));
  const second = await within15s(
    saveRows(
      rows.filter((r) => ids.has(r.memberId)),
      true,
    ),
  );
  if (!second || "error" in second) return second;
  return {
    saved: [...first.saved, ...second.saved],
    failed: [...first.failed.filter((f) => !f.check), ...second.failed],
    invited: [...first.invited, ...second.invited],
    held: { ...first.held, ...second.held },
    linked: [...first.linked, ...second.linked],
  };
}
