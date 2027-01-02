"use client";

import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TotalsGrid } from "../../money/totals";
import { saveTotals } from "../actions";

// Whether the totals column beside a requirement is showing, kept on the
// member's account. The header's button and the tabs share the choice here.

// Outside a page that offers the choice, the totals show.
const Choice = createContext<{ hidden: boolean; toggle: () => void }>({
  hidden: false,
  toggle: () => {},
});

export function TotalsChoice({
  hidden: initiallyHidden,
  children,
}: {
  hidden: boolean;
  children: ReactNode;
}) {
  const [hidden, setHidden] = useState(initiallyHidden);
  const toggle = () => {
    setHidden(!hidden);
    // The page already shows the choice; a failed save only loses it for the
    // next visit.
    saveTotals(hidden ? "shown" : "hidden").catch(() => {});
  };
  return <Choice value={{ hidden, toggle }}>{children}</Choice>;
}

export function useTotalsChoice() {
  return useContext(Choice);
}

/** "Hide totals" / "Show totals", on tablets and desktop. */
export function RequirementTotalsToggle() {
  const { hidden, toggle } = useTotalsChoice();
  return (
    <Button className="max-md:hidden" onClick={toggle}>
      {hidden ? (
        <PanelRightOpen aria-hidden />
      ) : (
        <PanelRightClose aria-hidden />
      )}
      {hidden ? "Show totals" : "Hide totals"}
    </Button>
  );
}

/** A tab with its totals beside it, or alone while they're hidden. */
export function ChosenTotalsGrid(props: {
  boxes: ReactNode;
  children: ReactNode;
}) {
  const { hidden } = useTotalsChoice();
  return <TotalsGrid hidden={hidden} listFirst {...props} />;
}
