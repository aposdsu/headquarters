"use client";

import { useState } from "react";
import { AdjustedMarker } from "@/components/adjusted-marker";
import { ColorField } from "@/components/color-field";
import { DurationField } from "@/components/duration-field";
import { RequirementLabel } from "@/components/requirement-label";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SWATCH_ORDER, COLOR_NAMES } from "@/lib/requirement-colors";
import type { ProgressRow } from "@/server/progress";
import { ProgressRows } from "@/app/(app)/(shell)/requirements/progress-rows";

// Examples for the requirement parts: the filled requirement label in each color, the
// Color field, the duration field (reading, empty and error) and the
// "Adjusted" marker after a requirement's name, and progress rows in each status.
export function RequirementExamples() {
  const [color, setColor] = useState<(typeof SWATCH_ORDER)[number]>("pink");
  const [typed, setTyped] = useState("1:30");
  const [wrong, setWrong] = useState("1:75");
  const [empty, setEmpty] = useState("");
  return (
    <>
      <section
        data-testid="requirement-labels"
        aria-label="Requirement labels"
        className="flex flex-wrap gap-2 p-4"
      >
        {SWATCH_ORDER.map((c) => (
          <RequirementLabel key={c} color={c}>
            {COLOR_NAMES[c]} 3h
          </RequirementLabel>
        ))}
      </section>
      <section
        data-testid="color-field"
        aria-label="Color field"
        className="p-4"
      >
        <ColorField
          value={color}
          onChange={setColor}
          hint="Its calendar and credit labels use this color."
        />
      </section>
      <section
        data-testid="duration-field"
        aria-label="Duration field"
        className="flex flex-col gap-4 p-4"
      >
        <DurationField
          id="d-read"
          label="Reading"
          value={typed}
          onChange={setTyped}
        />
        <DurationField
          id="d-empty"
          label="Empty"
          optional
          value={empty}
          onChange={setEmpty}
        />
        <DurationField
          id="d-wrong"
          label="Can't read it"
          value={wrong}
          onChange={setWrong}
          error="Enter a length of time, like 1:30 or 1h 30m."
        />
      </section>
      <section
        data-testid="progress-rows"
        aria-label="Progress rows"
        className="p-4"
      >
        <TooltipProvider>
          <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
            <ProgressRows rows={PROGRESS} own counts />
          </ul>
        </TooltipProvider>
      </section>
      <section
        data-testid="adjusted-marker"
        aria-label="Adjusted marker"
        className="p-4"
      >
        {/* The app's shell provides this; the example page has no shell. */}
        <TooltipProvider>
          <p className="flex items-center font-semibold">
            Service
            <AdjustedMarker />
          </p>
        </TooltipProvider>
      </section>
    </>
  );
}

const row = (over: Partial<ProgressRow>): ProgressRow => ({
  requirementId: over.name ?? "",
  name: "",
  color: "blue",
  kind: "hours",
  target: 900,
  adjusted: false,
  term: 0,
  year: 0,
  allTime: 0,
  neededByNow: 450,
  signedUp: 0,
  hasHandCredit: false,
  waiting: 0,
  blockHandCredit: false,
  cap: null,
  status: "on-pace",
  ...over,
});

const PROGRESS: ProgressRow[] = [
  row({
    name: "Service",
    term: 240,
    year: 1470,
    allTime: 6720,
    waiting: 180,
    signedUp: 120,
    status: "behind",
  }),
  row({
    name: "Fellowship",
    kind: "count",
    target: 6,
    term: 3,
    year: 9,
    allTime: 31,
    neededByNow: 3,
  }),
  row({
    name: "Leadership",
    target: 300,
    term: 330,
    year: 330,
    allTime: 330,
    status: "met",
  }),
  row({
    name: "Fundraising",
    target: 120,
    term: 90,
    year: 90,
    allTime: 210,
    neededByNow: 60,
    adjusted: true,
  }),
  row({
    name: "Chapter visits",
    kind: "counter",
    target: null,
    term: 4,
    year: 9,
    allTime: 22,
    neededByNow: null,
    status: "counter",
  }),
];
