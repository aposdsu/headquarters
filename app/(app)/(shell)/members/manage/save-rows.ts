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
  const checked: AddressToCheck[] = [];
  let result = await within15s(saveRows(rows));
  while (result && !("error" in result)) {
    const waiting = result.failed.filter((f) => f.check);
    const asked = waiting.flatMap((f) => f.check!);
    if (!waiting.length || !(await ask(asked))) break;
    checked.push(...asked);
    const ids = new Set(waiting.map((f) => f.memberId));
    const next = await within15s(
      saveRows(
        rows.filter((r) => ids.has(r.memberId)),
        checked,
      ),
    );
    if (!next || "error" in next) return next;
    result = {
      saved: [...result.saved, ...next.saved],
      failed: [...result.failed.filter((f) => !f.check), ...next.failed],
      invited: [...result.invited, ...next.invited],
      held: { ...result.held, ...next.held },
      linked: [...result.linked, ...next.linked],
      email: next.email === "works" ? result.email : next.email,
    };
  }
  return result;
}
