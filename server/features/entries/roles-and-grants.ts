import type { FeatureEntry } from "../list.ts";

export default {
  order: 130,
  area: "members",
  name: "roles-and-grants",
  label: "Roles and grants",
  covers:
    "Permissions (roles), and Role assignments: assigning them to people for a term",
  paths: ["/permissions", "/roles"],
} as const satisfies FeatureEntry;
