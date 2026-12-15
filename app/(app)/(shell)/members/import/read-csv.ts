import Papa from "papaparse";

// Reading an imported file, in the browser: the file never goes to HQ, only
// the cells the officer matched. Placeholder copy in the messages, not yet
// worded by the designer.

/** The most people one import takes (the same limit the server enforces). */
export const MAX_PEOPLE = 1000;

/** A bigger file than any chapter's roster; refused before it's read. */
const MAX_BYTES = 5 * 1024 * 1024;

export type Sheet = {
  columns: { name: string; samples: string[] }[];
  /** One list of cells per person, a cell for every column. */
  records: string[][];
};

export type ReadResult = { sheet: Sheet } | { error: string };

export function isCsv(file: { name: string; type: string }): boolean {
  return (
    file.name.toLowerCase().endsWith(".csv") ||
    file.type === "text/csv" ||
    file.type === "application/csv"
  );
}

/** Reads a CSV file's text: the first row names the columns. */
export function readCsv(text: string): ReadResult {
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: "greedy" });
  // A file with one column has no delimiter to find; that's fine.
  if (parsed.errors.some((e) => e.type !== "Delimiter")) {
    return {
      error: "HQ couldn't read this file. Save it as a CSV and try again.",
    };
  }
  const [head, ...rows] = parsed.data;
  if (!head || rows.length === 0) {
    return { error: "This file has no people in it. Choose another one." };
  }
  if (rows.length > MAX_PEOPLE) {
    return {
      error: `This file has more than ${MAX_PEOPLE.toLocaleString("en-US")} people. Split it and import each part.`,
    };
  }
  const records = rows.map((row) => head.map((_, i) => (row[i] ?? "").trim()));
  return {
    sheet: {
      columns: head.map((name, i) => ({
        name: name.trim() || `Column ${i + 1}`,
        samples: records
          .map((r) => r[i])
          .filter(Boolean)
          .slice(0, 3),
      })),
      records,
    },
  };
}

/** Reads the chosen file, or says why it can't be used. */
export async function readFile(file: File): Promise<ReadResult> {
  if (!isCsv(file)) {
    return { error: "HQ can't use this kind of file. Choose a CSV." };
  }
  if (file.size > MAX_BYTES) {
    return { error: "This file is over 5 MB. Choose a smaller one." };
  }
  return readCsv(await file.text());
}

export type Field = "name" | "first" | "last" | "email" | "skip";

/** The field a column's heading most likely means. */
export function guessField(heading: string): Field {
  const h = heading
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim();
  if (/\be ?mail\b/.test(h)) return "email";
  if (h === "first name" || h === "first") return "first";
  if (h === "last name" || h === "last" || h === "surname") return "last";
  if (h === "name" || h === "full name") return "name";
  return "skip";
}

/** A guess for each column, each field used by one column only. */
export function guessMapping(sheet: Sheet): Field[] {
  const used = new Set<Field>();
  return sheet.columns.map((c) => {
    const field = guessField(c.name);
    if (field === "skip" || used.has(field)) return "skip";
    used.add(field);
    return field;
  });
}

/** Whether the matched columns give every person a name. */
export const hasName = (mapping: readonly Field[]) =>
  mapping.includes("name") ||
  (mapping.includes("first") && mapping.includes("last"));

/** The name and email cells of every person, from the matched columns. */
export function mappedRows(
  sheet: Sheet,
  mapping: readonly Field[],
): { name: string; email: string }[] {
  const at = (field: Field) => mapping.indexOf(field);
  const cell = (row: string[], field: Field) =>
    at(field) < 0 ? "" : (row[at(field)] ?? "");
  return sheet.records.map((row) => ({
    name:
      at("name") >= 0
        ? cell(row, "name")
        : `${cell(row, "first")} ${cell(row, "last")}`.trim(),
    email: cell(row, "email"),
  }));
}
