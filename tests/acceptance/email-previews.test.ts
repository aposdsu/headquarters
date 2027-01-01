// Acceptance tests for the system admin's email previews: a registry of every
// kind of email the app sends, each with a name, when it's sent, the file that
// builds it, and a build() that makes the real email from made-up sample data.
//
// The interface these tests build to, in server/email/previews.ts:
//
//   export type EmailPreview = {
//     kind: string;          // unique, used in /system/email-templates/<kind>
//     name: string;          // "Password reset"
//     when: string;          // "When someone asks to reset their password"
//     source: string;        // repo-relative path of the file that builds it
//     build: () => { subject: string; html: string }
//             | Promise<{ subject: string; html: string }>;
//             // no arguments and no database: sample data lives in the entry;
//             // html is the whole message as a recipient gets it, template
//             // included, built by the same code that sends it.
//   };
//   export const EMAIL_PREVIEWS: EmailPreview[];
//
// Vitest only; nothing is sent.
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ROOT = join(__dirname, "..", "..");

const sent = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../../server/email/send.ts", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return {
    ...real,
    sendEmails: async () => {
      sent.calls++;
      throw new Error("A preview must never send an email");
    },
  };
});

const fetched: string[] = [];
beforeEach(() => {
  sent.calls = 0;
  fetched.length = 0;
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  vi.stubGlobal("fetch", async (url: unknown) => {
    fetched.push(String(url));
    throw new Error("A preview must make no network call");
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function registry() {
  const mod = await import("../../server/email/previews.ts");
  return mod.EMAIL_PREVIEWS as {
    kind: string;
    name: string;
    when: string;
    source: string;
    build: () =>
      | Promise<{ subject: string; html: string }>
      | {
          subject: string;
          html: string;
        };
  }[];
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory())
      return e.name === "node_modules" || e.name === ".next" ? [] : walk(path);
    return /\.(ts|tsx)$/.test(e.name) && !/\.(test|spec)\./.test(e.name)
      ? [path]
      : [];
  });
}

/** Every source file that builds or sends an email: it imports `Email` or `sendEmails` from the sender. */
function emailSenders(): string[] {
  const found: string[] = [];
  for (const top of ["server", "lib", "app"]) {
    for (const file of walk(join(ROOT, top))) {
      const rel = relative(ROOT, file).split(sep).join("/");
      if (rel === "server/email/send.ts" || rel === "server/email/previews.ts")
        continue;
      const text = readFileSync(file, "utf8");
      const re =
        /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"[^"]*\/send(?:\.ts)?"/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        if (/(^|[\s,])(type\s+)?(Email|sendEmails)(\s|,|$)/.test(m[1]!)) {
          found.push(rel);
          break;
        }
      }
    }
  }
  return found.sort();
}

describe("every kind of email has a preview and a source link", () => {
  it("Confirm every file that sends an email is the source of a preview", async () => {
    const senders = emailSenders();
    expect(senders.length).toBeGreaterThanOrEqual(10);
    const sources = new Set((await registry()).map((p) => p.source));
    const missing = senders.filter((file) => !sources.has(file));
    expect(
      missing,
      `These files send email but no entry in server/email/previews.ts names them as its source. Add a preview for each: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("Confirm every preview has a unique kind, a name, when it's sent, and a source file that exists", async () => {
    const previews = await registry();
    expect(previews.length).toBeGreaterThanOrEqual(10);
    const kinds = previews.map((p) => p.kind);
    expect(new Set(kinds).size, "each kind appears once").toBe(kinds.length);
    for (const p of previews) {
      expect(p.kind, "kind").toMatch(/^[a-z0-9-]+$/);
      expect(p.name.trim(), `${p.kind} name`).not.toBe("");
      expect(p.when.trim(), `${p.kind} when it's sent`).not.toBe("");
      expect(p.source, `${p.kind} source`).toMatch(/^[\w./()[\]-]+\.tsx?$/);
      const path = join(ROOT, p.source);
      expect(
        existsSync(path) && statSync(path).isFile(),
        `${p.kind}: source ${p.source} is not a file in the repo`,
      ).toBe(true);
    }
  });
});

describe("a preview is the real email, built from made-up data, and sends nothing", () => {
  it("Confirm every preview builds a subject and the whole templated message", async () => {
    for (const p of await registry()) {
      const built = await p.build();
      expect(built.subject.trim(), `${p.kind} subject`).not.toBe("");
      expect(built.html, `${p.kind} html`).toContain('id="hq-email"');
      expect(built.html, `${p.kind} html`).toContain("<table");
    }
  });

  it("Confirm every preview uses only made-up addresses and sends nothing", async () => {
    for (const p of await registry()) {
      const built = await p.build();
      const addresses = `${built.subject} ${built.html}`.match(
        /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      );
      for (const address of addresses ?? [])
        expect(address, `${p.kind} shows a real-looking address`).toMatch(
          /@([a-z0-9-]+\.)*example\.(test|com|org|net)$/i,
        );
    }
    expect(sent.calls, "sendEmails was called by a preview").toBe(0);
    expect(fetched, "a preview made a network call").toEqual([]);
  });
});
