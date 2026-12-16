import { Link2, MapPin, MessageSquare, Video } from "lucide-react";
import type { LinkKind } from "@/lib/locations";

// A location's icon, on the form and the event page.

/** The icon for a location: a map pin for a place, else its link kind's. */
export function locationIcon(kind: LinkKind | null) {
  if (kind === null) return MapPin;
  if (kind === "Discord") return MessageSquare;
  return kind === "Link" ? Link2 : Video;
}
