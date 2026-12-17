// Which local browser-test databases are safe to remove (scripts/e2e-stale.ts).

import { describe, expect, it } from "vitest";
import { isAlive, ownerPid, staleNames } from "../../scripts/e2e-stale.ts";

describe("ownerPid", () => {
  it("reads the pid from a test database name and ignores other names", () => {
    expect(ownerPid("hq-e2e-4242-1700000000000")).toBe(4242);
    expect(ownerPid("hq-e2e-abc-1")).toBeNull();
    expect(ownerPid("postgres")).toBeNull();
    expect(ownerPid("other-hq-e2e-1-2")).toBeNull();
  });
});

describe("staleNames", () => {
  it("returns only matching names whose process is gone", () => {
    const alive = (pid: number) => pid === 1;
    expect(
      staleNames(["hq-e2e-1-10", "hq-e2e-2-10", "postgres"], alive),
    ).toEqual(["hq-e2e-2-10"]);
  });

  it("treats this process as alive", () => {
    expect(isAlive(process.pid)).toBe(true);
    expect(staleNames([`hq-e2e-${process.pid}-1`])).toEqual([]);
  });
});
