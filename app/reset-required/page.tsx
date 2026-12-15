import type { Metadata } from "next";
import { ResetRequired } from "./reset-required";

// Where signing in with a password an officer reset leads. Built once at
// deploy, so it never wakes the database.

export const metadata: Metadata = {
  title: "Set a new password",
  robots: { index: false },
};

export default function ResetRequiredPage() {
  return <ResetRequired />;
}
