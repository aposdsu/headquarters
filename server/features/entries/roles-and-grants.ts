import type { FeatureEntry } from "../list.ts";

export default {
  order: 130,
  area: "members",
  name: "roles-and-grants",
  label: "Roles and grants",
  covers: "Permissions: roles, and giving them to people for a term",
  paths: ["/permissions"],
} as const satisfies FeatureEntry;
