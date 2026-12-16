"use client";

import { useState } from "react";
import { Affected } from "@/app/(app)/(shell)/groups/parts";
import {
  MemberPicker,
  MemberSearch,
  PickOne,
  type PickableMember,
} from "@/components/member-picker";
import { SegmentedControl } from "@/components/ui/segmented-control";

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

// Choosing one of several kinds, as Grant a role does.
const HOLDERS: PickableMember[] = [
  {
    id: "t",
    kind: "account-type",
    name: "Active",
    initials: "",
    detail: "18 members",
  },
  {
    id: "g",
    kind: "group",
    name: "Executive Board",
    initials: "",
    detail: "6 members",
  },
  {
    id: "p",
    kind: "position",
    name: "Treasurer",
    initials: "",
    detail: "Executive Board · 1 holder",
  },
  ...MEMBERS,
];

const EFFECTS = [
  { value: "add", label: "Add it" },
  { value: "take-away", label: "Take it away" },
] as const;

export function GroupsExamples() {
  const [chosen, setChosen] = useState(["a", "b"]);
  const [holder, setHolder] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>("g");
  const [effect, setEffect] = useState<"add" | "take-away" | "">("");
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
      <div data-testid="pick-one" className="max-w-[480px] pb-96">
        <PickOne
          id="pick-one-field"
          items={HOLDERS}
          value={holder}
          onChange={setHolder}
          label="Give it to"
          title="Give it to"
          placeholder="Search people, groups and positions"
          noMatch={(s) => `No one matches "${s}".`}
        />
      </div>
      <div data-testid="pick-one-chosen" className="max-w-[480px]">
        <PickOne
          id="pick-one-chosen-field"
          items={HOLDERS}
          value={picked}
          onChange={setPicked}
          label="Given to"
          title="Given to"
        />
      </div>
      <div
        data-testid="segmented-control"
        className="flex max-w-[480px] flex-col gap-3"
      >
        <SegmentedControl
          label="What it does, nothing chosen"
          value=""
          options={EFFECTS}
          onChange={() => {}}
        />
        <SegmentedControl
          label="What it does"
          value={effect || "take-away"}
          options={EFFECTS}
          onChange={setEffect}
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
      <div data-testid="pick-one-disabled" className="max-w-[480px]">
        <MemberSearch
          members={[
            {
              id: "me",
              name: "Priya Raman",
              initials: "PR",
              detail: "You can't add credit for yourself.",
              disabled: true,
            },
            ...MEMBERS,
          ]}
          chosen={[]}
          onToggle={() => {}}
          label="Search members"
          single
        />
      </div>
    </>
  );
}
