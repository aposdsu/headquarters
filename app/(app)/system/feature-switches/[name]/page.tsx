import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Flash } from "@/components/ui/flash";
import { getDb } from "@/server/db";
import { TESTERS_GROUP_ID } from "@/server/db/schema";
import { isFeature } from "@/server/features/list";
import {
  loadChanges,
  loadChoices,
  loadSwitches,
} from "@/server/features/switches";
import { Page } from "../../../_shell/page-frame";
import { Changes } from "./changes";
import { SwitchForm } from "./switch-form";
import { requireSystemPage } from "@/server/system-page-access";
import { termsAtSwitchOn } from "@/server/term-start";

// One switch: who sees it, and every change made to it.
export const instant = false;

export default async function SwitchPage({
  params,
}: PageProps<"/system/feature-switches/[name]">) {
  await requireSystemPage("/system/feature-switches/[name]");
  await connection();
  const { name } = await params;
  if (!isFeature(name)) notFound();
  const db = getDb();
  const [switches, changes, { choices, names }] = await Promise.all([
    loadSwitches(db),
    loadChanges(db, name),
    loadChoices(db),
  ]);
  const s = switches.find((x) => x.name === name)!;
  // Turning this one on decides what HQ does with the terms there already.
  const terms = name === "start-a-term" ? await termsAtSwitchOn(db) : undefined;
  // The first time, the Testers group is already chosen.
  const chosen = s.audience.length
    ? s.audience.map((a) => `${a.kind}:${a.id}`)
    : [`group:${TESTERS_GROUP_ID}`];

  return (
    <Page title={s.label} width="form" sub={s.covers}>
      {s.everyoneSince && (
        <Flash variant="info" className="mb-4">
          {`On for everyone since ${s.everyoneSince}. A developer can now take this switch out of HQ.`}
        </Flash>
      )}
      <SwitchForm
        name={name}
        label={s.label}
        saved={s.state}
        savedChosen={chosen}
        choices={choices}
        names={names}
        terms={terms}
      />
      <Changes changes={changes} />
    </Page>
  );
}
