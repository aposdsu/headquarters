/** "Maya Chen and Ethan Nguyen"; over three, "A, B, C and 27 more". */
export function listed(names: string[]) {
  if (names.length < 2) return names.join("");
  if (names.length > 3) {
    return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  }
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
