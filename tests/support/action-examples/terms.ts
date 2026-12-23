import { z } from "zod";
import { defineAction } from "@/server/actions/define.ts";
import { terms } from "@/server/db/schema.ts";

// Actions for tests/unit/action-writes.test.ts to read. Nothing runs them.

const example = {
  input: z.object({ endsOn: z.string() }),
  permission: "change-term-dates",
} as const;

export const withReason = defineAction({
  ...example,
  name: "example.with-reason",
  // HQ does this by itself, as an admin set
  // it up to.
  permissionGiversCheck: false,
  run: ({ tx, input }) => tx.update(terms).set({ endsOn: input.endsOn }),
  audit: () => null,
});

export const withoutReason = defineAction({
  ...example,
  name: "example.without-reason",
  permissionGiversCheck: false,
  run: ({ tx, input }) => tx.update(terms).set({ endsOn: input.endsOn }),
  audit: () => null,
});

export const notSet = defineAction({
  ...example,
  name: "example.not-set",
  run: ({ tx, input }) => tx.update(terms).set({ endsOn: input.endsOn }),
  audit: () => null,
});
