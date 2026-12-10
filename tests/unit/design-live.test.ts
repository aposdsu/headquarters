// /design/live (lib/design-live.ts): the demo full screen, built from design-file/index.html.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import { liveDemoHtml } from "../../lib/design-live.ts";

const index = readFileSync(
  new URL("../../design-file/index.html", import.meta.url),
  "utf8",
);

describe("liveDemoHtml", () => {
  const html = liveDemoHtml(index);

  it("starts the demo instead of the design file's viewer", () => {
    assert.doesNotMatch(html, /js\/viewer\.js/);
    assert.match(html, /DEMO\.show\(\)/);
  });

  it("loads every other script and style the design file loads, from /design", () => {
    const assets = [
      ...index.matchAll(/(?:href|src)="((?:css|js)\/[^"]+)"/g),
    ].map((m) => m[1]);
    assert.ok(assets.length > 5);
    for (const asset of assets.filter((a) => a !== "js/viewer.js")) {
      assert.ok(html.includes(`"/design/${asset}"`), asset);
    }
  });

  it("stretches the app over the whole window", () => {
    assert.match(html, /#device \{ position: fixed !important; inset: 0;/);
    assert.match(html, /<title>App demo<\/title>/);
  });

  it("fails loudly if index.html stops loading js/viewer.js", () => {
    assert.throws(() =>
      liveDemoHtml(index.replace('<script src="js/viewer.js"></script>', "")),
    );
  });
});
