// The tests add, change and delete whatever they need in the database they're
// given: accounts, settings, feature switches, sometimes a whole table. The
// Playwright and Vitest configs call this before anything starts, so a run
// never reaches the shared development database, or the live one, because its
// address was still set in the terminal.

const THIS_COMPUTER = ["localhost", "127.0.0.1", "[::1]", "::1"];

const isLocal = (address: string) => {
  try {
    const url = new URL(address);
    // A "host" parameter wins over the address's own host when connecting.
    const hosts = [url.hostname, ...url.searchParams.getAll("host")];
    return hosts.every((host) => THIS_COMPUTER.includes(host));
  } catch {
    // Not passed on: the parser's error quotes the address.
    return false;
  }
};

/** Stops a test run whose database is on another computer. */
export function requireLocalDatabase(
  env: Record<string, string | undefined> = process.env,
) {
  for (const name of ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]) {
    const address = env[name];
    if (!address || isLocal(address)) continue;
    // Never the address itself, which holds a password.
    throw new Error(
      `${name} is a database on another computer, and the tests change and delete what's in it. ` +
        "Nothing has run. For the end-to-end tests, use pnpm e2e:local <spec>, which starts a throwaway database. " +
        `For anything else, clear ${name} in this terminal.`,
    );
  }
}
