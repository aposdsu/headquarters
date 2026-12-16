import type { Database } from "@/server/db";
import { pickerMembers } from "@/server/groups";

// The system admin sees no private profile fields in the picker.
const OUTSIDER = {
  memberId: "",
  managesRoster: false,
  isOfficer: false,
  accountTypeId: null,
  groupIds: [],
  positionIds: [],
};

export const alertPeople = (db: Database) => pickerMembers(db, OUTSIDER);
