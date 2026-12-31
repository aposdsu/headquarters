import { redirect } from "next/navigation";

// Admins moved to Role assignments.
export default function AdminsMoved() {
  redirect("/roles?tab=admins");
}
