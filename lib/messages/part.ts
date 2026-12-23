// What a feature adds to the contract. Each one is a file in parts/ whose
// default export is a part, and `pnpm lists` builds the list of them, so a new
// feature changes no shared file. A part imports from shapes.ts and this file,
// never from contract.ts, which is built from the parts.

import { z } from "zod";
import { id } from "./shapes.ts";

/** A schema for one thing sent over the connection, told apart by its `type`. */
type Typed = z.ZodObject<{ type: z.ZodLiteral<string> }>;

/** A signed call: who answers it, which key signs it, and what goes each way. */
export type CallShape = {
  readonly name: string;
  readonly to: "service" | "hq";
  readonly key: "call" | "restore";
  readonly method: "GET" | "PUT" | "POST" | "DELETE";
  /** At most one `{id}`, which stands for a chat, a member or a report. */
  readonly path: `/${string}`;
  /** Null when the call has no body. */
  readonly body: z.ZodType | null;
  readonly answer: z.ZodType;
};

export type ContractPart = {
  /** What a browser sends. */
  readonly commands: readonly Typed[];
  /** What the service sends a browser. */
  readonly events: readonly Typed[];
  readonly calls: readonly CallShape[];
};

/** Keeps every literal in a part, so types can be read back from it. */
export const part = <const P extends ContractPart>(p: P): P => p;

/** In every command; whatever answers it carries the same one. */
export const asked = { requestId: id };
/** In every command about one chat. */
export const askedInChat = { ...asked, chatId: id };

/** The answer to a call that has nothing to say back. */
export const nothing = z.object({ ok: z.literal(true) });
