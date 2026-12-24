import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { STAND_IN_SECRETS } from "@/lib/messages/stand-in";
import { MOCKS_MARKS, STAND_IN_MARK } from "@/scripts/check-live-build";
import { MOCK_NAMES } from "@/server/mocks/failures";
import { mockSettings } from "@/server/mocks/settings";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "live-build-"));
  mkdirSync(join(root, "server", "chunks"), { recursive: true });
  mkdirSync(join(root, "cache"));
  writeFileSync(join(root, "server", "page.js"), "export default 1");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const check = (VERCEL_ENV: string) =>
  spawnSync(process.execPath, ["scripts/check-live-build.ts", "--root", root], {
    encoding: "utf8",
    env: { ...process.env, VERCEL_ENV },
  });

it("looks for words the stand-in and the mocks really have", () => {
  expect(STAND_IN_SECRETS.current).toContain(STAND_IN_MARK);
  const [key, ...asked] = MOCKS_MARKS;
  expect(Object.values(mockSettings({}))).toContain(key);
  const services = Object.keys(MOCK_NAMES);
  expect(asked).toHaveLength(services.length);
  for (const [i, service] of services.entries())
    expect(readFileSync(`server/mocks/${service}.ts`, "utf8")).toContain(
      asked[i],
    );
});

it.each([STAND_IN_MARK, ...MOCKS_MARKS])(
  "stops a live build with %s in it, and says where",
  (mark) => {
    expect(check("production").status).toBe(0);
    const chunk = join(root, "server", "chunks", "1.js");
    writeFileSync(chunk, `const a={current:"${mark}"}`);
    const { status, stderr } = check("production");
    expect(status).toBe(1);
    expect(stderr).toContain(chunk);
  },
);

it("leaves other builds and the build's cache alone", () => {
  writeFileSync(join(root, "cache", "1"), STAND_IN_MARK);
  expect(check("production").status).toBe(0);
  writeFileSync(join(root, "server", "1.js"), STAND_IN_MARK);
  expect(check("preview").status).toBe(0);
});
