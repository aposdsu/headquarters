import type { Metadata } from "next";
import { TwoStepSignIn } from "./two-step-sign-in";

// The code step of a member's sign-in, after a password or Google. Built once
// at deploy like the sign-in page: the sign-in waiting for its code is in
// Better Auth's cookie, which the step reads from the browser.

export const metadata: Metadata = { title: "Two-step sign-in" };

export default function TwoStepPage() {
  return <TwoStepSignIn />;
}
