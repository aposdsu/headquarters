// The words a setting shows while its feature isn't switched on yet. Only
// HQ's developers turn switches on, so the words must never send the reader to
// a screen or a place they can't use. Vitest: the text builder
// waitsForSwitchText(what), exported from components/waits-for-switch.tsx,
// which the <WaitsForSwitch what="..." /> component renders.
import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const WHAT = [
  "Two-step sign-in for members",
  "Google sign-in",
  "The store",
  "Backup overdue email",
  "Reading your calendar",
];

describe("A setting that waits for a switch", () => {
  it("Confirm the text names what is waiting and says HQ's developers turn it on once it's ready", async () => {
    const { waitsForSwitchText } = await load(
      "@root/components/waits-for-switch.tsx",
    );
    expect(waitsForSwitchText("Two-step sign-in for members")).toBe(
      "Two-step sign-in for members isn't switched on yet. HQ's developers turn it on once it's ready.",
    );
    for (const what of WHAT) {
      expect(waitsForSwitchText(what)).toBe(
        `${what} isn't switched on yet. HQ's developers turn it on once it's ready.`,
      );
    }
  });

  it("Confirm the text never mentions a Feature switches screen or turning it on somewhere", async () => {
    const { waitsForSwitchText } = await load(
      "@root/components/waits-for-switch.tsx",
    );
    for (const what of WHAT) {
      const text = waitsForSwitchText(what) as string;
      expect(text).not.toContain("Feature switches");
      expect(text).not.toContain("turn it on in");
      expect(text.toLowerCase()).not.toContain("feature switch");
    }
  });
});
