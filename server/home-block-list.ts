import type { Feature } from "./features/list.ts";

// Home's blocks, in the order a member who hasn't customized sees them. A
// block is left out of a member's home, and of Customize home, while its
// feature is off for them or the chapter hides its page from the menu.

export const HOME_BLOCKS = [
  {
    id: "my-progress",
    name: "My progress",
    feature: "requirements",
    page: "/tasks",
  },
  {
    id: "announcements",
    name: "Announcements",
    feature: "announcements",
    page: "/announcements",
  },
  { id: "my-tasks", name: "My tasks", feature: "tasks", page: "/tasks" },
  { id: "what-i-owe", name: "What I owe", feature: "dues", page: "/owe" },
  {
    id: "upcoming-events",
    name: "My upcoming events",
    feature: "events",
    page: "/events",
  },
  {
    id: "events-to-sign-up",
    name: "Events you can sign up for",
    feature: "events",
    page: "/events",
  },
  {
    id: "shared-files",
    name: "Recently shared files",
    feature: "shared-files",
    page: "/files",
  },
] as const satisfies readonly {
  id: string;
  name: string;
  feature: Feature;
  /** The page that opens from the block, which the chapter's menu can hide. */
  page: string;
}[];

export type HomeBlockId = (typeof HOME_BLOCKS)[number]["id"];

export const HOME_BLOCK_IDS = HOME_BLOCKS.map((b) => b.id) as [
  HomeBlockId,
  ...HomeBlockId[],
];

export function isHomeBlockId(id: string): id is HomeBlockId {
  return (HOME_BLOCK_IDS as readonly string[]).includes(id);
}
