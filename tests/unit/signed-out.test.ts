import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onSaveAnswers } from "@/lib/signed-out";
import { saved, within15s } from "@/lib/utils";
import { proxy } from "@/proxy";

const signedOutAnswer = { ok: false, error: "not-signed-in" } as const;

describe("a save's answer", () => {
  const signedOut = vi.fn();
  const heardSaved = vi.fn();
  let stop: () => void;
  beforeEach(() => {
    vi.clearAllMocks();
    stop = onSaveAnswers({ signedOut, saved: heardSaved });
  });
  afterEach(() => stop());

  it("isn't taken for a save when the request only read something", async () => {
    await within15s(Promise.resolve({ ok: true }), { read: true });
    expect(heardSaved).not.toHaveBeenCalled();
    await within15s(Promise.resolve(signedOutAnswer), { read: true });
    expect(signedOut).toHaveBeenCalledOnce();
  });

  it("says when what was refused is a download or a copy, which isn't a save", async () => {
    await within15s(Promise.resolve(signedOutAnswer), { download: true });
    expect(signedOut).toHaveBeenLastCalledWith("download");
    await within15s(Promise.resolve(signedOutAnswer), { copy: true });
    expect(signedOut).toHaveBeenLastCalledWith("copy");
    await within15s(Promise.resolve(signedOutAnswer), { read: true });
    expect(signedOut).toHaveBeenLastCalledWith("save");
    await within15s(Promise.resolve(signedOutAnswer));
    expect(signedOut).toHaveBeenLastCalledWith("save");
    await within15s(Promise.resolve({ ok: true }), { download: true });
    await within15s(Promise.resolve({ ok: true }), { copy: true });
    expect(heardSaved).not.toHaveBeenCalled();
  });

  it("tells the page when nobody is signed in, and still reaches the form", async () => {
    expect(await within15s(Promise.resolve(signedOutAnswer))).toBe(
      signedOutAnswer,
    );
    expect(await saved(Promise.resolve(signedOutAnswer))).toBe(false);
    expect(signedOut).toHaveBeenCalledTimes(2);
    expect(heardSaved).not.toHaveBeenCalled();
  });

  it("says nothing for a request the member didn't make", async () => {
    await within15s(Promise.resolve(signedOutAnswer), { background: true });
    await saved(Promise.resolve(signedOutAnswer), { background: true });
    expect(signedOut).not.toHaveBeenCalled();
  });

  it("tells the page about a save, and nothing about another refusal", async () => {
    await within15s(Promise.resolve({ ok: true, data: 1 }));
    expect(heardSaved).toHaveBeenCalledTimes(1);
    await within15s(Promise.resolve({ ok: false, error: "forbidden" }));
    await within15s(Promise.resolve(null));
    expect(signedOut).not.toHaveBeenCalled();
    expect(heardSaved).toHaveBeenCalledTimes(1);
  });
});

describe("with no session cookie, the proxy", () => {
  const request = (init: { method: string; headers?: HeadersInit }) =>
    new NextRequest("http://localhost/settings/chapter", init);

  it("lets an action through, to answer that nobody is signed in", async () => {
    const response = await proxy(
      request({ method: "POST", headers: { "next-action": "abc" } }),
    );
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("still sends a page, and a form posted without JavaScript, to sign in", async () => {
    for (const init of [
      { method: "GET" },
      { method: "GET", headers: { "next-action": "abc" } },
      { method: "POST" },
    ]) {
      const response = await proxy(request(init));
      expect(response.headers.get("location")).toBe(
        "http://localhost/?next=%2Fsettings%2Fchapter",
      );
    }
  });
});
