// Writes a made-up APOonline member export the size of a full chapter, to
// rehearse the import with: invented people, example.com addresses and 555
// phone numbers only. The same file every time, mistakes included.
// Usage: node scripts/made-up-export.ts <file.csv>

import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import Papa from "papaparse";

const HEADINGS = [
  "Full Name",
  "First Name",
  "Preferred First Name",
  "Middle Name",
  "Last Name",
  "Suffix",
  "Maiden Name",
  "National ID Number",
  "Chapter ID Number",
  "Login Email",
  "Contact Email",
  "Phone Number",
  "Birthday",
  "Potential New Member Class",
  "Graduation Class",
  "Home Address Line 1",
  "Home Address Line 2",
  "Home Address City",
  "Home Address State",
  "Home Address Zip Code",
  "Home Address Country",
  "Campus Address Line 1",
  "Campus Address Line 2",
  "Campus Address City",
  "Campus Address State",
  "Campus Address Zip Code",
  "Campus Address Country",
  "Date Registered",
  "Date Last Logged In",
  "Account Type",
  "Nickname",
] as const;

/** One row. `key` says who it is for a test to look up; it is never written. */
type Row = Record<(typeof HEADINGS)[number], string> & { key: string };

const FIRST = [
  "Zoë",
  "José",
  "Anaïs",
  "Siobhán",
  "Mai",
  "Priya",
  "Noah",
  "Grace",
  "Liam",
  "Ximena",
  "Søren",
  "Thảo",
  "Omar",
  "Hannah",
  "Kofi",
  "Mary Ann",
  "Bea",
  "Devon",
  "Iris",
  "Łukasz",
  "Tomás",
  "Renée",
  "Jun",
  "Amara",
  "Wes",
];
const LAST = [
  "Núñez",
  "O'Hara",
  "Nguyễn",
  "Smith-Lowe",
  "de la Cruz",
  "Müller",
  "Okonkwo",
  "Park",
  "García",
  "Van Dyke",
  "Björk",
  "Adeyemi",
  "Tran",
  "Fairweather",
  "Quill",
  "Abernathy",
  "Reyes",
  "Çelik",
  "Whitlock",
  "Sandoval",
  "Ito",
  "Marsh",
  "Delacroix",
  "Bright",
  "Yoon",
  "Castellanos",
  "Finch",
  "Holloway",
];

/** How many people of each Account Type; the last two are ones HQ has no match for. */
export const KINDS = {
  Active: 52,
  "Potential New Member": 12,
  Associate: 5,
  Alum: 540,
  "Leave of Absence": 4,
  "": 2,
} as const;

/** The people the file repeats or gets wrong, by the key the rows carry, for a test to look up. */
export const ODD = {
  /** Two accounts for one person: another ID, no email on the second. */
  secondAccount: { first: "900001", second: "990001" },
  /** Two accounts sharing one address, in another letter case. */
  sharedEmail: { first: "900002", second: "990002" },
  /** One account exported on two rows. */
  repeatedRow: "900003",
  badEmail: "900004",
  missingName: "900005",
  hiddenLoginWithContact: "900006",
  impossibleBirthday: "900007",
  isoBirthday: "900008",
  oldClass: "900620",
  /** Dates written as APOonline writes them: "January 4, 2015". */
  writtenDates: "900011",
  /** A graduation class that is not one of the chapter's terms. */
  oldGraduationClass: "900012",
  spaces: "900009",
  /** Whose last name differs in the later export. */
  renamed: "900010",
  system: "1",
} as const;

const two = (n: number) => String(n).padStart(2, "0");

/**
 * The file's text. `later` is the export taken again afterwards: one person
 * changed their last name and one more has joined.
 */
export function madeUpExport({ later = false } = {}): string {
  const kinds = Object.entries(KINDS).flatMap(([kind, n]) =>
    Array.from({ length: n }, () => kind),
  );
  const rows: Row[] = kinds.map((kind, i) => {
    const n = i + 1;
    // 25 first and 28 last names pair up 700 ways before one repeats.
    const first = FIRST[i % FIRST.length]!;
    const last = LAST[i % LAST.length]!;
    const alum = kind === "Alum";
    const address = `member${n}@example.com`;
    // Most members hide their login email; some of them show a contact one.
    const login = n % 7 === 0 ? address : n % 11 === 0 ? "" : "Hidden";
    const contact = n % 3 === 0 ? address : n % 2 === 0 ? "Hidden" : "";
    const joined = alum ? 1990 + (n % 34) : 2023 + (n % 4);
    return {
      key: String(900000 + n),
      "Full Name": `${first} ${last}`,
      "First Name": first,
      "Preferred First Name": n % 9 === 0 ? "Ace" : "",
      "Middle Name": n % 5 === 0 ? "Lee" : "",
      "Last Name": last,
      Suffix: n % 97 === 0 ? "Jr." : "",
      "Maiden Name": n % 41 === 0 ? "Hidden" : "",
      "National ID Number": n % 4 === 0 ? "" : String(500000 + n),
      "Chapter ID Number": n % 6 === 0 ? "" : String(1000 + n),
      "Login Email": login,
      "Contact Email": contact,
      "Phone Number":
        n % 4 === 0 ? "Hidden" : `(619) 555-${String(n).padStart(4, "0")}`,
      Birthday:
        n % 8 === 0
          ? "Hidden"
          : `${1 + (n % 12)}/${1 + (n % 28)}/${joined - 19}`,
      "Potential New Member Class": `${n % 2 ? "Fall" : "Spring"} ${joined}`,
      "Graduation Class": n % 5 === 0 ? "Spring 2027" : "",
      "Home Address Line 1": n % 3 === 0 ? `${n} Made-up St, Apt "B"` : "",
      "Home Address Line 2": "",
      "Home Address City": n % 3 === 0 ? "San Diego" : "",
      "Home Address State": n % 3 === 0 ? "CA" : "",
      "Home Address Zip Code": n % 3 === 0 ? "92182" : "",
      "Home Address Country": "",
      "Campus Address Line 1": n % 10 === 0 ? "1 Dorm Way" : "",
      "Campus Address Line 2": "",
      "Campus Address City": "",
      "Campus Address State": "",
      "Campus Address Zip Code": "",
      "Campus Address Country": "",
      "Date Registered": `${joined}-${two(1 + (n % 12))}-${two(1 + (n % 28))} 09:30:00`,
      "Date Last Logged In":
        n % 6 === 0 ? "" : `12/${1 + (n % 9)}/2026 8:15:00 PM`,
      "Account Type": kind,
      Nickname: n % 13 === 0 ? "=Ace" : "",
    };
  });

  const by = (id: string) => rows.find((r) => r.key === id)!;
  const set = (id: string, cells: Partial<Row>) => Object.assign(by(id), cells);

  set(ODD.secondAccount.first, {
    "Login Email": "member1@example.com",
  });
  set(ODD.sharedEmail.first, { "Login Email": "member2@example.com" });
  set(ODD.repeatedRow, { "Login Email": "member3@example.com" });
  set(ODD.badEmail, { "Login Email": "member4@example", "Contact Email": "" });
  set(ODD.missingName, { "Last Name": "", "Full Name": "Mai" });
  set(ODD.hiddenLoginWithContact, {
    "Login Email": "Hidden",
    "Contact Email": "member6@example.com",
  });
  set(ODD.impossibleBirthday, { Birthday: "2/30/2004" });
  set(ODD.isoBirthday, { Birthday: "2004-02-29" });
  set(ODD.spaces, {
    "First Name": "  Liam ",
    "Last Name": " García  ",
    "Login Email": " member9@example.com ",
  });
  set(ODD.writtenDates, {
    "Date Registered": "January 4, 2015",
    "Date Last Logged In": "December 9, 2026",
    Birthday: "March 3, 2004",
  });
  set(ODD.oldGraduationClass, { "Graduation Class": "Fall 1987" });
  if (later) set(ODD.renamed, { "Last Name": "Newlywed" });

  rows.splice(60, 0, {
    ...by(ODD.secondAccount.first),
    key: ODD.secondAccount.second,
    "Login Email": "Hidden",
    "Contact Email": "",
  });
  rows.splice(61, 0, {
    ...by(ODD.sharedEmail.first),
    key: ODD.sharedEmail.second,
    "Login Email": "Member2@Example.com",
  });
  rows.splice(62, 0, { ...by(ODD.repeatedRow) });
  const empty = Object.fromEntries(HEADINGS.map((h) => [h, ""])) as Row;
  rows.unshift({
    ...empty,
    key: ODD.system,
    "First Name": "System",
    "Last Name": "Account",
    "Account Type": "System",
  });
  if (later) {
    rows.push({
      ...empty,
      key: "990100",
      "First Name": "Nell",
      "Last Name": "Newcomer",
      "Login Email": "newcomer@example.com",
      "Account Type": "Potential New Member",
    });
  }

  const cells = rows.map((r) => HEADINGS.map((h) => r[h]));
  // Blank rows, as a spreadsheet leaves them: with commas, and with spaces.
  cells.splice(
    100,
    0,
    HEADINGS.map(() => ""),
    HEADINGS.map(() => "  "),
  );
  // A byte-order mark first, as APOonline writes it.
  return `\uFEFF${Papa.unparse([[...HEADINGS], ...cells], { newline: "\r\n" })}\r\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const file = process.argv[2];
  if (!file) {
    console.error(
      "Say where to write it: node scripts/made-up-export.ts <file.csv>",
    );
    process.exit(1);
  }
  writeFileSync(file, madeUpExport());
  console.log(`Wrote a made-up export to ${file}.`);
}
