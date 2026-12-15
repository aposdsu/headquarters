import { describe, expect, it } from "vitest";
import {
  guessMapping,
  hasName,
  mappedRows,
  readCsv,
} from "../../app/(app)/(shell)/members/import/read-csv.ts";

function sheetOf(text: string) {
  const read = readCsv(text);
  if ("error" in read) throw new Error(read.error);
  return read.sheet;
}

describe("reading an imported CSV", () => {
  it("names the columns from the first row and keeps a few sample values", () => {
    const sheet = sheetOf("Name,Email\r\nAda Lovelace,ada@example.test\r\n");
    expect(sheet.columns).toEqual([
      { name: "Name", samples: ["Ada Lovelace"] },
      { name: "Email", samples: ["ada@example.test"] },
    ]);
  });

  it("reads quoted cells, a leading byte order mark and short rows", () => {
    const sheet = sheetOf('\uFEFFName,Email\n"Lovelace, Ada",\nGrace Hopper\n');
    expect(sheet.records).toEqual([
      ["Lovelace, Ada", ""],
      ["Grace Hopper", ""],
    ]);
  });

  it("refuses an empty file, a header with no people and too many people", () => {
    for (const text of ["", "Name,Email\n"]) {
      expect("error" in readCsv(text)).toBe(true);
    }
    const many = "Name\n" + "Ada Lovelace\n".repeat(1001);
    expect("error" in readCsv(many)).toBe(true);
    expect("error" in readCsv("Name\n" + "Ada Lovelace\n".repeat(1000))).toBe(
      false,
    );
  });
});

describe("matching columns", () => {
  it("guesses name and email columns once each, and skips the rest", () => {
    const sheet = sheetOf(
      "Full name,E-mail,Email address,Phone\nA B,a@b.test,,1\n",
    );
    expect(guessMapping(sheet)).toEqual(["name", "email", "skip", "skip"]);
  });

  it("builds the name from first and last name columns", () => {
    const sheet = sheetOf(
      "First Name,Last Name,Email\nAda,Lovelace,a@b.test\n",
    );
    const mapping = guessMapping(sheet);
    expect(hasName(mapping)).toBe(true);
    expect(mappedRows(sheet, mapping)).toEqual([
      { name: "Ada Lovelace", email: "a@b.test" },
    ]);
  });

  it("has no name until one is matched", () => {
    expect(hasName(["email", "skip"])).toBe(false);
    expect(hasName(["first", "email"])).toBe(false);
  });
});
