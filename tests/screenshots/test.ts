import { test as base, expect } from "@playwright/test";

// Screenshot specs import `test` and `expect` from here. Pictures differ
// between operating systems (fonts, anti-aliasing), so they're only taken and
// compared on Linux, as CI is. Elsewhere every test skips; to save new
// pictures on Windows or macOS, `pnpm screenshots:update` runs in Docker.
export const test = base.extend<{ linuxOnly: void }>({
  linuxOnly: [
    async ({}, use, testInfo) => {
      testInfo.skip(
        process.platform !== "linux",
        "Screenshots only run in CI on Linux",
      );
      await use();
    },
    { auto: true },
  ],
});

export { expect };
