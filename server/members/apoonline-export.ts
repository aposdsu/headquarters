// APOonline's member export, the CSV the old national site writes: which of
// its columns the app keeps and how one row reads. Pure, so the import page uses
// it in the browser and the import action on the server.

/** Written in place of any value a member chose to hide: read as empty. */
const HIDDEN = "Hidden";

/**
 * The export's columns the app keeps, by their exact heading, each with the name of
 * what it fills in the app. Full Name repeats the names, and campus addresses
 * aren't brought across.
 */
export const KEPT_COLUMNS = {
  "First Name": "First name",
  "Preferred First Name": "Preferred first name",
  "Middle Name": "Middle name",
  "Last Name": "Last name",
  Suffix: "Suffix",
  "Maiden Name": "Maiden name",
  "National ID Number": "National ID",
  "Chapter ID Number": "Chapter ID number",
  "Login Email": "Email",
  "Contact Email": "Email (when there's no login email)",
  "Phone Number": "Contact phone",
  Birthday: "Birthday",
  "Potential New Member Class": "PNM class",
  "Graduation Class": "Graduation class",
  "Home Address Line 1": "Home address (line 1)",
  "Home Address Line 2": "Home address (line 2)",
  "Home Address City": "Home address (city)",
  "Home Address State": "Home address (state)",
  "Home Address Zip Code": "Home address (ZIP code)",
  "Home Address Country": "Home address (country)",
  "Date Registered": "Registered",
  "Date Last Logged In": "Last signed in to APOonline",
  "Account Type": "Account type",
  Nickname: "Nickname",
} as const;

export type ExportColumn = keyof typeof KEPT_COLUMNS;

const isKept = (heading: string): heading is ExportColumn =>
  Object.hasOwn(KEPT_COLUMNS, heading);

/** The column a file's heading is, when it's one the app keeps. */
export const keptColumn = (heading: string): ExportColumn | null =>
  isKept(heading) ? heading : null;

/** Whether a file's headings are APOonline's member export. */
export const isApoonlineExport = (headings: readonly string[]) =>
  ["Login Email", "Account Type", "Date Registered"].every((h) =>
    headings.includes(h),
  );

/** APOonline's own account: never a member, whatever it's matched to. */
export const NEVER_IMPORTED = "System";

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

/** A date as yyyy-mm-dd, or null when it isn't one. */
export function exportDate(raw: string): string | null {
  // yyyy-mm-dd, m/d/yyyy or "January 4, 2015", each maybe followed by a time.
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(raw);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(raw);
  const written = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})\b/.exec(raw);
  const month = written
    ? MONTHS.indexOf(written[1]!.slice(0, 3).toLowerCase()) + 1
    : 0;
  const [y, m, d] = iso
    ? [iso[1], iso[2], iso[3]]
    : us
      ? [us[3], us[1], us[2]]
      : written && month > 0
        ? [written[3], String(month), written[2]]
        : [];
  if (!y) return null;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d)
    ? date.toISOString().slice(0, 10)
    : null;
}

/** One export row, read: "" for anything empty or hidden. */
export type ExportPerson = {
  firstName: string;
  lastName: string;
  preferredFirstName: string;
  middleName: string;
  phone: string;
  email: string;
  /** As written. */
  pnmClass: string;
  /** The row's Account Type, as written ("" for none). */
  kind: string;
  /** As written; the app reads it with exportDate. */
  birthday: string;
  /** Answers to built-in profile fields as written, by the field's key. */
  answers: Record<string, string>;
};

/** Reads one row from its cells, keyed by the export's headings. */
export function readExportRow(
  cells: Partial<Record<string, string>>,
): ExportPerson {
  const get = (column: ExportColumn) => {
    const value = (cells[column] ?? "").trim();
    return value === HIDDEN ? "" : value;
  };
  const cityLine = [
    get("Home Address City"),
    [get("Home Address State"), get("Home Address Zip Code")]
      .filter(Boolean)
      .join(" "),
  ]
    .filter(Boolean)
    .join(", ");
  return {
    firstName: get("First Name"),
    lastName: get("Last Name"),
    preferredFirstName: get("Preferred First Name"),
    middleName: get("Middle Name"),
    phone: get("Phone Number"),
    // The app keeps one email: the contact email only stands in for a missing one.
    email: get("Login Email") || get("Contact Email"),
    kind: (cells["Account Type"] ?? "").trim(),
    birthday: get("Birthday"),
    pnmClass: get("Potential New Member Class"),
    answers: {
      suffix: get("Suffix"),
      "maiden-name": get("Maiden Name"),
      nickname: get("Nickname"),
      "national-id": get("National ID Number"),
      "chapter-id-number": get("Chapter ID Number"),
      "graduation-class": get("Graduation Class"),
      "home-address": [
        get("Home Address Line 1"),
        get("Home Address Line 2"),
        cityLine,
        get("Home Address Country"),
      ]
        .filter(Boolean)
        .join("\n"),
      "registered-on-apoonline": get("Date Registered"),
      "last-signed-in-apoonline": get("Date Last Logged In"),
    },
  };
}
