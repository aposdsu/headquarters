import {
  BellRing,
  Calendar,
  CircleAlert,
  Folder,
  Inbox,
  ListChecks,
  Mail,
  type LucideIcon,
} from "lucide-react";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import { missingSettings } from "@/server/google/client";
import {
  commandFor,
  GOOGLE_ACCOUNTS,
  type GoogleAccount,
} from "@/server/google/accounts";
import type { AccountStatus } from "@/server/google/status";
import { sinceWhen, stoppedWords } from "@/server/google/stopped-words";
import { CANT_SEND, NONE_WORKS, whatStops } from "@/server/google/warning";
import type { StopReason } from "@/server/stopped";
import type { readFailedJobs, startSystemPage } from "@/server/system-page";
import { TryNow } from "../_shell/try-now";
import {
  Box,
  count,
  LastRow,
  plural,
  Row,
  Setting,
  Unreadable,
} from "./system-box";

// What's broken: a box for each of Google accounts, Background jobs, Push
// notifications and Jobs that keep failing, holding the steps that fix it.
// Each is on the page only while something in it is wrong.

type Readings = ReturnType<typeof startSystemPage>;

const ACCOUNTS: { id: GoogleAccount; label: string; Icon: LucideIcon }[] = [
  { id: "sending", label: "Sending account", Icon: Mail },
  { id: "calendar", label: "Calendar account", Icon: Calendar },
  { id: "files", label: "Files account", Icon: Folder },
];

/** An account that works has no row; one not set up has one once something needs it. */
const isWrong = (a: AccountStatus) =>
  a.stopped !== undefined ||
  a.state === "broken" ||
  a.state === "not-working" ||
  a.state === "refused" ||
  a.state === "paused" ||
  (a.state === "never" && a.waiting > 0) ||
  (a.state === "connected" && a.missingAccess);

/** What only the system admin can put right about HQ's own sign-in details. */
function ClientStopped({ stop, since }: { stop: StopReason; since: string }) {
  if (stop === "deleted") {
    return `Google says the app's sign-in client was deleted. The app has been refused since ${since}. It can be restored in Google Cloud for 30 days after it was deleted. Later than that, the app needs a new one, and then new access for each account.`;
  }
  if (stop === "missing") {
    const [one, other] = missingSettings();
    return (
      <>
        <Setting>{one ?? ""}</Setting>
        {other && (
          <>
            {" "}
            and <Setting>{other}</Setting>
          </>
        )}
        {other
          ? " are missing in the app's settings on Vercel. Put them back, then redeploy. The app's environment variables guide says where to find both."
          : " is missing in the app's settings on Vercel. Put it back, then redeploy. The app's environment variables guide says where to find it."}
      </>
    );
  }
  // Google doesn't say which of the two it refuses.
  return (
    <>
      {`Google has refused the app's sign-in details since ${since}. `}
      <Setting>GOOGLE_INTERNAL_CLIENT_ID</Setting> or{" "}
      <Setting>GOOGLE_INTERNAL_CLIENT_SECRET</Setting> is wrong in the
      app&apos;s settings on Vercel. Put the right one back, then redeploy. The
      app&apos;s environment variables guide says where to find both.
    </>
  );
}

/** How an account gets new access. */
function NewAccess({
  account,
  isSet,
}: {
  account: GoogleAccount;
  isSet: boolean;
}) {
  const { setting } = GOOGLE_ACCOUNTS[account];
  return (
    <>
      {!isSet && (
        <p>
          <Setting>{setting}</Setting> is missing, or isn&apos;t a value the
          command gave.
        </p>
      )}
      <p>
        On a computer with the app&apos;s code, run{" "}
        <Setting>{commandFor(account)}</Setting>. It gives a new value for{" "}
        <Setting>{setting}</Setting>. Save it in the app&apos;s settings on
        Vercel, then redeploy.
      </p>
    </>
  );
}

function AccountRow({
  id,
  label,
  Icon,
  a,
  timeZone,
}: (typeof ACCOUNTS)[number] & { a: AccountStatus; timeZone: string }) {
  const words =
    a.stopped &&
    a.state !== "not-working" &&
    stoppedWords(a.stopped, { timeZone, systemAdmin: true });
  const stops = whatStops(a);
  return (
    <Row
      id={`google-${id}`}
      Icon={Icon}
      title={label}
      label={
        words ? (
          <StatusLabel
            variant={words.label === "Paused" ? "attention" : "danger"}
          >
            {words.label}
          </StatusLabel>
        ) : a.state === "connected" && a.missingAccess ? (
          <StatusLabel variant={a.cantSend ? "danger" : "attention"}>
            Needs a permission
          </StatusLabel>
        ) : a.state === "broken" ? (
          <StatusLabel variant="danger">Disconnected</StatusLabel>
        ) : a.state === "not-working" ? (
          <StatusLabel variant="danger">Not working</StatusLabel>
        ) : a.state === "never" ? (
          <StatusLabel>Not set up</StatusLabel>
        ) : undefined
      }
    >
      {words && (
        <>
          <p>
            {words.line}
            {stops && (
              <>
                {" "}
                <span
                  className={cn(
                    "font-semibold",
                    words.label === "Paused"
                      ? "text-attention-fg"
                      : "text-danger-fg",
                  )}
                >
                  {stops}
                </span>
              </>
            )}
          </p>
          {words.help && <p>{words.help}</p>}
          {words.canTry && (
            <div className="mt-2">
              <TryNow service={id} />
            </div>
          )}
        </>
      )}
      {a.state === "connected" && a.cantSend && (
        <p>
          {CANT_SEND}
          {stops && (
            <span className="font-semibold text-danger-fg"> {stops}</span>
          )}
        </p>
      )}
      {a.state === "broken" && a.brokenAt && (
        <p>
          {`Google ended the app's access on ${formatChapterTime(a.brokenAt, timeZone, "MMM d 'at' h:mm a")}.`}
        </p>
      )}
      {(a.state === "never" ||
        a.state === "broken" ||
        (a.state === "connected" && a.missingAccess)) && (
        <NewAccess account={id} isSet={a.state !== "never"} />
      )}
    </Row>
  );
}

/** HQ's Google accounts, while one isn't working. */
export async function GoogleBox({ readings }: { readings: Readings }) {
  const google = await readings.google;
  if (!google.read) {
    return (
      <Box id="google-accounts" title="Google accounts">
        <Unreadable name="Google accounts" service="Google" />
      </Box>
    );
  }
  const accounts = Object.values(google.accounts);
  const client = accounts.find((a) => a.stopped?.service === "client")?.stopped;
  const wrong = ACCOUNTS.filter(({ id }) => isWrong(google.accounts[id]));
  if (!client && wrong.length === 0) return null;
  const timeZone = await readings.timeZone;
  const { emails, calendarChanges, oldestAt } = google.waiting;
  const held = [
    emails > 0 && plural(emails, "email"),
    calendarChanges > 0 && plural(calendarChanges, "calendar change"),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Box id="google-accounts" title="Google accounts">
      {client && (
        <div className="p-4">
          <Flash variant="danger" action={<TryNow service="client" />}>
            <p className="font-semibold">{NONE_WORKS}</p>
            <p>
              <ClientStopped
                stop={client.reason}
                since={sinceWhen(client.since, timeZone)}
              />
            </p>
          </Flash>
        </div>
      )}
      {wrong.map((account) => (
        <AccountRow
          key={account.id}
          {...account}
          a={google.accounts[account.id]}
          timeZone={timeZone}
        />
      ))}
      <Row id="google-waiting" Icon={Inbox} title="Waiting to go out">
        <p>
          {held && oldestAt
            ? `${held} · oldest from ${formatChapterTime(oldestAt, timeZone, "MMM d, h:mm a")}`
            : "Nothing waiting"}
        </p>
      </Row>
    </Box>
  );
}

/** Background jobs, while Upstash refuses HQ's token. */
export async function JobsBox({ readings }: { readings: Readings }) {
  const jobs = await readings.jobs;
  if (!jobs.read || !jobs.stopped) return null;
  const timeZone = await readings.timeZone;
  const { since, waiting } = jobs.stopped;
  return (
    <Box id="background-jobs" title="Background jobs">
      <Row
        id="jobs-stopped"
        Icon={ListChecks}
        title="Upstash QStash"
        label={<StatusLabel variant="danger">Not working</StatusLabel>}
      >
        <div className="flex flex-col items-start gap-2">
          <p>
            {`Upstash has refused the app's token since ${sinceWhen(since, timeZone)}. What people do in the app still goes out at once. Reminders, waiting-list offers that run out and second tries wait until someone next saves something in the app, or until 6:00 AM.`}
            {waiting > 0 && (
              <>
                {" "}
                <span className="font-semibold text-danger-fg">
                  {waiting === 1
                    ? "1 job is waiting."
                    : `${count(waiting)} jobs are waiting.`}
                </span>
              </>
            )}
          </p>
          <p>
            <Setting>QSTASH_TOKEN</Setting> is missing or wrong in the
            app&apos;s settings on Vercel. Copy it again from Upstash, then
            redeploy.
          </p>
          <TryNow service="jobs" />
        </div>
      </Row>
    </Box>
  );
}

/** The browsers behind each push service, by its maker. */
export const PUSH_BROWSERS: Record<string, string> = {
  Apple: "iPhones, iPads and Safari",
  Google: "Chrome and most Android browsers",
  Mozilla: "Firefox",
  Microsoft: "Edge",
};

/** Why push isn't going out, while it isn't. */
export async function PushBox({ readings }: { readings: Readings }) {
  const push = await readings.push;
  if (!push.read) return null;
  const { keysWrong, refused, devices, otherKey } = push;
  const stopped = keysWrong || refused.length > 0;
  if (!stopped && otherKey === 0) return null;
  const timeZone = await readings.timeZone;
  const notWorking = <StatusLabel variant="danger">Not working</StatusLabel>;
  return (
    <Box id="push" title="Push notifications">
      {keysWrong ? (
        <Row
          id="push-keys"
          Icon={BellRing}
          title="Every device"
          label={notWorking}
        >
          <p>
            The app&apos;s two push keys are wrong or don&apos;t belong
            together, so nobody gets push.
          </p>
        </Row>
      ) : (
        refused.map(({ maker, since }) => (
          <Row
            key={maker}
            id={`push-${maker.toLowerCase()}`}
            Icon={BellRing}
            title={maker}
            label={notWorking}
          >
            {PUSH_BROWSERS[maker] && <p>{PUSH_BROWSERS[maker]}</p>}
            <p>
              {`${maker} has refused the app's push key since ${formatChapterTime(since, timeZone, "MMM d 'at' h:mm a")}, so these devices get no push.`}
            </p>
          </Row>
        ))
      )}
      {stopped && (
        <LastRow>
          <Setting>VAPID_PUBLIC_KEY</Setting> and{" "}
          <Setting>VAPID_PRIVATE_KEY</Setting> in the app&apos;s settings on
          Vercel have to be from the same pair. Put back both copies from the
          password manager, then redeploy.
          {!keysWrong && " This goes away once a push gets through."}
        </LastRow>
      )}
      {otherKey > 0 && (
        <>
          <Row
            id="push-other-key"
            Icon={BellRing}
            title={plural(otherKey, "device")}
            label={devices === 0 ? notWorking : <StatusLabel>Off</StatusLabel>}
          >
            <p>They turned push on with another key, so push is off there.</p>
          </Row>
          <LastRow>
            If the app&apos;s push key wasn&apos;t meant to change, put back
            both copies from the password manager, then redeploy, and they get
            push again. If it was, each member turns push on again in Settings,
            under Notifications.
          </LastRow>
        </>
      )}
    </Box>
  );
}

/** What a row says of its error, which is only "…" when none of it may show. */
function lastError(error: string | null): string {
  if (!error) return "No error was saved.";
  return error === "…"
    ? "Its error isn't shown, because it may say something private."
    : `Last error: ${error}`;
}

/** Work that failed so often that only the daily sweep still tries it, while there is any. */
export async function FailedJobsBox({
  reading,
  readings,
}: {
  reading: ReturnType<typeof readFailedJobs>;
  readings: Readings;
}) {
  const [failed, timeZone] = await Promise.all([reading, readings.timeZone]);
  const title = "Jobs that keep failing";
  if (!failed) {
    return (
      <Box id="failed-jobs" title={title}>
        <Unreadable name={title} service="The app's database" />
      </Box>
    );
  }
  if (failed.total === 0) return null;
  const year = (d: Date) => formatChapterTime(d, timeZone, "yyyy");
  const queued = (d: Date) =>
    formatChapterTime(
      d,
      timeZone,
      year(d) === year(readings.readAt)
        ? "MMM d 'at' h:mm a"
        : "MMM d, yyyy 'at' h:mm a",
    );
  const more = failed.total - failed.jobs.length;
  return (
    <Box id="failed-jobs" title={title}>
      <ul>
        {failed.jobs.map(({ id, kind, queuedAt, failures, error }) => (
          <li
            key={id}
            className="border-t border-border-muted first:border-t-0"
          >
            <Row id={`job-${id}`} Icon={CircleAlert} title={kind}>
              <p>{`Queued ${queued(queuedAt)} · Failed ${plural(failures, "time")}`}</p>
              <p className="wrap-anywhere">{lastError(error)}</p>
            </Row>
          </li>
        ))}
      </ul>
      {more > 0 && <LastRow>{`And ${count(more)} more.`}</LastRow>}
      <LastRow>
        The app tries each one again every morning. One that goes through leaves
        this list.
      </LastRow>
    </Box>
  );
}
