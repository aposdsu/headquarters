import { loadMocks } from "@/server/mocks/load";

// What the mock's consent page sends: the person's choice. The answer sends
// their browser back to HQ, as Google does. Only where mocks are on.

export async function POST(request: Request) {
  const mocks = await loadMocks();
  if (!mocks) return new Response("Not found", { status: 404 });
  const form = await request.formData();
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const decision = text("decision") === "allow" ? "allow" : "cancel";
  const email = text("another") || text("email");
  if (decision === "allow" && !mocks.googleSignIn.takes(email))
    return new Response(
      "Go back and choose a made-up address, one that ends in @example.test.",
      { status: 400 },
    );
  const next = await mocks.googleSignIn.decide(
    new URLSearchParams(text("asked")),
    { decision, email, allowed: form.getAll("allowed").map(String) },
  );
  return new Response(null, { status: 303, headers: { Location: next } });
}
