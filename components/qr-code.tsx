import QRCode from "qrcode";
import { cn } from "@/lib/utils";

/**
 * A QR code for a phone's camera: dark on white in both themes, so phones
 * can read it. 160px with an 8px quiet zone unless `className` says
 * otherwise. Hidden from screen readers unless it has a `label`, since the
 * text beside it usually says the same thing. Left out of recordings of
 * visits (`ph-no-capture`): anyone watching one could scan it.
 */
export function QrCode({
  value,
  label,
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const { size, data } = QRCode.create(value).modules;
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[y * size + x]) path += `M${x} ${y}h1v1h-1z`;
    }
  }
  return (
    <div
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
      className={cn(
        "ph-no-capture size-40 rounded-md border border-border-default bg-white p-2",
        className,
      )}
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        shapeRendering="crispEdges"
        className="size-full"
      >
        <path d={path} fill="black" />
      </svg>
    </div>
  );
}
