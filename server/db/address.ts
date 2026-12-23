/** The modes pg treats as `verify-full` today, and the next major version won't. */
const WEAKER = ["prefer", "require", "verify-ca"];

/**
 * A database's address for pg, asking by name for what pg does with it: check
 * the server's certificate and that it's for this server. Neon's addresses say
 * `sslmode=require`. pg 8 checks both for that anyway and warns; from pg 9 it
 * would encrypt without checking who answers, as Postgres's own tools do. An
 * address with no `sslmode`, such as a database on this computer, or one that
 * asks for Postgres's own meaning, stays as it is.
 */
export function verifiedAddress(address: string): string {
  if (/[?&]uselibpqcompat=true(&|$)/.test(address)) return address;
  return address.replace(
    /([?&]sslmode=)([^&]*)/,
    (whole, key: string, mode: string) =>
      WEAKER.includes(mode) ? `${key}verify-full` : whole,
  );
}
