"use client";

import { ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { Slider } from "@/components/ui/slider";
import { TYPE } from "@/components/ui/type";
import {
  clampCrop,
  MAX_ZOOM,
  MIN_ZOOM,
  moveBy,
  scaleOf,
  startCrop,
  zoomAround,
  ZOOM_STEP,
  type Crop,
  type Frame,
} from "@/lib/photo-crop";
import { cn } from "@/lib/utils";

// Cropping a chosen photo: it sits under a frame the member drags and zooms
// it in, and what's inside the frame is what gets saved. The frame is a circle
// for a profile photo and 16:9 for a blog post's cover.

const INSET = 24;
const ARROW_PIXELS = 8;

const SHAPES = {
  circle: {
    title: "Crop your photo",
    save: "Save photo",
    another: "Choose another photo",
    stage: "Your photo in the crop circle",
    hint: "Drag to move your photo and zoom until you fit the circle. Members see what's inside it.",
    stageClass: "aspect-square",
    frameClass: "rounded-full",
    frame: (inner: number): Frame => inner,
  },
  cover: {
    title: "Crop the cover",
    save: "Save cover",
    another: "Choose another image",
    // Placeholder copy, not yet worded by the designer.
    stage: "The cover in the crop frame",
    hint: "Drag to move the image and zoom until the frame holds what you want. Readers see what's inside it.",
    stageClass: "aspect-[4/3]",
    frameClass: "",
    frame: (inner: number): Frame => ({
      width: inner,
      height: (inner * 9) / 16,
    }),
  },
};

export type CropPhotoProps<F extends Frame = number> = {
  open: boolean;
  /** The decoded photo and a link to show it, or null when there's none to crop. */
  photo: { bitmap: ImageBitmap; url: string } | null;
  /** Why the photo can't be used or saved, shown above the stage. */
  problem: string | null;
  saving: boolean;
  onSave: (crop: Crop, frame: F) => void;
  onChooseAnother: () => void;
  onClose: () => void;
};

export function CropPhoto(props: CropPhotoProps) {
  return (
    <CropDialog
      {...props}
      shape="circle"
      onSave={(crop, frame) => props.onSave(crop, frame as number)}
    />
  );
}

export function CropCover(props: CropPhotoProps<Frame>) {
  return <CropDialog {...props} shape="cover" />;
}

type CropDialogProps = CropPhotoProps<Frame> & { shape: keyof typeof SHAPES };

function CropDialog(props: CropDialogProps) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(o) => !o && !props.saving && props.onClose()}
    >
      <Cropper key={props.photo?.url ?? "none"} {...props} />
    </Dialog>
  );
}

function Cropper({
  photo,
  problem,
  saving,
  onSave,
  onChooseAnother,
  shape,
}: CropDialogProps) {
  const words = SHAPES[shape];
  const size = photo
    ? { width: photo.bitmap.width, height: photo.bitmap.height }
    : { width: 1, height: 1 };
  // The stage mounts after this component does (the dialog is portalled), so
  // effects wait for it through state.
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [side, setSide] = useState(0);
  const [crop, setCrop] = useState<Crop>(() => startCrop(size));
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const inner = Math.max(side - INSET * 2, 1);
  const d = words.frame(inner);

  useEffect(() => {
    if (!stage) return;
    const measure = () => setSide(stage.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);
  // The frame's size changes with the stage, which can leave a crop too far out.
  const shown = clampCrop(crop, size, d);

  /** A point in the stage as screen pixels from the frame's centre. */
  const fromCentre = (clientX: number, clientY: number) => {
    const box = stage!.getBoundingClientRect();
    return [
      clientX - box.left - box.width / 2,
      clientY - box.top - box.height / 2,
    ] as const;
  };
  const zoomTo = (zoom: number, px = 0, py = 0) =>
    setCrop((c) => zoomAround(clampCrop(c, size, d), zoom, px, py, size, d));

  const scale = scaleOf(shown, size, d);
  // Square for a circle, 4:3 for a cover.
  const stageHeight = shape === "circle" ? side : (side * 3) / 4;
  useEffect(() => {
    // Not a React prop: those are passive, and the page mustn't scroll.
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const [px, py] = fromCentre(e.clientX, e.clientY);
      setCrop((c) => {
        const now = clampCrop(c, size, d);
        return zoomAround(
          now,
          now.zoom * Math.exp(-e.deltaY * 0.002),
          px,
          py,
          size,
          d,
        );
      });
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- size, d and fromCentre follow the photo and stage
  }, [stage, inner]);

  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a!.x - b!.x, a!.y - b!.y);
  };

  return (
    <DialogContent
      title={words.title}
      // The photo chosen, which isn't a field.
      changed={photo !== null}
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={saving}>Cancel</Button>
          </DialogClose>
          <Button
            variant="invisible"
            className="md:order-first md:mr-auto"
            disabled={saving}
            onClick={onChooseAnother}
          >
            {words.another}
          </Button>
          <Button
            variant="primary"
            busy={saving}
            disabled={!photo}
            onClick={() => onSave(shown, d)}
          >
            {saving ? "Saving…" : words.save}
          </Button>
        </>
      }
    >
      {problem && (
        <Flash variant="danger" className="mb-3">
          {problem}
        </Flash>
      )}
      {photo && (
        <div>
          <div
            ref={setStage}
            role="img"
            tabIndex={0}
            aria-label={words.stage}
            aria-describedby="crop-hint"
            data-testid="crop-stage"
            className={cn(
              "relative w-full touch-none overflow-hidden rounded-md bg-canvas-dark outline-offset-2 select-none",
              words.stageClass,
            )}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
              if (pointers.current.size === 2) pinch.current = spread();
            }}
            onPointerMove={(e) => {
              const last = pointers.current.get(e.pointerId);
              if (!last) return;
              pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
              if (pointers.current.size === 2 && pinch.current) {
                const now = spread();
                const [a, b] = [...pointers.current.values()];
                const [px, py] = fromCentre(
                  (a!.x + b!.x) / 2,
                  (a!.y + b!.y) / 2,
                );
                zoomTo((shown.zoom * now) / pinch.current, px, py);
                pinch.current = now;
              } else if (pointers.current.size === 1) {
                setCrop(
                  moveBy(
                    shown,
                    e.clientX - last.x,
                    e.clientY - last.y,
                    size,
                    d,
                  ),
                );
              }
            }}
            onPointerUp={(e) => {
              pointers.current.delete(e.pointerId);
              pinch.current = null;
            }}
            onPointerCancel={(e) => {
              pointers.current.delete(e.pointerId);
              pinch.current = null;
            }}
            onKeyDown={(e) => {
              const arrows: Record<string, [number, number]> = {
                ArrowLeft: [ARROW_PIXELS, 0],
                ArrowRight: [-ARROW_PIXELS, 0],
                ArrowUp: [0, ARROW_PIXELS],
                ArrowDown: [0, -ARROW_PIXELS],
              };
              const arrow = arrows[e.key];
              if (arrow) {
                e.preventDefault();
                setCrop(moveBy(shown, arrow[0], arrow[1], size, d));
              } else if (e.key === "+" || e.key === "=") {
                zoomTo(shown.zoom + ZOOM_STEP);
              } else if (e.key === "-" || e.key === "_") {
                zoomTo(shown.zoom - ZOOM_STEP);
              }
            }}
          >
            {side > 0 && (
              // eslint-disable-next-line @next/next/no-img-element -- a local preview of the chosen file
              <img
                src={photo.url}
                alt=""
                draggable={false}
                data-testid="crop-photo"
                className="pointer-events-none absolute max-w-none"
                style={{
                  width: size.width * scale,
                  height: size.height * scale,
                  left: side / 2 - shown.cx * scale,
                  top: stageHeight / 2 - shown.cy * scale,
                }}
              />
            )}
            <div
              aria-hidden
              data-testid="crop-circle"
              className={cn(
                "pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 border-2 border-white shadow-[0_0_0_9999px_rgba(1,4,9,0.6)]",
                words.frameClass,
              )}
              style={
                typeof d === "number"
                  ? { width: d, height: d }
                  : { width: d.width, height: d.height }
              }
            />
          </div>
          <div className="mt-3 flex items-center gap-1">
            <Button
              variant="invisible"
              size="icon"
              aria-label="Zoom out"
              disabled={saving || shown.zoom <= MIN_ZOOM}
              onClick={() => zoomTo(shown.zoom - ZOOM_STEP)}
            >
              <ZoomOut aria-hidden />
            </Button>
            <Slider
              aria-label="Zoom"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              value={[shown.zoom]}
              disabled={saving}
              onValueChange={([zoom]) => zoomTo(zoom!)}
            />
            <Button
              variant="invisible"
              size="icon"
              aria-label="Zoom in"
              disabled={saving || shown.zoom >= MAX_ZOOM}
              onClick={() => zoomTo(shown.zoom + ZOOM_STEP)}
            >
              <ZoomIn aria-hidden />
            </Button>
          </div>
          <p id="crop-hint" className={cn("mt-1 text-fg-muted", TYPE.small)}>
            {words.hint}
          </p>
        </div>
      )}
    </DialogContent>
  );
}
