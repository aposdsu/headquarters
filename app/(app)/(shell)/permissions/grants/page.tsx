import { redirect } from "next/navigation";

// Grants moved to Roles given.
export default function GrantsMoved() {
  redirect("/roles");
}
