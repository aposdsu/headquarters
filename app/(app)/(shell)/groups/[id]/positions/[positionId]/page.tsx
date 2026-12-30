import { permanentRedirect } from "next/navigation";

// A position is shown on Groups and positions.
export default async function PositionAddress({
  params,
}: {
  params: Promise<{ positionId: string }>;
}) {
  const { positionId } = await params;
  permanentRedirect(`/groups?position=${encodeURIComponent(positionId)}`);
}
