"use client";

import {
  CARD_HEIGHT,
  Diagram,
} from "@/app/(app)/(shell)/members/family-tree/diagram";
import {
  MemberRows,
  Path,
} from "@/app/(app)/(shell)/members/family-tree/list-view";
import {
  BigsAndLittles,
  FamilyFacts,
  PersonCard,
} from "@/app/(app)/(shell)/members/family-tree/person";
import { drawTree, indexTree, type TreePerson } from "@/lib/family-tree";

const person = (
  id: string,
  name: string,
  pnmClass: string,
  classStart: string,
  order: number,
  status: string,
): TreePerson => ({
  id,
  name,
  firstName: name.split(" ")[0],
  initials: name
    .split(" ")
    .map((w) => w[0])
    .join(""),
  pronouns: null,
  photoUrl: null,
  status,
  pnmClass,
  classStart,
  order,
});

const index = indexTree({
  people: [
    person("ben", "Ben Carter", "Fall 2019", "2019-08-01", 0, "Alumni"),
    person("priya", "Priya Raman", "Fall 2023", "2023-08-01", 1, "Alumni"),
    person("hannah", "Hannah Park", "Spring 2024", "2024-01-01", 2, "Active"),
    person("alex", "Alex Kim", "Fall 2025", "2025-08-01", 3, "Active"),
  ],
  links: [
    { bigId: "ben", littleId: "priya", official: true },
    { bigId: "ben", littleId: "hannah", official: true },
    { bigId: "priya", littleId: "alex", official: true },
    { bigId: "hannah", littleId: "alex", official: false },
  ],
  families: [{ id: "phoenix", name: "Phoenix" }],
  lineFamilies: { ben: "phoenix" },
});
const nothing = () => {};

export function FamilyTreeExamples() {
  return (
    <>
      <section
        data-testid="family-tree-diagram"
        aria-label="Family tree diagram"
        className="h-[520px] overflow-hidden rounded-md border border-border-default"
      >
        <Diagram
          index={index}
          drawing={drawTree(index, "phoenix", CARD_HEIGHT.touch)}
          cardHeight={CARD_HEIGHT.touch}
          viewerId="alex"
          chosen="ben/priya"
          onChoose={nothing}
          focusId="ben"
          inset={0}
          className="h-full"
        />
      </section>
      <section data-testid="family-tree-path" aria-label="Breadcrumb path">
        <Path
          shorten
          go={nothing}
          steps={["Phoenix family", "a", "b", "c", "d", "Alex Kim"].map(
            (label) => ({ label, to: { member: label } }),
          )}
        />
      </section>
      <section data-testid="family-tree-rows" aria-label="Family tree rows">
        <MemberRows
          index={index}
          id="priya"
          viewerId="priya"
          depth={2}
          go={nothing}
        />
      </section>
      <section
        data-testid="family-tree-person"
        aria-label="Person card and facts"
        className="flex max-w-80 flex-col gap-3"
      >
        <PersonCard index={index} id="alex" viewerId="alex" />
        <BigsAndLittles index={index} id="alex" />
        <FamilyFacts
          index={index}
          rootId="ben"
          familyId="phoenix"
          onAllLines={nothing}
        />
      </section>
    </>
  );
}
