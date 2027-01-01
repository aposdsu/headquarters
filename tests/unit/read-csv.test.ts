import { describe, expect, it } from "vitest";
import {
  accountTypeValues,
  guessMapping,
  hasName,
  mappedRows,
  readCsv,
} from "../../app/(app)/(shell)/members/import/read-csv.ts";
import {
  exportDate,
  isApoonlineExport,
  readExportRow,
} from "../../server/members/apoonline-export.ts";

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

describe("an APOonline export", () => {
  const text =
    "﻿Full Name,First Name,Last Name,Login Email,Contact Email,Campus Address Line 1,Account Type,Date Registered\n" +
    "Ada Lovelace,Ada,Lovelace,Hidden,ada@b.test,1 Campus Row,Alum,2015-01-04\n" +
    "Grace Hopper,Grace,Hopper,grace@b.test,,,Active,2015-01-05\n" +
    "Sys Tem,Sys,Tem,,,,Alum,2015-01-06\n";

  it("is recognised by its headings, with a byte order mark", () => {
    const sheet = sheetOf(text);
    expect(isApoonlineExport(sheet.columns.map((c) => c.name))).toBe(true);
    expect(isApoonlineExport(["Name", "Email"])).toBe(false);
  });

  it("matches the columns HQ keeps to themselves and skips the rest", () => {
    const sheet = sheetOf(text);
    const mapping = guessMapping(sheet, true);
    expect(mapping).toEqual([
      "skip",
      "First Name",
      "Last Name",
      "Login Email",
      "Contact Email",
      "skip",
      "Account Type",
      "Date Registered",
    ]);
    expect(hasName(mapping)).toBe(true);
    expect(accountTypeValues(sheet, mapping)).toEqual(["Alum", "Active"]);
  });

  it("sends the matched cells by heading, never a skipped column, and previews the email HQ keeps", () => {
    const sheet = sheetOf(text);
    const [first] = mappedRows(sheet, guessMapping(sheet, true), true);
    expect(first).toEqual({
      name: "Ada Lovelace",
      email: "ada@b.test",
      apoonline: {
        "First Name": "Ada",
        "Last Name": "Lovelace",
        "Login Email": "Hidden",
        "Contact Email": "ada@b.test",
        "Account Type": "Alum",
        "Date Registered": "2015-01-04",
      },
    });
  });
});

describe("reading an export row", () => {
  it("reads dates written either way, and nothing that isn't a date", () => {
    expect(exportDate("2019-08-27")).toBe("2019-08-27");
    expect(exportDate("8/27/2019 3:04 PM")).toBe("2019-08-27");
    expect(exportDate("02/30/2019")).toBeNull();
    expect(exportDate("Fall 2019")).toBeNull();
  });

  it("reads Hidden as empty and joins the home address", () => {
    const p = readExportRow({
      "First Name": "Hidden",
      Birthday: "3/18/2004",
      "Home Address Line 1": "5 Main St",
      "Home Address City": "San Diego",
      "Home Address State": "CA",
      "Home Address Zip Code": "92182",
      "Home Address Country": "Hidden",
    });
    expect(p.firstName).toBe("");
    expect(exportDate(p.birthday)).toBe("2004-03-18");
    expect(p.answers["home-address"]).toBe("5 Main St\nSan Diego, CA 92182");
  });
});
