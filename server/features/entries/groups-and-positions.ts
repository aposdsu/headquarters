import type { FeatureEntry } from "../list.ts";

export default {
  order: 110,
  name: "groups-and-positions",
  label: "Groups and positions",
  covers: "Groups, their positions, and who holds each one each term",
  paths: ["/groups"],
} as const satisfies FeatureEntry;
