// What a setting says while its feature isn't switched on yet. Members and
// officers can't switch anything on themselves, so it never sends them to a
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
