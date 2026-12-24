// What a delivery failure notice says about each person. The same kind of
// notice comes for an address that doesn't exist, a full inbox, a spam block, a
// server that was busy too long and the sender's own limit, and one notice can
// say it gave up on one person while it's still trying another. So each
// person's own fields decide (the delivery report standard, RFC 3464), and the
// status code says whose fault it is (RFC 3463).
//
// Every mail system writes its own, and of any size, so there's a limit to how
// much of one is read. The email it returns is never taken for its own words.

/** A piece of an email, as Gmail's API gives it. */
export type Part = {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: Part[];
};

export type Notice = {
  /** In lower case: mail to them can never arrive. */
  badAddresses: string[];
  /** The status codes of the people it gave up on for any other reason. */
  otherReasons: string[];
  /** False when it holds no reason at all that HQ can read. */
  understood: boolean;
  /**
   * In lower case: who it gave up on for a reason other than their address.
   * Empty when it can't be told who. A notice that's only words says it gave
   * up in its subject.
   */
  notDelivered: string[];
};

/** As much of a report, or of a notice's own text, as is read. Most take a few KB. */
export const LONGEST_REPORT = 100_000;
const DEEPEST = 10;
const MOST_PARTS = 200;
/** HQ sends each person an email of their own, so a notice names one or a few. */
const MOST_PEOPLE = 50;

const DELIVERY_REPORT = "message/delivery-status";
/** The email that failed, which can hold anything. */
const RETURNED = new Set(["message/rfc822", "text/rfc822-headers"]);

const typeOf = (part: Part) => part.mimeType?.toLowerCase() ?? "";

/** The notice's own parts, each before what's in it, without the email it returns. */
function ownParts(message: Part): Part[] {
  const found: Part[] = [];
  const add = (part: Part, depth: number) => {
    if (RETURNED.has(typeOf(part)) || depth > DEEPEST) return;
    if (found.length >= MOST_PARTS) return;
    found.push(part);
    for (const inside of part.parts ?? []) {
      if (found.length >= MOST_PARTS) return;
      add(inside, depth + 1);
    }
  };
  add(message, 0);
  return found;
}

/** Every part that holds a delivery report, for text Gmail keeps apart from the message. */
export const reportParts = (message: Part): Part[] =>
  ownParts(message).filter((part) => typeOf(part) === DELIVERY_REPORT);

/** Which addresses the notice says are no good, and why the others failed. */
export function readNotice(message: Part): Notice {
  const reports = reportParts(message).map(fieldText).join("\n\n");
  const text = shownText(message);
  // Some mail systems write the same fields in the notice's own text.
  const people = perPerson((reports || text).slice(0, LONGEST_REPORT));
  if (people.length > 0) {
    const failed = people.filter((p) => p.gaveUp);
    return {
      badAddresses: failed
        .filter((p) => isBadAddress(p.code))
        .map((p) => p.address),
      otherReasons: failed.flatMap((p) =>
        p.code !== null && !isBadAddress(p.code) ? [p.code] : [],
      ),
      understood: people.some((p) => p.code !== null),
      notDelivered: failed.some((p) => isBadAddress(p.code))
        ? []
        : failed.map((p) => p.address),
    };
  }
  // No fields: the notice names someone, and its text quotes the other server.
  // With several people it can't be told whose answer that is.
  const listed = header(message, "X-Failed-Recipients")?.slice(
    0,
    LONGEST_REPORT,
  );
  const named = [
    ...new Set(
      (
        listed?.match(ADDRESS) ??
        [...text.matchAll(NOT_DELIVERED_TO)].map((m) => m[1]!)
      ).map(tidy),
    ),
  ];
  const saysFailure = /\(failure\)\s*$/i.test(header(message, "Subject") ?? "");
  const gaveUpOn = saysFailure && named.length === 1 ? named : [];
  const codes = answers(text);
  const other = codes.find((code) => !isBadAddress(code));
  if (other !== undefined) {
    return {
      badAddresses: [],
      otherReasons: [other],
      understood: true,
      notDelivered: gaveUpOn,
    };
  }
  const isClear = named.length === 1 && codes.length > 0;
  return {
    badAddresses: isClear ? named : [],
    otherReasons: [],
    understood: isClear,
    notDelivered: isClear ? [] : gaveUpOn,
  };
}

/** The Message-ID of the email a notice returns, without its angle brackets. */
export function returnedMessageId(message: Part): string | null {
  const returned = ownParts(message)
    .flatMap((part) => part.parts ?? [])
    .find((part) => RETURNED.has(typeOf(part)));
  if (!returned) return null;
  const [headers] = ownText(returned).split(/\r?\n\r?\n/, 1);
  const id =
    header(returned.parts?.[0] ?? {}, "Message-ID") ??
    header(returned, "Message-ID") ??
    /^Message-ID[ \t]*:\s*(.*)$/im.exec(headers ?? "")?.[1];
  return (
    /^\s*<([\w.+=-]{1,200}@[\w.-]{1,200})>\s*$/.exec(id ?? "")?.[1] ?? null
  );
}

type Person = {
  address: string;
  /** It gave up on them, where "delayed" is still trying. */
  gaveUp: boolean;
  /** The status code, such as "5.1.1". */
  code: string | null;
};

/** Each person's fields: blocks of "Name: value" lines with an empty line between. */
function perPerson(text: string): Person[] {
  const people = text
    .replace(/\r\n/g, "\n")
    .split(/\n[ \t]*\n/)
    .flatMap((block) => {
      const fields = new Map<string, string>();
      // A line that starts with a space carries on the one before it.
      for (const line of block.replace(/\n[ \t]+/g, " ").split("\n")) {
        const field = /^\s*([\w-]+)\s*:\s*(.*)$/.exec(line);
        if (field) fields.set(field[1]!.toLowerCase(), field[2]!.trim());
      }
      // The kind of address comes first: "rfc822; pat@example.org".
      const address = /^(?:rfc822|utf-8)\s*;\s*(.+)$/i
        .exec(fields.get("final-recipient") ?? "")?.[1]
        ?.match(ADDRESS)?.[0];
      if (!address) return [];
      const status =
        /^([245]\.\d{1,3}\.\d{1,3})\b/.exec(fields.get("status") ?? "")?.[1] ??
        null;
      // "5.0.0" says only that it failed for good; what the other server
      // answered can say more.
      const answered =
        status === null || status === "5.0.0"
          ? answers(fields.get("diagnostic-code") ?? "")[0]
          : undefined;
      return [
        {
          address: tidy(address),
          gaveUp: fields.get("action")?.toLowerCase() === "failed",
          code: answered ?? status,
        },
      ];
    });
  return people.slice(0, MOST_PEOPLE);
}

/**
 * The codes that say nobody will ever get mail there: no such mailbox (1), no
 * such domain (2), not an address at all (3), moved with no new address (6),
 * and a domain that takes no mail (10). The others about an address say too
 * little, or are about the sender's.
 */
const BAD_ADDRESS = new Set(["5.1.1", "5.1.2", "5.1.3", "5.1.6", "5.1.10"]);
const isBadAddress = (code: string | null) =>
  code !== null && BAD_ADDRESS.has(code);

// As long as an address can be.
const ADDRESS = /[^\s<>,;"'@]{1,64}@[^\s<>,;"'@]{1,255}/g;
const NOT_DELIVERED_TO =
  /delivered to\s{0,10}<?([^\s<>,;"'@]{1,64}@[^\s<>,;"'@]{1,255})/gi;
/** The other server's answer: "550 5.1.1 no such user", or "550-5.1.1". */
const ANSWERED =
  /\b(?:4\d\d[ -]#?(4\.\d{1,3}\.\d{1,3})|5\d\d[ -]#?(5\.\d{1,3}\.\d{1,3}))\b/g;

/** The status codes in it. A "450" beside a "5.1.1" contradicts itself, so it counts for nothing. */
const answers = (text: string) =>
  [...text.matchAll(ANSWERED)].map((m) => (m[1] ?? m[2])!);

/** Without the full stop or bracket a sentence puts after it. */
function tidy(address: string): string {
  let end = address.length;
  while (end > 0 && /[.)]/.test(address[end - 1]!)) end--;
  return address.slice(0, end).toLowerCase();
}

function header(part: Part, name: string): string | undefined {
  return part.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())
    ?.value;
}

// Base64 takes four letters for three bytes.
const ownText = (part: Part) =>
  part.body?.data
    ? Buffer.from(
        part.body.data.slice(0, Math.ceil((LONGEST_REPORT * 4) / 3)),
        "base64url",
      ).toString("utf8")
    : "";

/** A report's fields as text, also where they were read as parts with headers. */
const fieldText = (report: Part): string =>
  ownParts(report)
    .map((part) =>
      [
        part === report
          ? ""
          : (part.headers ?? [])
              .slice(0, MOST_PARTS)
              .map((h) => `${h.name}: ${h.value.slice(0, LONGEST_REPORT)}`)
              .join("\n"),
        ownText(part),
      ].join("\n\n"),
    )
    .join("\n\n")
    .slice(0, LONGEST_REPORT);

/** What the notice itself says, without the email it returns. */
const shownText = (message: Part): string =>
  ownParts(message).map(ownText).join("\n\n").slice(0, LONGEST_REPORT);
