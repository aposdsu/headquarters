import { redirect } from "next/navigation";

// Admins moved to Roles given.
export default function AdminsMoved() {
  redirect("/roles?tab=admins");
}
