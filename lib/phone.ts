// A member's phone has one standard form, +1 (619) 555-0134, used by the
// browser as it's typed and by the server on every save. A number with + and
// another country's code is kept as it was typed.

const EXAMPLE = "+1 (619) 555-0134";
export const PHONE_HELP = `Format: ${EXAMPLE}`;
export const PHONE_REFUSED = `Use 10 digits, like ${EXAMPLE}. Outside the US, start with + and the country code.`;

/** What a phone number may be written with. A "+" only starts it. */
const WRITTEN = /^\(?\s*\+?[\d\s().-]*$/;
const PLUS = /^\(?\s*\+/;
/** Invisible direction marks, which come along when a contact's number is copied. */
const INVISIBLE = /\p{Cf}/gu;
/** E.164 has nothing shorter once the country code is counted. */
const SHORTEST_ABROAD = 7;

const digitsOf = (text: string) => text.replace(/\D/g, "");

/** A typed or imported number in the form it's saved in, or null if it can't be one. */
export function readPhone(input: string): string | null {
  const text = input.replace(INVISIBLE, "").trim();
  if (!WRITTEN.test(text)) return null;
  const digits = digitsOf(text);
  const plus = PLUS.test(text);
  if (plus && !digits.startsWith("1")) {
    return digits.length >= SHORTEST_ABROAD ? text : null;
  }
  // No US area code starts with 1, so a leading 1 is the country code.
  const national = digits.startsWith("1")
    ? digits.slice(1)
    : plus
      ? ""
      : digits;
  // No US area code starts with 0: that's another country's number written
  // without its code.
  return national.length === 10 && !national.startsWith("0")
    ? us(national)
    : null;
}

/** A saved number as it's shown: what can't be read stays as it is. */
export function formatPhone(saved: string): string;
export function formatPhone(saved: string | null): string | null;
export function formatPhone(saved: string | null): string | null {
  return saved === null ? null : (readPhone(saved) ?? saved);
}

/** Where a tap on the number calls. */
export const telHref = (phone: string) =>
  `tel:${formatPhone(phone).replace(/[^\d+]/g, "")}`;

/** Whether digits someone searched, written any way, are part of the number. */
export function phoneMatches(phone: string, search: string): boolean {
  const digits = digitsOf(search);
  return (
    digits.length >= 3 &&
    WRITTEN.test(search.trim()) &&
    digitsOf(phone).includes(digits)
  );
}

/** As much of a US number as there is so far, with no separator left at the end. */
function us(national: string): string {
  const [area, exchange, line] = [
    national.slice(0, 3),
    national.slice(3, 6),
    national.slice(6),
  ];
  return `+1 (${area}${exchange && `) ${exchange}`}${line && `-${line}`}`;
}

/** "+1 (", which the formatting adds itself. */
const PREFIX = 4;

export type Typed = { value: string; caret: number };

/**
 * The field's text and caret after a keystroke, a paste or an autofill, from
 * what the browser left in it and what was there before. A US number is put in
 * the standard form as far as it goes; anything else stays as typed, so
 * nothing is ever dropped.
 */
export function typePhone(
  typed: Typed,
  previous: string,
  inputType = "insertText",
): Typed {
  const value = typed.value.replace(INVISIBLE, "");
  const { caret } = typed;
  const deleting = inputType.startsWith("delete");
  const wasUs = previous.startsWith("+1 (");
  // The "+1 " isn't the person's to delete a piece of: it would turn their
  // area code into another country's.
  if (deleting && wasUs && value.length === previous.length - 1) {
    const at = firstDifference(previous, value);
    if (at < PREFIX - 1) return { value: previous, caret: at };
  }
  if (!WRITTEN.test(value)) return typed;
  let digits = digitsOf(value);
  const plus = PLUS.test(value);
  if (plus && digits && !digits.startsWith("1")) return typed;
  const code = plus || digits.startsWith("1") ? 1 : 0;
  let before = digitsOf(value.slice(0, caret)).length;

  // A bracket, space or dash was deleted: it would only come back, so the
  // digit beside it goes instead.
  if (deleting && value.length < previous.length) {
    if (digits === digitsOf(previous)) {
      const at = inputType.includes("Forward") ? before : before - 1;
      if (at >= code && at < digits.length) {
        digits = digits.slice(0, at) + digits.slice(at + 1);
        if (at < before) before -= 1;
      }
    }
  }

  const national = digits.slice(code);
  if (!national) {
    return deleting && wasUs ? { value: "", caret: 0 } : typed;
  }
  if (national.length > 10 || (!code && national.startsWith("0"))) {
    return typed;
  }
  const formatted = us(national);
  if (caret >= value.length) {
    return { value: formatted, caret: formatted.length };
  }
  const passed = before - code;
  if (passed <= 0) {
    return { value: formatted, caret: caret === 0 ? 0 : PREFIX };
  }
  let at = PREFIX;
  for (let seen = 0; seen < passed && at < formatted.length; at++) {
    if (/\d/.test(formatted[at]!)) seen++;
  }
  return { value: formatted, caret: at };
}

function firstDifference(a: string, b: string): number {
  let i = 0;
  while (i < b.length && a[i] === b[i]) i++;
  return i;
}
