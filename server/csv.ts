import Papa from "papaparse";

// A CSV file as a spreadsheet opens it. Every download in HQ is built here, so
// the two protections below apply to all of them.

/**
 * A cell a spreadsheet would run as a formula: it starts with =, @, a tab or
 * a carriage return, or with + or - followed by more than a phone number or
 * a plain number would hold.
 */
const FORMULA = /^[=@\t\r]|^[+-](?![\d ()\-.]*$)/;

/**
 * A cell as it was before `toCsv` guarded it: the quote mark it put in front
 * of something a spreadsheet would run comes off when the file is read back.
 */
export function unguardCell(value: string): string {
  return value.startsWith("'") && FORMULA.test(value.slice(1))
    ? value.slice(1)
    : value;
}

/** What Excel needs to read the file as UTF-8, so accents and emoji survive. */
const BYTE_ORDER_MARK = "\uFEFF";

/**
 * The rows as CSV text, the first row being the headings. A cell that would
 * run as a formula in a spreadsheet gets a quote mark in front of it, so a
 * member's answer can't make an officer's spreadsheet do something.
 */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return (
    BYTE_ORDER_MARK +
    Papa.unparse(rows as string[][], {
      newline: "\r\n",
      escapeFormulae: FORMULA,
    })
  );
}
