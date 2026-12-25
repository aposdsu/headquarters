// How a system admin is named on screen. They give a first and last name at
// setup, or once after signing in; until then they show by their email.

export type SystemAdminNameParts = {
  firstName: string | null;
  lastName: string | null;
  email: string;
};

/** The first and last name, or the email while they haven't given one. */
export function systemAdminName(a: SystemAdminNameParts): string {
  const name = `${a.firstName?.trim() ?? ""} ${a.lastName?.trim() ?? ""}`;
  return name.trim() || a.email;
}

/** Whether they've given their name yet. */
export function hasName(a: Pick<SystemAdminNameParts, "firstName">): boolean {
  return Boolean(a.firstName?.trim());
}

/** Their initials, or the email's first letter while they have no name. */
export function systemAdminInitials(a: SystemAdminNameParts): string {
  const first = [...(a.firstName?.trim() ?? "")][0] ?? "";
  const last = [...(a.lastName?.trim() ?? "")][0] ?? "";
  return (first + last || ([...a.email][0] ?? "")).toLocaleUpperCase();
}

/**
 * A change's maker, as history and "Added by" lines show it: "Morgan Ellis,
 * system admin". One recorded before system admins had names reads "System
 * admin", as it did then.
 */
export function bySystemAdmin(recorded: string | null): string {
  return recorded ? `${recorded}, system admin` : "System admin";
}
