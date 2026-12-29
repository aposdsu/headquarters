import Papa from "papaparse";
import {
  keptColumn,
  readExportRow,
  type ExportColumn,
} from "@/server/members/apoonline-export";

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
export function readCsv(text: string, most = MAX_PEOPLE): ReadResult {
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: "greedy" });
  // A file with one column has no delimiter to find; that's fine.
  if (parsed.errors.some((e) => e.type !== "Delimiter")) {
    return {
      error: "The app couldn't read this file. Save it as a CSV and try again.",
    };
  }
  const [head, ...rows] = parsed.data;
  if (!head || rows.length === 0) {
    return { error: "This file has no people in it. Choose another one." };
  }
  if (rows.length > most) {
    return {
      error: `This file has more than ${most.toLocaleString("en-US")} people. Split it and import each part.`,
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

/**
 * A CSV file's text. Excel's plain "CSV" choice on Windows writes the Windows
 * character set, not UTF-8, and reading that as UTF-8 would spoil every accent.
 */
export function decodeCsv(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Reads the chosen file, or says why it can't be used. */
export async function readFile(
  file: File,
  most = MAX_PEOPLE,
): Promise<ReadResult> {
  if (!isCsv(file)) {
    return { error: "The app can't use this kind of file. Choose a CSV." };
  }
  if (file.size > MAX_BYTES) {
    return { error: "This file is over 5 MB. Choose a smaller one." };
  }
  return readCsv(decodeCsv(await file.arrayBuffer()), most);
}

/** HQ's field for a column; for an APOonline export, the export's heading. */
export type Field = "name" | "first" | "last" | "email" | "skip" | ExportColumn;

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

/**
 * A guess for each column, each field used by one column only. An APOonline
 * export's columns are recognised by their headings.
 */
export function guessMapping(sheet: Sheet, apoonline = false): Field[] {
  const used = new Set<Field>();
  return sheet.columns.map((c) => {
    const field = apoonline
      ? (keptColumn(c.name) ?? "skip")
      : guessField(c.name);
    if (field === "skip" || used.has(field)) return "skip";
    used.add(field);
    return field;
  });
}

/** Whether the matched columns give every person a name. */
export const hasName = (mapping: readonly Field[]) =>
  mapping.includes("name") ||
  (mapping.includes("first") && mapping.includes("last")) ||
  (mapping.includes("First Name") && mapping.includes("Last Name"));

/**
 * The name and email cells of every person, from the matched columns. For an
 * APOonline export, also the export's cells by heading, which HQ reads; the
 * name and email are then only for the preview.
 */
export function mappedRows(
  sheet: Sheet,
  mapping: readonly Field[],
  apoonline = false,
): { name: string; email: string; apoonline?: Record<string, string> }[] {
  if (apoonline) {
    return sheet.records.map((row) => {
      const cells = Object.fromEntries(
        mapping.flatMap((field, i) =>
          field === "skip" ? [] : [[field, row[i] ?? ""]],
        ),
      );
      const p = readExportRow(cells);
      return {
        name: `${p.firstName} ${p.lastName}`.trim(),
        email: p.email,
        apoonline: cells,
      };
    });
  }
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

/**
 * The Account Type values in an APOonline export, in the order the file first
 * has them ("" for a blank one), from the column matched to Account Type.
 */
export function accountTypeValues(
  sheet: Sheet,
  mapping: readonly Field[],
): string[] {
  const at = mapping.indexOf("Account Type");
  if (at < 0) return [];
  return [...new Set(sheet.records.map((r) => (r[at] ?? "").trim()))];
}
