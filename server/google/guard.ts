import type { Database } from "../db/index.ts";
import { isOn } from "../features/check.ts";
import { can, type Access } from "../permissions/check.ts";

/**
 * Whether this member may use HQ's Google connection: they hold "Manage HQ's
 * Google connection" (admins do) and chapter setup, whose Settings group it
 * is, is on for them. Every part of the connection checks this itself, since
 * the sign-in's return address isn't a page the proxy gates.
 */
export async function mayManageGoogle(
  db: Database,
  access: Access | null,
): Promise<boolean> {
  return (
    access !== null &&
    can(access, "manage-hqs-google-connection") &&
    (await isOn(db, "chapter-setup", access))
  );
}
