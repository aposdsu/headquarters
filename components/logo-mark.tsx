import { markLetter } from "@/lib/app-name";
import { cn } from "@/lib/utils";

// The app's mark: the chapter's uploaded logo, or until there is one the letter
// mark, the app name's first letter. Both sit on the chapter color, which comes
// from the --chapter and --on-chapter variables.
export function LogoMark({
  className,
  name,
  logoUrl = null,
}: {
  className: string;
  /** The app's name, whose first letter the letter mark shows. */
  name: string;
  logoUrl?: string | null;
}) {
  if (logoUrl) {
    return (
      <span className={cn("logo-mark shrink-0 bg-(--chapter)", className)}>
        {/* A signed R2 link that changes on every page, so not next/image. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl} alt="" className="size-full object-contain" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn("logo-mark logo-letter shrink-0", className)}
    >
      <span>{markLetter(name)}</span>
    </span>
  );
}

/**
 * The mark on pages made in advance, which don't read the app's name or logo
 * themselves: the server draws it from them (app/icons), so it changes when
 * they're saved.
 */
export function PageMark({ className }: { className: string }) {
  return (
    <span className={cn("logo-mark shrink-0", className)}>
      {/* Drawn by the server, at a fixed address that redirects to the saved look. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/mark-96.png" alt="" className="size-full" />
    </span>
  );
}
