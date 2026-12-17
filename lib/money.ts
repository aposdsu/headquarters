// Money in HQ is US dollars kept in whole cents. These write cents the one
// way every screen shows them, and read what a member types into a money
// field. Shared by the server and the forms, so both refuse the same input.

export const AMOUNT_EMPTY = "Enter an amount, like 85.00.";
export const AMOUNT_NOT_MONEY = "Enter dollars and cents, like 85.00.";
export const AMOUNT_ZERO = "Enter an amount more than $0.00.";

// A payment or fee above this is a typo, and it keeps sums inside a 32-bit
// integer column.
export const MAX_CENTS = 10_000_000;

const dollars = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "$1,085.00"; money going to the member as "−$40.00", with a true minus. */
export function money(cents: number): string {
  const text = `$${dollars.format(Math.abs(cents) / 100)}`;
  return cents < 0 ? `−${text}` : text;
}

/** "85.00": what a money field shows after the "$". */
export function moneyText(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Cents from what was typed ("85", "85.5", "$1,085.00"), or the error to show
 * under the field. Zero is refused unless `allowZero`.
 */
export function readMoney(
  typed: string,
  { allowZero = false }: { allowZero?: boolean } = {},
): number | { error: string } {
  const text = typed.trim().replace(/^\$/, "").replace(/,/g, "").trim();
  if (!text) return { error: AMOUNT_EMPTY };
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(text);
  if (!match) return { error: AMOUNT_NOT_MONEY };
  const cents =
    Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || 0);
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) {
    return { error: AMOUNT_NOT_MONEY };
  }
  if (cents === 0 && !allowZero) return { error: AMOUNT_ZERO };
  return cents;
}
