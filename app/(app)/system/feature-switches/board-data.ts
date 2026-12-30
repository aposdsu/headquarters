import { connection } from "next/server";
import { getDb } from "@/server/db";
import { TESTERS_GROUP_ID } from "@/server/db/schema";
import {
  loadChanges,
  loadChoices,
  loadSwitches,
} from "@/server/features/switches";
import { termsAtSwitchOn } from "@/server/term-start";

/**
 * Everything the Feature switches pages show: every switch with who sees it,
 * every change to them, who can be chosen, and the terms "Start a new term"
 * asks about. Read at request time, since who sees a feature changes.
 */
export async function loadBoard() {
  await connection();
  const db = getDb();
  const [switches, changes, { choices, names }, terms] = await Promise.all([
    loadSwitches(db),
    loadChanges(db),
    loadChoices(db),
    termsAtSwitchOn(db),
  ]);
  return {
    switches: switches.map((s) => ({
      ...s,
      // The first time Some people is picked, the Testers group is already chosen.
      chosen: s.audience.length
        ? s.audience.map((a) => `${a.kind}:${a.id}`)
        : [`group:${TESTERS_GROUP_ID}`],
    })),
    changes,
    choices,
    names,
    terms,
  };
}

export type Board = Awaited<ReturnType<typeof loadBoard>>;
export type BoardSwitch = Board["switches"][number];
