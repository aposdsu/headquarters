// Who "Message" was pressed for on their profile, on the way to this page. Only
// in memory, so opening the address by itself never counts as pressing it.

let chosen: string | null = null;

export const choose = (memberId: string) => void (chosen = memberId);

/** Whether it was pressed for them just now. Once. */
export function wasChosen(memberId: string): boolean {
  const was = chosen === memberId;
  chosen = null;
  return was;
}
