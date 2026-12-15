// What a setting says while its feature isn't switched on yet. Only HQ's
// developers turn switches on, so it never sends a member or officer to a
// screen they can't use.

/** "Two-step sign-in for members isn't switched on yet. HQ's developers turn it on once it's ready." */
export function waitsForSwitchText(what: string): string {
  return `${what} isn't switched on yet. HQ's developers turn it on once it's ready.`;
}

export function WaitsForSwitch({ what }: { what: string }) {
  return (
    <p
      data-testid="waits-for-switch"
      className="text-sm leading-5 text-fg-muted"
    >
      {waitsForSwitchText(what)}
    </p>
  );
}
