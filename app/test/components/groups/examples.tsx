"use client";

import { useState } from "react";
import { Affected } from "@/app/(app)/(shell)/groups/parts";
import { MemberPicker, type PickableMember } from "@/components/member-picker";

// The examples are a client component: the picker keeps what's chosen.

const MEMBERS: PickableMember[] = [
  { id: "a", name: "Maya Chen", initials: "MC", detail: "Fall 2025 · Active" },
  {
    id: "b",
    name: "Ethan Nguyen",
    initials: "EN",
    detail: "Spring 2026 · Active",
  },
  {
    id: "c",
    name: "Grace Liu",
    initials: "GL",
    detail: "Fall 2026 · Potential New Member",
  },
];

export function GroupsExamples() {
  const [chosen, setChosen] = useState(["a", "b"]);
  return (
    <>
      <div data-testid="member-picker" className="max-w-[480px] pb-48">
        <MemberPicker
          members={MEMBERS}
          chosen={chosen}
          onChange={setChosen}
          label="Holders for Treasurer"
          title="Treasurer holders for Spring 2027"
          noMatchHint="Someone new joins through Membership first."
        />
      </div>
      <div data-testid="affected" className="max-w-[480px]">
        <Affected
          rows={[
            {
              label: "8 people stop being officers",
              names: ["Maya Chen", "Ethan Nguyen"],
            },
            { label: "4 positions · 6 holders · 2 grants" },
          ]}
        />
      </div>
    </>
  );
}
