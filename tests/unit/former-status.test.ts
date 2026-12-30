import { expect, it } from "vitest";
import { calledAlumni } from "../../server/former-status.ts";

it("knows the Alumni status by its singular or plural name, in any case", () => {
  for (const name of [
    "Alumni",
    "alumnus",
    " Alumna ",
    "ALUMNAE",
    "Alum",
    "alums",
  ]) {
    expect(calledAlumni({ name, pluralName: "" }), name).toBe(true);
  }
  expect(calledAlumni({ name: "Graduate", pluralName: "Alumni" })).toBe(true);
  for (const name of ["Active", "Alumni advisor", "Associate", ""]) {
    expect(calledAlumni({ name, pluralName: name }), name).toBe(false);
  }
});
