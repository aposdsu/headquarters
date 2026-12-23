import type { CallName, CommandType } from "../../../lib/messages/contract.ts";
import type { Part } from "./part.ts";
import list from "./parts/index.generated.ts";

export const parts: readonly Part[] = list;

/** Every part's handlers of one sort, by what they handle. */
function gather<T>(pick: (part: Part) => object | undefined): Map<string, T> {
  const all = new Map<string, T>();
  for (const part of parts) {
    for (const [name, handler] of Object.entries(pick(part) ?? {})) {
      if (all.has(name))
        throw new Error(`Two parts handle "${name}". Only one can.`);
      all.set(name, handler as T);
    }
  }
  return all;
}

type Any<H> = H extends (
  chapter: infer C,
  from: infer F,
  body: never,
) => infer R
  ? (chapter: C, from: F, body: unknown) => R
  : never;

export const commands = gather<
  Any<NonNullable<NonNullable<Part["commands"]>[CommandType]>>
>((part) => part.commands);
export const calls = gather<
  Any<NonNullable<NonNullable<Part["calls"]>[CallName]>>
>((part) => part.calls);
export const due = gather<NonNullable<Part["due"]>[string]>((part) => part.due);
