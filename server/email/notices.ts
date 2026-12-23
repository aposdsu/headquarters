// What a delivery failure notice says about each person. The same kind of
// notice comes for an address that doesn't exist, a full inbox, a spam block, a
// server that was busy too long and the sender's own limit, and one notice can
// say it gave up on one person while it's still trying another. So each
// person's own fields decide (the delivery report standard, RFC 3464), and the
// status code says whose fault it is (RFC 3463).

/** A piece of an email, as Gmail's API gives it. */
export type Part = {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string };
  parts?: Part[];
};

export type Notice = {
  /** In lower case: mail to them can never arrive. */
  badAddresses: string[];
  /** False when it holds no reason at all that HQ can read. */
  understood: boolean;
};

const DELIVERY_REPORT = "message/delivery-status";
/** The email that failed, which can hold anything. */
const RETURNED = new Set(["message/rfc822", "text/rfc822-headers"]);

/** Every part that holds a delivery report, for text Gmail keeps apart from the message. */
export const reportParts = (message: Part): Part[] =>
  message.mimeType?.toLowerCase() === DELIVERY_REPORT
    ? [message]
    : (message.parts ?? []).flatMap(reportParts);

/** Which addresses the notice says are no good. */
export function readNotice(message: Part): Notice {
  const reports = reportParts(message).map(fieldText).join("\n\n");
  // Some mail systems write the same fields in the notice's own text.
  const people = perPerson(reports || shownText(message));
  if (people.length > 0) {
    return {
      badAddresses: people.flatMap((p) =>
        p.gaveUp && isBadAddress(p.code) ? [p.address] : [],
      ),
      understood: people.some((p) => p.code !== null),
    };
  }
  // No fields: the notice names someone, and its text quotes the other server.
  // With several people it can't be told whose answer that is.
  const text = shownText(message);
  const named = [
    ...new Set(
      (
        header(message, "X-Failed-Recipients")?.match(ADDRESS) ??
        [...text.matchAll(NOT_DELIVERED_TO)].map((m) => m[1]!)
      ).map(tidy),
    ),
  ];
  const codes = answers(text);
  return {
    badAddresses:
      named.length === 1 && codes.length > 0 && codes.every(isBadAddress)
        ? named
        : [],
    understood: codes.length > 0,
  };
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
  return text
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
}

// About the sender's address, or an address that was fine.
const NOT_THEIR_ADDRESS = new Set(["5", "7", "8"]);

/** For good (5), and because of the address (5.1): nobody has it, or there's no such domain. */
function isBadAddress(code: string | null): boolean {
  const [kind, about, detail] = (code ?? "").split(".");
  return kind === "5" && about === "1" && !NOT_THEIR_ADDRESS.has(detail!);
}

const ADDRESS = /[^\s<>,;"']+@[^\s<>,;"']+/g;
const NOT_DELIVERED_TO = /delivered to\s*<?([^\s<>,;"']+@[^\s<>,;"']+)/gi;
/** The other server's answer: "550 5.1.1 no such user", or "550-5.1.1". */
const ANSWERED =
  /\b(?:4\d\d[ -]#?(4\.\d{1,3}\.\d{1,3})|5\d\d[ -]#?(5\.\d{1,3}\.\d{1,3}))\b/g;

/** The status codes in it. A "450" beside a "5.1.1" contradicts itself, so it counts for nothing. */
const answers = (text: string) =>
  [...text.matchAll(ANSWERED)].map((m) => (m[1] ?? m[2])!);

const tidy = (address: string) => address.replace(/[.)]+$/, "").toLowerCase();

function header(part: Part, name: string): string | undefined {
  return part.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())
    ?.value;
}

const ownText = (part: Part) =>
  part.body?.data
    ? Buffer.from(part.body.data, "base64url").toString("utf8")
    : "";

/** A report's fields as text, also where they were read as parts with headers. */
function fieldText(part: Part): string {
  return [
    ownText(part),
    ...(part.parts ?? []).map((p) =>
      [
        (p.headers ?? []).map((h) => `${h.name}: ${h.value}`).join("\n"),
        fieldText(p),
      ].join("\n\n"),
    ),
  ].join("\n\n");
}

/** What the notice itself says, without the email it returns. */
function shownText(part: Part): string {
  if (RETURNED.has(part.mimeType?.toLowerCase() ?? "")) return "";
  return [ownText(part), ...(part.parts ?? []).map(shownText)].join("\n\n");
}
