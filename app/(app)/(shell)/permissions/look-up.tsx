"use client";

import { useRouter } from "next/navigation";
import { PickOne, type PickableMember } from "@/components/member-picker";

/** Choosing a member opens where their permissions come from. */
export function LookUpPerson({ people }: { people: PickableMember[] }) {
  const router = useRouter();
  const label = "See where someone's permissions come from";
  return (
    <div className="mt-4">
      <p aria-hidden className="mb-1 font-semibold">
        {label}
      </p>
      <PickOne
        id="look-up-a-person"
        items={people}
        value={null}
        onChange={(id) => id && router.push(`/members/${id}/permissions`)}
        label={label}
        title="Look up a person"
        placeholder="Search members"
      />
    </div>
  );
}
