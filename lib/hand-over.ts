/** What an incoming holder does before ticking off, in a position with its own account. */
export const stepsFirst = (people: { outgoing: readonly unknown[] }) =>
  people.outgoing.length
    ? "Finish the account steps first."
    : "Get the position account first";
