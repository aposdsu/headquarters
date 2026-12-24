import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { Page } from "../../../../_shell/page-frame";
import {
  ATTENDANCE_BOX,
  AttendanceHead,
  ROWS_ONLY,
  TABLE_ONLY,
} from "./attendance-head";

const PULSE =
  "animate-pulse bg-canvas-subtle motion-reduce:animate-none dark:bg-control-hover";
const BAR = `${PULSE} h-3 rounded-full`;
const CIRCLE = `${PULSE} size-8 shrink-0 rounded-full`;
// A quick load shows no skeleton, so it doesn't flicker.
const AFTER_300MS = "animate-[appear_300ms_step-end]";

// Close event while it loads, which takes a few seconds when Google is slow
// to give guests' answers. The same whether the event is open, waiting for
// approval or closed; Close event itself isn't drawn until the list is there.
export default function CloseEventLoading() {
  return (
    <Page
      title="Close event"
      width="list"
      sub={
        <span aria-hidden className={cn("flex h-5 items-center", AFTER_300MS)}>
          <span className={cn(BAR, "w-56")} />
        </span>
      }
    >
      <section aria-busy className={cn(ATTENDANCE_BOX, AFTER_300MS)}>
        <div className="flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-3">
          <h2 className={TYPE.sectionTitle}>Attendance</h2>
        </div>
        <ul aria-hidden className={ROWS_ONLY}>
          {[0, 1, 2].map((i) => (
            <li
              key={i}
              className="flex flex-col gap-2 border-border-muted px-4 py-3 not-first:border-t md:min-h-16 md:@min-[36rem]:flex-row md:@min-[36rem]:items-center md:@min-[36rem]:gap-3"
            >
              <div className="flex flex-1 items-center gap-3">
                <div className={CIRCLE} />
                <div className="flex flex-1 flex-col gap-2">
                  <div className={cn(BAR, "w-2/5")} />
                  <div className={cn(BAR, "w-3/5")} />
                </div>
              </div>
              <div
                className={cn(
                  PULSE,
                  "h-9 w-full rounded-md md:h-10 lg:h-8 md:@min-[36rem]:w-[18.75rem] md:@min-[36rem]:shrink-0",
                )}
              />
            </li>
          ))}
        </ul>
        <table className={TABLE_ONLY}>
          <AttendanceHead />
          <tbody aria-hidden>
            {[0, 1, 2, 3, 4].map((i) => (
              <tr key={i} className="border-t border-border-muted align-middle">
                <td className="px-4 py-2">
                  <div className="flex items-center gap-3">
                    <div className={CIRCLE} />
                    <div className={cn(BAR, "w-32")} />
                  </div>
                </td>
                <td className="px-4 py-2">
                  <div className={cn(BAR, "w-36")} />
                </td>
                <td className="px-4 py-2">
                  <div className={cn(BAR, "w-20")} />
                </td>
                <td className="px-4 py-2">
                  <div className={cn(PULSE, "h-8 w-[18.75rem] rounded-md")} />
                </td>
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="mt-2 animate-[appear_10s_step-end] text-fg-muted">
        Still loading…
      </p>
    </Page>
  );
}
