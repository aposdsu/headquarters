"use client";

import { LayoutGrid, List } from "lucide-react";
import { useState } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Counter, StatusLabel } from "@/components/ui/label";
import { IconSegmentedControl } from "@/components/ui/segmented-control";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { Cards, Rows } from "@/app/(app)/(shell)/members/directory";
import type { RosterMember } from "@/server/members/roster";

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

const VIEWS = [
  { value: "list", label: "List", icon: List },
  { value: "cards", label: "Cards", icon: LayoutGrid },
] as const;

export function MembersExamples() {
  const [view, setView] = useState<"list" | "cards">("list");
  const [tab, setTab] = useState("active");
  return (
    <>
      <section
        data-testid="avatars"
        aria-label="Avatars"
        className="flex items-end gap-3"
      >
        {([24, 32, 40, 96, 128] as const).map((size) => (
          <MemberAvatar key={size} initials="LQ" size={size} />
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
