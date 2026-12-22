import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("mayCorrectAddress", () => {
  let location: URL;
  let nav: typeof import("@/lib/navigation");
  const at = (path: string) => {
    location = new URL(path, "http://hq.test");
    vi.stubGlobal("window", { location });
  };

  beforeEach(async () => {
    vi.resetModules();
    at("/");
    nav = await import("@/lib/navigation");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lets a page that has opened add to its address", () => {
    nav.navigationStarted("/events");
    at("/events");
    expect(nav.mayCorrectAddress("/events?view=month")).toBe(true);
  });

  it("doesn't once a link to another page has been followed", () => {
    at("/events");
    nav.navigationStarted("/announcements");
    expect(nav.mayCorrectAddress("/events?view=month")).toBe(false);
  });

  it("does again when the same page is asked for after that", () => {
    at("/events");
    nav.navigationStarted("/announcements");
    nav.navigationStarted("/events");
    expect(nav.mayCorrectAddress("/events?view=month")).toBe(true);
  });

  it("does when Back returns to the page", () => {
    at("/events");
    nav.navigationStarted("/announcements");
    // The browser has changed the address by the time Next.js hears of it.
    nav.navigationStarted("/events");
    at("/events");
    expect(nav.mayCorrectAddress("/events?view=month")).toBe(true);
  });

  it("doesn't when Back has already changed the address to another page's", () => {
    at("/");
    nav.navigationStarted("/");
    expect(nav.mayCorrectAddress("/events?view=month")).toBe(false);
  });
});
