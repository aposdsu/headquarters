import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { StepIndicator } from "@/components/ui/step-indicator";
import { appName, getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import {
  contactSeenBy,
  invitationsOpen,
  loadOnboarding,
  stepPath,
  STEPS,
  type Step,
} from "@/server/onboarding";
import { getRequestActor } from "@/server/request";
import { AboutForm, ContactForm, DetailsForm } from "../forms";

const TITLES: Record<Step, string> = {
  about: "About you",
  contact: "Contact",
  details: "Chapter details",
};

// One step of onboarding. A step past the one the member reached goes back to
// that one.
export const instant = false;

// The title is on the page, not in its metadata: Next.js keeps a page's metadata
// when it turns out not to exist, next to the not-found page's own title.
export default async function OnboardingStepPage({
  params,
}: PageProps<"/welcome/[step]">) {
  await connection();
  const db = getDb();
  if (!(await invitationsOpen(db))) notFound();
  const step = (await params).step as Step;
  const number = STEPS.indexOf(step) + 1;
  if (!number) notFound();
  const actor = await getRequestActor();
  const onboarding = actor && (await loadOnboarding(db, actor.memberId));
  if (!onboarding) redirect("/");
  const { reached, steps, member, fields } = onboarding;
  if (number > reached) redirect(stepPath(reached));
  const app = appName(await getChapterSettings(db));
  return (
    <>
      <title>{TITLES[step]}</title>
      <StepIndicator step={number} steps={steps} className="mb-3" />
      <h1
        id="page-title"
        tabIndex={-1}
        className="mb-4 text-xl leading-7 font-semibold lg:text-2xl lg:leading-8"
      >
        {TITLES[step]}
      </h1>
      {step === "about" ? (
        <AboutForm member={member} />
      ) : step === "contact" ? (
        <ContactForm
          member={member}
          whoSees={await contactSeenBy(db)}
          last={steps === 2}
          app={app}
        />
      ) : (
        <DetailsForm
          fields={fields.map((f) => ({
            id: f.id,
            key: f.key,
            name: f.name,
            kind: f.kind,
            options: f.options,
            value: f.value,
          }))}
          app={app}
        />
      )}
    </>
  );
}
