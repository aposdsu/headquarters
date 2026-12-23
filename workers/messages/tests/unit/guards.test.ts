import { expect, it } from "vitest";
import { LIMITS_PHRASE, refusal } from "../../load/guards.ts";

const COPY = "https://app-messages-load-test.made-up.workers.dev";

it("runs the load on this computer or on the throwaway copy", () => {
  expect(refusal({ part: "load" })).toBeNull();
  expect(refusal({ part: "load", address: COPY })).toBeNull();
});

it("refuses every address but the throwaway copy's", () => {
  for (const address of [
    "https://app-messages.made-up.workers.dev",
    "https://app-messages-dev.made-up.workers.dev",
    "https://messages.made-up.test",
    "https://app-messages-load-test.made-up.test",
    "https://made-up.test/app-messages-load-test.made-up.workers.dev",
    "https://app-messages-load-test.made-up.workers.dev@messages.made-up.test",
    "https://app-messages-load-test.made-up.workers.dev.made-up.test",
    `${COPY}/v1`,
    `${COPY}:8443`,
    COPY.replace("https", "http"),
    "not an address",
    "",
  ])
    for (const part of ["load", "limits"] as const)
      expect(
        refusal({ part, address, confirm: LIMITS_PHRASE }),
        address,
      ).toMatch(/throwaway copy/);
});

it("uses up a day's allowance only when asked to in so many words", () => {
  const limits = { part: "limits", address: COPY } as const;
  for (const confirm of [undefined, "", "yes", LIMITS_PHRASE.toUpperCase()])
    expect(refusal({ ...limits, confirm })).toContain(LIMITS_PHRASE);
  expect(refusal({ ...limits, confirm: LIMITS_PHRASE })).toBeNull();
  expect(refusal({ part: "limits", confirm: LIMITS_PHRASE })).toMatch(
    /no limits/,
  );
});
