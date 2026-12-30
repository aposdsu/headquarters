import { permanentRedirect } from "next/navigation";

// A group is shown on Groups and positions.
export default async function GroupAddress({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  permanentRedirect(`/groups?group=${encodeURIComponent(id)}`);
}
