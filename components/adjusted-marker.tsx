import { InfoButton } from "./ui/info-button";

// " · Adjusted" and its info button, after a requirement's name wherever
// someone who can't set requirements sees an amount an officer changed for
// one member (that member included). It never says why: the reason is for
// officers who can set requirements only.

export function AdjustedMarker() {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="whitespace-pre text-fg-muted"> · Adjusted</span>
      <InfoButton term="Adjusted">
        {"Changed for this term by the requirement's owner."}
      </InfoButton>
    </span>
  );
}
