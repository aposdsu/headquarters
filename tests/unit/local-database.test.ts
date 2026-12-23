import { afterEach, describe, expect, it, vi } from "vitest";
import { requireLocalDatabase } from "../support/local-database";

const ELSEWHERE = "postgres://owner:secret-word@ep-cool-1.neon.example/hq";

afterEach(() => vi.unstubAllEnvs());

describe("a test run's database", () => {
  it("can be on this computer, or not set", () => {
    for (const DATABASE_URL of [
      undefined,
      "",
      "postgres://app:app@localhost:5432/app",
      "postgres://app:app@127.0.0.1:55001/app",
      "postgres://app:app@[::1]:5432/app",
    ]) {
      expect(() => requireLocalDatabase({ DATABASE_URL })).not.toThrow();
    }
  });

  it("can't be anywhere else, whichever way the address says so", () => {
    for (const address of [
      ELSEWHERE,
      "postgres://app:app@localhost.example.org/app",
      "postgres://app:app@localhost/app?host=ep-cool-1.neon.example",
      "postgres://app:app@localhost/app?host=localhost&host=ep-cool-1.neon.example",
      "not an address",
    ]) {
      expect(() => requireLocalDatabase({ DATABASE_URL: address })).toThrow(
        "DATABASE_URL is a database on another computer",
      );
      expect(() =>
        requireLocalDatabase({ DATABASE_URL_UNPOOLED: address }),
      ).toThrow("DATABASE_URL_UNPOOLED is a database on another computer");
    }
  });

  it("isn't printed when it's refused, since it holds a password", () => {
    for (const address of [ELSEWHERE, "secret-word"]) {
      let message = "";
      try {
        requireLocalDatabase({ DATABASE_URL: address });
      } catch (error) {
        message = String(error);
      }
      expect(message).toContain("Nothing has run.");
      expect(message).not.toContain("secret-word");
    }
  });

  it("is checked by both Playwright configs before any server starts", async () => {
    vi.stubEnv("DATABASE_URL", ELSEWHERE);
    for (const config of [
      () => import("../../playwright.config"),
      () => import("../../playwright.screenshots.config"),
    ]) {
      vi.resetModules();
      await expect(config()).rejects.toThrow("Nothing has run.");
    }
  });

  it("is never the one in .env.local, or a running server's own", async () => {
    vi.stubEnv("DATABASE_URL", undefined);
    vi.stubEnv("DATABASE_URL_UNPOOLED", undefined);
    vi.resetModules();
    const { default: config } = await import("../../playwright.config");
    const apps = [config.webServer ?? []]
      .flat()
      .filter((server) => server.command.includes("pnpm start"));
    expect(apps).toHaveLength(2);
    for (const app of apps) {
      expect(app.reuseExistingServer).toBe(false);
      expect(app.env).toMatchObject({
        DATABASE_URL: "",
        DATABASE_URL_UNPOOLED: "",
      });
    }
  });
});
