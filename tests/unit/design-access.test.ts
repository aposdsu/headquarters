// The design file's protection (lib/design-access.ts), which proxy.ts and
// app/design/[[...path]]/route.ts both run before serving anything under /design.
// Run with: pnpm test

import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  designFilePath,
  guardDesignRequest,
  rewriteIndexLinks,
} from "../../lib/design-access.ts";

const basic = (user: string, password: string) =>
  "Basic " + Buffer.from(`${user}:${password}`).toString("base64");

describe("guardDesignRequest", () => {
  it("hides /design (404) when DESIGN_PASSWORD isn't set", () => {
    for (const password of [undefined, ""]) {
      const res = guardDesignRequest(basic("app", "anything"), password);
      assert.equal(res?.status, 404);
      assert.equal(res?.headers.get("X-Robots-Tag"), "noindex, nofollow");
      assert.equal(res?.headers.get("WWW-Authenticate"), null);
    }
  });

  it("asks for the password (401) when none is given", () => {
    const res = guardDesignRequest(null, "correct horse");
    assert.equal(res?.status, 401);
    assert.match(
      res?.headers.get("WWW-Authenticate") ?? "",
      /^Basic realm="App design file"/,
    );
    assert.equal(res?.headers.get("X-Robots-Tag"), "noindex, nofollow");
    assert.equal(res?.headers.get("Cache-Control"), "no-store");
  });

  it("refuses a wrong password, a malformed header and other schemes", () => {
    for (const header of [
      basic("app", "wrong"),
      basic("app", "correct horse "),
      basic("correct horse", ""),
      "Basic not-base64-at-all",
      "Basic " + Buffer.from("no colon").toString("base64"),
      "Bearer correct horse",
      "",
    ]) {
      assert.equal(
        guardDesignRequest(header, "correct horse")?.status,
        401,
        header,
      );
    }
  });

  it("lets the right password through with any username", () => {
    assert.equal(
      guardDesignRequest(basic("app", "correct horse"), "correct horse"),
      null,
    );
    assert.equal(
      guardDesignRequest(basic("", "correct horse"), "correct horse"),
      null,
    );
    assert.equal(guardDesignRequest(basic("a", "pa:ss"), "pa:ss"), null);
  });
});

describe("designFilePath", () => {
  it("serves the viewer and its css and js", () => {
    assert.equal(designFilePath([]), "index.html");
    assert.equal(designFilePath(["css", "app.css"]), "css/app.css");
    assert.equal(designFilePath(["js", "viewer.js"]), "js/viewer.js");
  });

  it("serves nothing else from design-file/ or outside it", () => {
    for (const parts of [
      ["README.md"],
      ["index.html"],
      ["tools", "embed-content.mjs"],
      ["js", "..", "..", "package.json"],
      ["css", "..%2F..%2F.env"],
      ["js", "viewer.js", "x"],
      ["css", "app.js"],
      ["js", ".env"],
    ]) {
      assert.equal(designFilePath(parts), null, parts.join("/"));
    }
  });
});

describe("rewriteIndexLinks", () => {
  it("points index.html's css and js at /design", () => {
    const html =
      '<link rel="stylesheet" href="css/app.css"><script src="js/demo.js"></script><a href="#demo">';
    assert.equal(
      rewriteIndexLinks(html),
      '<link rel="stylesheet" href="/design/css/app.css"><script src="/design/js/demo.js"></script><a href="#demo">',
    );
  });
});
