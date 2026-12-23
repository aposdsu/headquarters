import { expect, it } from "vitest";
import { goesWithIt } from "@/app/(app)/(shell)/settings/chapter/account-types/goes-with-it.ts";

// The rows under "Delete Honorary?": what was given to it goes too.

it("names up to three roles and switches, and leaves out a row with none", () => {
  expect(
    goesWithIt({
      roles: ["Event organiser", "Service money"],
      switches: ["Blog"],
    }),
  ).toEqual([
    "2 roles: Event organiser, Service money",
    "1 feature switch: Blog",
  ]);
  expect(
    goesWithIt({ roles: ["A", "B", "C", "D", "E"], switches: [] }),
  ).toEqual(["5 roles: A, B, C and 2 more"]);
  expect(goesWithIt({ roles: [], switches: ["Blog", "Dues"] })).toEqual([
    "2 feature switches: Blog, Dues",
  ]);
  expect(goesWithIt(undefined)).toEqual([]);
});
