import { afterEach, expect, it, vi } from "vitest";
import RequirementsPage from "../../app/(app)/(shell)/requirements/page.tsx";

// The officers' list of requirements. Notices already sent to members open
// it, so a member it has nothing for goes to their own Requirements page.

const held = vi.hoisted(() => ({
  permissions: [] as string[],
  tasks: false,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: (to: string) => {
    throw new Error(`redirected to ${to}`);
  },
}));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/features/page", () => ({ requireFeature: async () => {} }));
vi.mock("@/server/request", () => ({
  getRequestAccess: async () => ({ memberId: "me" }),
  getRequestActor: async () => ({ memberId: "me" }),
}));
vi.mock("@/server/permissions/check", async (original) => ({
  ...(await original<typeof import("@/server/permissions/check")>()),
  can: (_: unknown, permission: string) =>
    held.permissions.includes(permission),
}));
vi.mock("@/server/requirements", async (original) => ({
  ...(await original<typeof import("@/server/requirements")>()),
  listTerms: async () => [{ id: "term", name: "Spring 2027", isCurrent: true }],
  listRequirements: async () => [],
}));
vi.mock("@/server/tasks", async (original) => ({
  ...(await original<typeof import("@/server/tasks")>()),
  taskToday: async () => "2027-03-12",
}));
vi.mock("@/server/actions/tasks", async (original) => ({
  ...(await original<typeof import("@/server/actions/tasks")>()),
  viewManagedTasks: async () =>
    held.tasks ? { ok: true, data: [] } : { ok: false, error: "forbidden" },
}));

afterEach(() => {
  held.permissions = [];
  held.tasks = false;
});
const open = () => RequirementsPage({ searchParams: Promise.resolve({}) });

it("sends a member with no officer permission to their own Requirements page", async () => {
  await expect(open()).rejects.toThrow("redirected to /tasks");
});

it.each(["set-requirements", "add-credit-by-hand"])(
  "opens for someone with %s",
  async (permission) => {
    held.permissions = [permission];
    await expect(open()).resolves.toBeTruthy();
  },
);

it("opens for someone who only has tasks to manage", async () => {
  held.permissions = ["create-tasks"];
  held.tasks = true;
  await expect(open()).resolves.toBeTruthy();
});
