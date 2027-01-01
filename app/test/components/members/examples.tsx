"use client";

import { LayoutGrid, List } from "lucide-react";
import { useState } from "react";
import { MultiCombobox } from "@/components/multi-combobox";
import { Checkbox } from "@/components/ui/checkbox";
import { MemberAvatar } from "@/components/ui/avatar";
import { Counter, StatusLabel } from "@/components/ui/label";
import { IconSegmentedControl } from "@/components/ui/segmented-control";
import { Button } from "@/components/ui/button";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { Cards, Rows } from "@/app/(app)/(shell)/members/directory";
import { CellEditor } from "@/app/(app)/(shell)/members/manage/cell-editor";
import { ColumnsPanel } from "@/app/(app)/(shell)/members/manage/columns-panel";
import { FilterPanel } from "@/app/(app)/(shell)/members/manage/filter-panel";
import { MembersGrid } from "@/app/(app)/(shell)/members/manage/grid";
import { TimelineBox } from "@/app/(app)/(shell)/members/timeline-box";
import type { RosterMember } from "@/server/members/roster";
import {
  NO_FILTER,
  STARTING_COLUMNS,
  type Column,
  type TableMember,
} from "@/server/members/table-view";

// Made-up members for the examples (example.test can't receive mail).
const MEMBERS: RosterMember[] = [
  {
    id: "00000000-0000-4000-8000-000000000101",
    name: "Lex Quill",
    firstName: "Lex",
    lastName: "Quill",
    pronouns: "she/her",
    initials: "LQ",
    status: { id: "a", name: "Active" },
    positions: ["Secretary", "Historian"],
    isOfficer: true,
    pnmClass: "Fall 2025",
    phone: "(619) 555-0143",
    email: "lex.quill@example.test",
    photoUrl: null,
  },
  {
    id: "00000000-0000-4000-8000-000000000102",
    name: "Sam Rowe",
    firstName: "Sam",
    lastName: "Rowe",
    pronouns: null,
    initials: "SR",
    status: { id: "a", name: "Active" },
    positions: [],
    isOfficer: false,
    pnmClass: null,
    phone: null,
    email: null,
    photoUrl: null,
  },
];

const column = (
  id: string,
  label: string,
  type: Column["type"],
  options?: Column["options"],
): Column => ({ id, label, type, options, editable: true });
const ACTIVE = [{ value: "a", label: "Active" }];
const POSITIONS = [
  { value: "s", label: "Secretary" },
  { value: "h", label: "Historian" },
];
const CLASSES = [
  { value: "Fall 2025", label: "Fall 2025" },
  { value: "Spring 2025", label: "Spring 2025" },
  { value: "Fall 2024", label: "Fall 2024" },
];
const COLUMNS = [
  column("status", "Status", "choice", ACTIVE),
  column("position", "Position", "positions", POSITIONS),
  column("pnm-class", "PNM class", "choice", [
    { value: "f", label: "Fall 2025" },
  ]),
  column("email", "Email", "email"),
  column("phone", "Phone", "text"),
  column("last-signed-in", "Last signed in", "instant"),
  column("birthday", "Birthday", "birthday"),
  column("two-step", "Two-step sign-in", "choice"),
  column("email-bounces", "Email bounces", "choice"),
];

const GRID_COLUMNS = COLUMNS.filter((c) =>
  ["status", "position", "email"].includes(c.id),
);
/** One row as it can be edited, one with a locked email. */
const GRID_MEMBERS: TableMember[] = ["Ada Finch", "Ben Stone"].map(
  (name, i) => ({
    id: `00000000-0000-4000-8000-00000000020${i}`,
    name,
    firstName: name.split(" ")[0]!,
    initials: i ? "BS" : "AF",
    pronouns: null,
    photoUrl: null,
    values: {
      status: "a",
      email: `${name.replace(" ", ".").toLowerCase()}@example.test`,
    },
    positionIds: i ? [] : ["s", "h"],
    emailEditable: i === 0,
    emailLock: i ? "Only the member can edit this." : undefined,
    bounced: false,
    bouncedOn: null,
    lastSignedIn: null,
  }),
);

const VIEWS = [
  { value: "list", label: "List", icon: List },
  { value: "cards", label: "Cards", icon: LayoutGrid },
] as const;

export function MembersExamples() {
  const [view, setView] = useState<"list" | "cards">("list");
  const [tab, setTab] = useState("active");
  const [checked, setChecked] = useState(true);
  const [filter, setFilter] = useState(NO_FILTER);
  const [chosen, setChosen] = useState(STARTING_COLUMNS);
  const [chosenPositions, setChosenPositions] = useState(["s"]);
  return (
    <>
      <section
        data-testid="avatars"
        aria-label="Avatars"
        className="flex items-end gap-3"
      >
        {([24, 32, 40, 96, 128] as const).map((size) => (
          <MemberAvatar key={size} initials="LQ" photoUrl={null} size={size} />
        ))}
      </section>
      <section
        data-testid="labels"
        aria-label="Labels and counters"
        className="flex items-center gap-2"
      >
        <StatusLabel>Secretary</StatusLabel>
        <StatusLabel variant="accent">You</StatusLabel>
        <Counter>52</Counter>
      </section>
      <section
        data-testid="segmented"
        aria-label="Segmented control"
        className="flex gap-4"
      >
        <IconSegmentedControl
          label="View"
          value={view}
          segments={VIEWS}
          onChange={setView}
        />
      </section>
      <section
        data-testid="tabs"
        aria-label="Underline tabs"
        className="border-b border-border-default"
      >
        <UnderlineTabs
          label="Members by status"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "active", label: "Active", count: 52 },
            { value: "officers", label: "Officers", count: 8 },
            { value: "pnm", label: "Potential New Member", count: 18 },
            { value: "alumni", label: "Alumni", count: 531 },
          ]}
        />
      </section>
      <section
        data-testid="row-checkboxes"
        aria-label="Row checkboxes"
        className="flex gap-8 p-4"
      >
        <Checkbox
          label="Picked"
          checked={checked}
          onCheckedChange={setChecked}
        />
        <Checkbox
          label="Not picked"
          checked={false}
          onCheckedChange={() => {}}
        />
      </section>
      <section
        data-testid="cell-editors"
        aria-label="Cell editors"
        className="flex flex-col items-start gap-2"
      >
        <CellEditor
          column={COLUMNS[0]!}
          label="Status"
          value="a"
          saved="a"
          onChange={() => {}}
        />
        <CellEditor
          column={COLUMNS[1]!}
          label="Position"
          value="s"
          saved="s"
          onChange={() => {}}
        />
        <CellEditor
          column={COLUMNS[4]!}
          label="Phone, changed"
          value="(619) 555-0100"
          saved="(619) 555-0143"
          onChange={() => {}}
        />
        <CellEditor
          column={COLUMNS[3]!}
          label="Email, wrong"
          value="lex"
          saved="lex"
          error="Enter an email address, like name@example.com."
          onChange={() => {}}
        />
        <CellEditor
          column={COLUMNS[6]!}
          label="Birthday"
          value="03-12"
          saved="03-12"
          onChange={() => {}}
        />
      </section>
      <section data-testid="timeline" aria-label="Timeline box">
        <TimelineBox
          memberId={MEMBERS[0]!.id}
          firstName="Lex"
          canAddNotes
          today="2027-02-10"
          terms={[
            {
              term: "Spring 2027",
              entries: [
                {
                  kind: "note",
                  date: "2027-02-03",
                  id: "1",
                  body: "Moving to the evening section.",
                  author: "Sam Rowe",
                  mine: true,
                },
                {
                  kind: "position",
                  date: "2027-01-19",
                  name: "Historian",
                  group: "Executive board",
                },
                { kind: "account-type", date: "2027-01-19", name: "Active" },
              ],
            },
            {
              term: "Fall 2026",
              entries: [
                { kind: "joined", date: "2026-09-14", pnmClass: "Fall 2026" },
              ],
            },
          ]}
        />
      </section>
      <section data-testid="table-filters" aria-label="Table filters">
        <FilterPanel
          columns={COLUMNS}
          filter={filter}
          onChange={setFilter}
          saved={[]}
          onSave={() => {}}
          offersNoEmail
        />
      </section>
      <section
        data-testid="multi-combobox"
        aria-label="Combobox with search"
        className="min-h-72"
      >
        <div className="flex flex-col gap-4">
          <MultiCombobox
            label="PNM class"
            placeholder="Any PNM class"
            options={CLASSES}
            value={[]}
            onChange={() => {}}
          />
          <MultiCombobox
            label="Position"
            placeholder="Any position"
            options={POSITIONS}
            value={chosenPositions}
            onChange={setChosenPositions}
          />
        </div>
      </section>
      <section data-testid="table-columns" aria-label="Table columns">
        <ColumnsPanel
          columns={COLUMNS}
          chosen={chosen}
          onChange={setChosen}
          onReset={() => setChosen(STARTING_COLUMNS)}
        />
      </section>
      {/* Phones have no editing grid. The room between lets each button's
          focus ring show. */}
      <section
        data-testid="members-grid"
        aria-label="Members grid"
        className="hidden space-y-2 md:block"
      >
        {/* Where Tab goes past the grid's first and last cells, as the page's
            own buttons are. */}
        <Button data-grid-before>Columns</Button>
        <MembersGrid
          columns={GRID_COLUMNS}
          members={GRID_MEMBERS}
          offset={0}
          total={GRID_MEMBERS.length}
          editing
          phone={false}
          desktop
          sort={{ id: "status", direction: 1 }}
          onSort={() => {}}
          canSelect={false}
          selected={new Set()}
          onTick={() => {}}
          onTickAll={() => {}}
          drafts={{ [GRID_MEMBERS[0]!.id]: { email: "ada@example.test" } }}
          failures={{}}
          onChange={() => {}}
          onUndo={() => false}
          widths={null}
          onWidths={() => {}}
          onSaveWidths={() => {}}
          rowMenu={() => null}
          unsaved=""
          jump={null}
        />
        <Button data-grid-after>Done</Button>
      </section>
      <section data-testid="member-rows" aria-label="Member rows">
        <Rows members={MEMBERS} empty="No members this term." />
      </section>
      <section data-testid="member-cards" aria-label="Member cards">
        <Cards
          members={MEMBERS}
          total={MEMBERS.length}
          picked={null}
          onOpen={() => {}}
          empty="No members this term."
        />
      </section>
    </>
  );
}
