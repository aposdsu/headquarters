import { cn } from "@/lib/utils";

// The chapter's mark (DESIGN.md › Logo mark and app icon): its uploaded logo
// on white, or until there is one the placeholder: the monogram at 68% on the
// chapter color, which comes from the --chapter and --on-chapter variables.
export function LogoMark({
  className,
  logoUrl = null,
}: {
  className: string;
  logoUrl?: string | null;
}) {
  if (logoUrl) {
    return (
      <span className={cn("logo-mark shrink-0 bg-white", className)}>
        {/* A signed R2 link that changes on every page, so not next/image. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl} alt="" className="size-full object-contain" />
      </span>
    );
  }
  return (
    <span className={cn("logo-mark shrink-0", className)}>
      <svg viewBox="0 0 512 512" aria-hidden="true" className="size-full">
        <rect width="512" height="512" style={{ fill: "var(--chapter)" }} />
        <g
          style={{ fill: "var(--on-chapter)" }}
          transform="translate(256 256) scale(1.36) translate(-256 -256)"
        >
          <path d="M127 196H151V245H199V196H223V316H199V267H151V316H127Z" />
          <path
            fillRule="evenodd"
            d="M249 256a63.5 63.5 0 1 0 127 0a63.5 63.5 0 1 0-127 0ZM274 256a38.5 38.5 0 1 0 77 0a38.5 38.5 0 1 0-77 0Z"
          />
          <path d="M334.8 271.2L382.8 319.2L365.2 336.8L317.2 288.8Z" />
        </g>
      </svg>
    </span>
  );
}
