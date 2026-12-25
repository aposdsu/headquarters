import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { GOOGLE_ACCOUNTS } from "@/server/google/accounts";
import { FAILURES, type ServiceName } from "@/server/mocks/failures";
import { loadMocks } from "@/server/mocks/load";
import { Act } from "./act";
import { ChapterCalendars } from "./chapter-calendars";
import { Drive } from "./drive";
import { Files } from "./files";
import { Push } from "./push";
import {
  deleteCopy,
  deliverNow,
  endAccess,
  putBack,
  runDaily,
  setAnswer,
} from "./actions";

// The mocks of outside services, for trying HQ without any account: the emails
// and pushes it sent, the files it keeps, the calls it booked, and what each service answers next.
// Only where mocks are on, so never on the live site. A plain placeholder: this
// screen has no design yet.

export const instant = false;

export default async function MocksPage() {
  await connection();
  const mocks = await loadMocks();
  if (!mocks) notFound();
  // Nothing runs on a timer, so opening this page is what sends late messages.
  await mocks.qstash.deliverDue();
  const [emails, own, messages, connected, copies] = await Promise.all([
    mocks.gmail.inbox(),
    mocks.ownAccounts.list(),
    mocks.qstash.messages(),
    mocks.googleSignIn.connected(),
    mocks.membersCalendars.copies(),
  ]);
  const at = (time: Date) => time.toISOString().slice(0, 19).replace("T", " ");
  const issues = await mocks.github.issues();
  const posthogRequests = (await mocks.posthog.sent()).length;
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 p-4">
      <h1 className="text-xl font-semibold">Mocks</h1>
      <p>Never type a real person&apos;s address here.</p>
      <Service service="gmail" name="Gmail" set={await mocks.failure("gmail")}>
        <h3 className="font-semibold">Emails HQ sent</h3>
        {emails.length === 0 && <p>None yet.</p>}
        <ul className="flex flex-col gap-2">
          {emails.map((email) => (
            <li key={email.id}>
              <Link
                href={`/test/mocks/email/${email.id}`}
                className="underline"
              >
                {email.subject} to {email.to}
              </Link>{" "}
              <span className="text-fg-muted">{at(email.at)} UTC</span>
            </li>
          ))}
        </ul>
      </Service>
      <Service
        service="google-sign-in"
        name="Google sign-in"
        set={await mocks.failure("google-sign-in")}
      >
        <h3 className="font-semibold">HQ&apos;s own accounts</h3>
        <ul className="flex flex-col gap-2">
          {own.map(({ account, email, works }) => (
            <li key={account} className="flex flex-wrap items-center gap-3">
              <span>
                {GOOGLE_ACCOUNTS[account].label}, {email}:{" "}
                {works ? "works" : "access ended"}
              </span>
              {!works && (
                <Act
                  action={putBack}
                  fields={{ account }}
                  aria-label={`Give ${email} access again`}
                >
                  Give access again
                </Act>
              )}
            </li>
          ))}
        </ul>
        <h3 className="font-semibold">Accounts that gave HQ access</h3>
        {connected.length === 0 && <p>None yet.</p>}
        <ul className="flex flex-col gap-2">
          {connected.map(({ project, email, scopes }) => (
            <li
              key={`${project} ${email}`}
              className="flex flex-wrap items-center gap-3"
            >
              <span>
                {email}, {PROJECT[project]}:{" "}
                {scopes.map((s) => s.slice(s.lastIndexOf("/") + 1)).join(", ")}
              </span>
              <form action={endAccess}>
                <input type="hidden" name="project" value={project} />
                <input type="hidden" name="email" value={email} />
                <Button
                  type="submit"
                  size="small"
                  aria-label={`End access for ${email}, ${PROJECT[project]}`}
                >
                  End access
                </Button>
              </form>
            </li>
          ))}
        </ul>
      </Service>
      <Service
        service="members-calendars"
        name="Members' own calendars"
        set={await mocks.failure("members-calendars")}
      >
        <h3 className="font-semibold">Events HQ added</h3>
        {copies.length === 0 && <p>None yet.</p>}
        <ul className="flex flex-col gap-2">
          {copies.map((copy) => (
            <li key={copy.id} className="flex flex-wrap items-center gap-3">
              <span>
                {copy.title}, {at(new Date(copy.start))} UTC, in {copy.calendar}{" "}
                of {copy.email}
                {copy.deleted && ", deleted"}
              </span>
              {!copy.deleted && (
                <form action={deleteCopy}>
                  <input type="hidden" name="id" value={copy.id} />
                  <Button
                    type="submit"
                    size="small"
                    aria-label={`Delete ${copy.title} from ${copy.email}`}
                  >
                    Delete it there
                  </Button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </Service>
      <Service
        service="chapter-calendars"
        name="The chapter's calendars"
        set={await mocks.failure("chapter-calendars")}
      >
        <ChapterCalendars mock={mocks.chapterCalendars} at={at} />
      </Service>
      <Service
        service="qstash"
        name="QStash"
        set={await mocks.failure("qstash")}
      >
        <form action={runDaily}>
          <Button type="submit">Run the daily job now</Button>
        </form>
        <h3 className="font-semibold">Calls HQ booked</h3>
        <p>
          One that&apos;s due later goes when HQ next books something or this
          page opens after its time. HQ leaves a job alone before then.
        </p>
        <ul className="flex flex-col gap-2">
          {messages.map((message) => (
            <li key={message.id} className="flex flex-wrap items-center gap-3">
              <span>
                {message.state}, {at(message.due)} UTC,{" "}
                {new URL(message.url).pathname} {message.body}
                {message.retried > 0 && `, tried again ${message.retried}`}
                {message.answered !== undefined &&
                  `, HQ answered ${message.answered}`}
              </span>
              {message.state === "waiting" && (
                <form action={deliverNow}>
                  <input type="hidden" name="id" value={message.id} />
                  <Button type="submit" size="small">
                    Deliver now
                  </Button>
                </form>
              )}
            </li>
          ))}
        </ul>
      </Service>
      <Service service="push" name="Push" set={await mocks.failure("push")}>
        <Push mock={mocks.push} at={at} />
      </Service>
      <Service
        service="r2"
        name="Storage for photos and files"
        set={await mocks.failure("r2")}
      >
        <Files mock={mocks.r2} at={at} />
      </Service>
      <Service
        service="drive"
        name="Google Drive"
        set={await mocks.failure("drive")}
      >
        <Drive mock={mocks.drive} />
      </Service>
      <Service
        service="github"
        name="GitHub bug reports"
        set={await mocks.failure("github")}
      >
        <h3 className="font-semibold">Issues filed</h3>
        {issues.length === 0 && <p>None yet.</p>}
        <ul aria-label="Issues filed" className="flex flex-col gap-1">
          {issues.map((issue) => (
            <li key={issue.number}>
              #{issue.number} {issue.title}
              {issue.labels.length > 0 && ` (${issue.labels.join(", ")})`}
            </li>
          ))}
        </ul>
      </Service>
      <Service
        service="neon"
        name="Neon's usage"
        set={await mocks.failure("neon")}
      >
        <p>Times HQ has asked: {await mocks.neon.reads()}</p>
      </Service>
      <Service
        service="posthog"
        name="PostHog"
        set={await mocks.failure("posthog")}
      >
        <p>Requests taken: {posthogRequests}</p>
      </Service>
    </main>
  );
}

const PROJECT = { internal: "one of HQ's own", members: "a member's" };

const FOR = {
  always: "Every call until changed",
  next: "The next call only",
};

function Service({
  service,
  name,
  set,
  children,
}: {
  service: ServiceName;
  name: string;
  set: { failure: string; times: number | null } | null;
  children: ReactNode;
}) {
  const labels: Record<string, string> = FAILURES[service];
  const how = set?.times == null ? "always" : "next";
  const now = set
    ? `${labels[set.failure]}, ${FOR[how].toLowerCase()}`
    : "Normal answers";
  return (
    <section
      aria-labelledby={`${service}-name`}
      className="flex flex-col gap-4 rounded-md border border-border-default p-4"
    >
      <h2 id={`${service}-name`} className="text-lg font-semibold">
        {name}
      </h2>
      <p>Now: {now}</p>
      <form
        // The choices start again from what's set.
        key={now}
        action={setAnswer}
        className="flex flex-wrap items-end gap-3"
      >
        <input type="hidden" name="service" value={service} />
        <label className="flex flex-col gap-1">
          What it answers
          <select
            name="answer"
            defaultValue={set?.failure ?? ""}
            className="h-9 rounded-md border border-border-default px-2"
          >
            <option value="">Normal answers</option>
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          For
          <select
            name="for"
            defaultValue={how}
            className="h-9 rounded-md border border-border-default px-2"
          >
            {Object.entries(FOR).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit">Set</Button>
      </form>
      {children}
    </section>
  );
}
