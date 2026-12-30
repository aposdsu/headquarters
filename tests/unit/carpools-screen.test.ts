import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Carpools } from "@/app/(app)/(shell)/events/[id]/carpools/carpools.tsx";

// What the Carpools page offers once the event is cancelled or closed.

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/(app)/(shell)/events/[id]/carpools/actions", () => ({}));

const WHY = "This event is closed, so its carpools can't be changed.";
const person = (id: string) => ({
  id,
  name: `Person ${id}`,
  initials: "P",
  photo: null,
});
const car = {
  driver: person("driver"),
  seats: 3,
  seatsLeft: 2,
  leavingFrom: null,
  leavingAt: null,
  leaving: null,
  riders: [person("rider")],
};

const draw = (over: Partial<ComponentProps<typeof Carpools>>) =>
  renderToStaticMarkup(
    createElement(Carpools, {
      eventId: "e1",
      viewer: "someone",
      signedUp: true,
      canOffer: false,
      over: null,
      droppedBy: null,
      cars: [car],
      ...over,
    }),
  ).replaceAll("&#x27;", "'");

const BUTTONS = {
  driver: "Options for your car",
  rider: "Leave car",
  someone: "Take a seat",
};

it.each(Object.entries(BUTTONS))(
  "shows the %s their button only while the carpools can change",
  (viewer, button) => {
    expect(draw({ viewer })).toContain(button);
    const over = draw({ viewer, over: WHY });
    expect(over).toContain(WHY);
    expect(over).toContain("Person driver's car");
    expect(over).not.toContain("<button");
  },
);

it("asks nobody to drive, sign up or take another seat", () => {
  expect(draw({ cars: [], canOffer: true })).toContain("Offer to drive");
  const none = draw({ cars: [], over: WHY });
  expect(none).toContain(WHY);
  expect(none).toContain("No one offered to drive");
  expect(none).not.toContain("Offer to drive");

  expect(draw({ signedUp: false, over: WHY })).not.toContain("Sign up");
  expect(draw({ droppedBy: "Person X", over: WHY })).not.toContain(
    "Take another one",
  );
});
