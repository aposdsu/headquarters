import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requestVisit } from "@/server/system-page-access";
import { YourNameForm } from "./your-name-form";

// Asked once, after signing in, of a system admin who has no name yet: one
// added before names were asked, or one the recovery command made.

export const metadata: Metadata = { title: "What's your name?" };

export const instant = false;

export default async function YourNamePage() {
  const visit = await requestVisit();
  if (visit.status !== "ready") redirect("/system/sign-in");
  if (visit.named) redirect("/system");
  return <YourNameForm />;
}
