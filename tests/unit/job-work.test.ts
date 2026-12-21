import { afterEach, expect, it, vi } from "vitest";

// The job handlers are gathered from one file per feature; a kind handled by
// two of them would silently drop one, so loading the list refuses it.
afterEach(() => {
  vi.doUnmock("@/server/jobs/work/index.generated.ts");
  vi.resetModules();
});

it("refuses two work files that handle the same job kind", async () => {
  const handler = async () => {};
  vi.doMock("@/server/jobs/work/index.generated.ts", () => ({
    default: [
      { handlers: { "made-up-kind": handler } },
      { handlers: { "made-up-kind": handler } },
    ],
  }));
  await expect(import("@/server/jobs/handlers.ts")).rejects.toThrow(
    /"made-up-kind"/,
  );
});

it("runs the daily tasks of every work file by order", async () => {
  const first = async () => {};
  const second = async () => {};
  const third = async () => {};
  vi.doMock("@/server/jobs/work/index.generated.ts", () => ({
    default: [
      { daily: [{ order: 30, task: third }] },
      {
        daily: [
          { order: 10, task: first },
          { order: 20, task: second },
        ],
      },
    ],
  }));
  const { dailyTasks } = await import("@/server/jobs/handlers.ts");
  expect(dailyTasks).toEqual([first, second, third]);
});
