"use client";

import { useState } from "react";
import { AdjustedMarker } from "@/components/adjusted-marker";
import { ColorField } from "@/components/color-field";
import { DurationField } from "@/components/duration-field";
import { RequirementLabel } from "@/components/requirement-label";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SWATCH_ORDER, COLOR_NAMES } from "@/lib/requirement-colors";

// Examples for the requirement parts: the filled requirement label in each color, the
// Color field, the duration field (reading, empty and error) and the
// "Adjusted" marker after a requirement's name.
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
