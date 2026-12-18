import type { Database } from "@/server/db";
import { pickerMembers } from "@/server/groups";

// The system admin sees no private profile fields in the picker.
const OUTSIDER = {
  memberId: "",
  isAdmin: false,
  onExecutiveBoard: false,
  managesRoster: false,
  isOfficer: false,
  accountTypeIds: [],
  groupIds: [],
  positionIds: [],
};

export const alertPeople = (db: Database) => pickerMembers(db, OUTSIDER);
