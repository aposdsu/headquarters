// The addresses in a message's words. The screens make links of them and the
// service finds the one a card is for, so both look in the same way.

// A link is always a whole word: it starts at the beginning, or after an ordinary
// space, an opening bracket or a quote, and ends before one that closes, or before
// punctuation. Anything else beside an address could be part of a longer one:
// a letter of another alphabet, a hyphen or dot that isn't the usual one, or a
// space too thin to see. `\s` takes those spaces too, so they're named here.
const SPACE = String.raw` \t\n\r\u00a0\u3000`;
export const STARTS = String.raw`(?<=^|[${SPACE}(<\["'“‘«])`;
export const ENDS = String.raw`(?=$|[${SPACE}.,!?;:)>\]"'”’»…])(?!\.[^${SPACE})>\]"'”’».…])`;
// Characters that show nothing, or turn the text around them.
const UNSEEN = String.raw`\p{Cf}\p{Default_Ignorable_Code_Point}`;
const HOST = String.raw`(?:[A-Za-z0-9-]+\.)+`;
const EMAIL = String.raw`${STARTS}[\w.+-]+@${HOST}[A-Za-z]{2,}${ENDS}`;
// US numbers written with spaces, dots, dashes or parentheses. A run of digits
// alone could be anything.
const PHONE = String.raw`${STARTS}(?:\+?1[ .-]?)?(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}${ENDS}`;
// With https://, any address; without, only endings nobody types by accident.
const SITE = String.raw`(?:[Hh]ttps?:\/\/${HOST}[A-Za-z]{2,}|${HOST}(?:gov|org|com|edu|net|us|be))(?::\d+)?`;
const REST = String.raw`[^\s<${UNSEEN}]*[^\s<${UNSEEN}.,!?;:)'"’”]`;
const PATH = String.raw`(?:\/(?:${REST})?|[?#]${REST})`;
const WEB = String.raw`${STARTS}${SITE}(?:${PATH}|${ENDS})`;
// No "i": with "u" it also takes letters that only look like a to z.
const ADDRESSES = new RegExp(`(${EMAIL})|(${PHONE})|(${WEB})`, "gu");

export type FoundAddress = {
  /** Where it starts in the text, and how it's written there. */
  at: number;
  words: string;
  kind: "email" | "phone" | "web";
  href: string;
};

/** Every address in a text, in order. */
export function addressesIn(text: string): FoundAddress[] {
  return [...text.matchAll(ADDRESSES)].map(
    ({ 0: words, 1: email, 2: phone, index: at }) =>
      email
        ? { at, words, kind: "email", href: `mailto:${words}` }
        : phone
          ? {
              at,
              words,
              kind: "phone",
              href: `tel:${words.replace(/[^\d+]/g, "")}`,
            }
          : {
              at,
              words,
              kind: "web",
              href: /^https?:/i.test(words) ? words : `https://${words}`,
            },
  );
}

/** The websites a text leads to, in order. The first is the one a card is for. */
export const websitesIn = (text: string): string[] =>
  addressesIn(text)
    .filter((one) => one.kind === "web")
    .map((one) => one.href);

/** Whether a text is this website's address and nothing else, so its card says it all. */
export function isOnly(text: string, address: string): boolean {
  const [first] = addressesIn(text.trim());
  return first?.href === address && first.words === text.trim();
}
