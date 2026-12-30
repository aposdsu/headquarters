import { permanentRedirect } from "next/navigation";

// A position is shown on Groups and positions.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ positionId: string }> },
) {
  const { positionId } = await params;
  permanentRedirect(`/groups?position=${encodeURIComponent(positionId)}`);
}
