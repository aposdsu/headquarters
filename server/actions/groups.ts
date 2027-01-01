// Groups and positions: the chapter's groups, the positions in each, who
// holds each position in a term, and which group is the executive board (its
// position holders are the officers). Groups never sit inside other groups,
// so the inputs refuse any field they don't name. Deleting only marks a group
// or position deleted, and what was given to it goes. A position anyone has
// held is never deleted, only disabled, so past terms keep their records, and
// they keep the names it had (position-terms.ts). Changing who holds a position
// this term or next keeps its transition between them in step.

export {
  renameGroup,
  markExecutiveBoard,
  createGroup,
  updateGroup,
  deleteGroup,
} from "./groups/manage-groups.ts";
export {
  createPosition,
  renamePosition,
  setPositionAccount,
  removePositionAccount,
  deletePosition,
} from "./groups/manage-positions.ts";
export {
  setPositionHolders,
  addHolders,
  removeHolder,
  removeEndedHolding,
} from "./groups/position-holders.ts";
export {
  addPositionOverride,
  removePositionOverride,
} from "./groups/position-overrides.ts";
