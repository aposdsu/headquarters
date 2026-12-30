import { permanentRedirect } from "next/navigation";

// A group is shown on Groups and positions. A route, so the address is
// answered with a real redirect before any page loads.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  permanentRedirect(`/groups?group=${encodeURIComponent(id)}`);
}
