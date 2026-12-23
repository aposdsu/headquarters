// What each box on Google's page lets HQ do, in plain words, by the last part
// of the permission's address.
const LETS_HQ: Record<string, string> = {
  "gmail.send": "send email",
  "gmail.readonly": "read bounces",
  "calendar.app.created": "make and change the chapter's calendars",
  "calendar.acls": "share the calendars",
  "calendar.events.readonly": "read calendars shared with the chapter",
  "drive.file": "upload files",
};

/** The short name of a permission: the last part of its address. */
export const permissionName = (scope: string) =>
  scope.slice(scope.lastIndexOf("/") + 1);

/** What these permissions let HQ do: "send email and read bounces". */
export function letsHQ(names: readonly string[]): string {
  const words = names.flatMap((name) => LETS_HQ[name] ?? []);
  return words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
