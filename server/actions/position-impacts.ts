import { z } from "zod";
import {
  deleteGroupImpact,
  disableImpact,
  moveImpact,
} from "../position-impact.ts";
import { defineRead } from "./define.ts";

// What the questions on Groups and positions ask about before a change. They
// change nothing, and need the permission the change does.

const PERMISSION = "manage-groups-and-positions";
const FEATURE = "groups-and-positions";

export const readDisableImpact = defineRead({
  input: z.object({ positionId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: ({ db, input }) => disableImpact(db, input.positionId),
});

export const readMoveImpact = defineRead({
  input: z.object({ positionId: z.uuid(), groupId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: ({ db, input }) => moveImpact(db, input.positionId, input.groupId),
});

export const readDeleteGroupImpact = defineRead({
  input: z.object({ groupId: z.uuid() }).strict(),
  permission: PERMISSION,
  feature: FEATURE,
  run: ({ db, input }) => deleteGroupImpact(db, input.groupId),
});
