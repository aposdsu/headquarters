import type { ReactNode } from "react";
import { SignedOut } from "@/components/signed-out/signed-out";
import { getRequestActor } from "@/server/request";

// Checking in happens outside the app shell, so its pages ask a member who's
// signed out while one is open to sign in again themselves.
export const instant = false;
export default async function CheckInLayout({
  children,
}: {
  children: ReactNode;
}) {
  const actor = await getRequestActor();
  return (
    <>
      {children}
      {actor && <SignedOut owner={actor.memberId} />}
    </>
  );
}
