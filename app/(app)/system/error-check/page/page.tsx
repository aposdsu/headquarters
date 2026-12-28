import { requireSystemPage } from "@/server/system-page-access";

// Fails on purpose while it renders on the server.
export const instant = false;
export default async function ThrowingPage() {
  await requireSystemPage();
  throw new Error("Error check: page");
}
