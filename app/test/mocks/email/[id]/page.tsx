import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Button } from "@/components/ui/button";
import { loadMocks } from "@/server/mocks/load";
import { bounceEmail } from "../../actions";

// One email HQ sent through the mock Gmail. A plain placeholder, as the list is.

export const instant = false;

export default async function MockEmailPage({
  params,
}: PageProps<"/test/mocks/email/[id]">) {
  await connection();
  const mocks = await loadMocks();
  const email = await mocks?.gmail.email((await params).id);
  if (!mocks || !email) notFound();
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-4">
      <Link href="/test/mocks" className="underline">
        Mocks
      </Link>
      <h1 className="text-xl font-semibold">{email.subject}</h1>
      <p>To {email.to}</p>
      {/* No scripts, and a link opens in a tab of its own. */}
      <iframe
        title="The email"
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        srcDoc={`<base target="_blank">${email.html}`}
        className="h-96 w-full rounded-md border border-border-default bg-white"
      />
      <h2 id="links" className="font-semibold">
        Links in this email
      </h2>
      <ul aria-labelledby="links" className="flex flex-col gap-2">
        {mocks.gmail
          .linksIn(email)
          .filter(({ href }) => /^https?:\/\//.test(href))
          .map(({ href, text }) => (
            <li key={href}>
              <a href={href} className="underline">
                {text}
              </a>
            </li>
          ))}
      </ul>
      <h2 className="font-semibold">As plain text</h2>
      <pre className="whitespace-pre-wrap">{email.text}</pre>
      <h2 className="font-semibold">It didn&apos;t arrive</h2>
      <p>
        Puts Google&apos;s notice in HQ&apos;s mailbox. HQ reads it 30 to 45
        minutes after an email, or with the daily job.
      </p>
      <form action={bounceEmail} className="flex flex-wrap gap-3">
        <input type="hidden" name="id" value={email.id} />
        {Object.entries(mocks.gmail.bounces).map(([why, { label }]) => (
          <Button key={why} type="submit" name="why" value={why}>
            {label}
          </Button>
        ))}
      </form>
    </main>
  );
}
