import { describe, expect, it } from "vitest";
import {
  ADDRESS_MAX,
  isNumericHost,
  isOwnHost,
  isSignInPage,
  outsideUrl,
  readableUrl,
} from "../../../lib/links/address.ts";

// A pasted link must never make a server read something inside. These are the
// ways of writing such an address, each refused before anything connects.

const OWN = ["https://hq.example.org", "messages.example.workers.dev"];
const outside = (raw: string, base?: string) =>
  outsideUrl(raw, OWN, base ? new URL(base) : undefined)?.href ?? null;

describe("an address either reader may read", () => {
  it("is http or https, without its #fragment", () => {
    expect(readableUrl("https://example.org/a?b=1#c")?.href).toBe(
      "https://example.org/a?b=1",
    );
    expect(readableUrl("http://example.org")?.href).toBe("http://example.org/");
  });

  it.each([
    "ftp://example.org/",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,hi",
    "example.org",
    "",
  ])("is never %j", (raw) => {
    expect(readableUrl(raw)).toBeNull();
  });

  it("is on port 80 or 443 only", () => {
    for (const port of [80, 443]) {
      expect(readableUrl(`http://example.org:${port}/`)).not.toBeNull();
      expect(readableUrl(`https://example.org:${port}/`)).not.toBeNull();
    }
    for (const port of [0, 22, 3000, 8080, 8443, 65535]) {
      expect(readableUrl(`http://example.org:${port}/`)).toBeNull();
      expect(readableUrl(`https://example.org:${port}/`)).toBeNull();
    }
  });

  it("has no name or password in it", () => {
    expect(readableUrl("https://me@example.org/")).toBeNull();
    expect(readableUrl("https://me:secret@example.org/")).toBeNull();
    expect(readableUrl("https://hq.example.org@example.org/")).toBeNull();
  });

  it("can be relative to the page it came from, under the same rules", () => {
    const base = new URL("https://example.org/a/b");
    expect(readableUrl("../c#d", base)?.href).toBe("https://example.org/c");
    expect(readableUrl("//other.example/x", base)?.href).toBe(
      "https://other.example/x",
    );
    expect(readableUrl("//other.example:8080/x", base)).toBeNull();
    expect(readableUrl("ftp://other.example/x", base)).toBeNull();
    expect(readableUrl("http://[", base)).toBeNull();
  });

  it("leaves the address it was given as it was", () => {
    const given = new URL("https://example.org/#part");
    readableUrl(given);
    expect(given.hash).toBe("#part");
  });
});

const NUMBERS = [
  "http://127.0.0.1/",
  "http://8.8.8.8/",
  "http://127.1/",
  "http://2130706433/",
  "http://0x7f000001/",
  "http://0x7f.0.0.1/",
  "http://0X7F.1/",
  "http://0177.0.0.1/",
  "http://017700000001/",
  "http://0/",
  "http://0x/",
  "http://127.0.0.1./",
  "http://127.0.0.1../",
  "http://2130706433./",
  "http://0x7f000001./",
  "http://%31%32%37.0.0.1/",
  "http://１２７.0.0.1/",
  "http://127。0。0。1/",
  "http://[::1]/",
  "http://[::]/",
  "http://[::ffff:127.0.0.1]/",
  "http://[fd00:ec2::254]/",
  "http://[2606:4700:4700::1111]/",
  "https://169.254.169.254/latest/meta-data/",
];

describe("an address given as a number", () => {
  it.each(NUMBERS)("is seen in %s", (raw) => {
    expect(isNumericHost(new URL(raw))).toBe(true);
    expect(outside(raw)).toBeNull();
  });

  it("is seen where the parser left it as it was written", () => {
    for (const hostname of ["0x7f.0.0.0X1", "0177.0.0.01.", "2130706433"]) {
      expect(isNumericHost({ hostname } as URL), hostname).toBe(true);
    }
  });

  it.each([
    "https://example.org/",
    "https://1.example.org/",
    "https://127.0.0.1.example.org/",
    "https://123.com/",
    "https://0x7f.example/",
    "https://xn--80ak6aa92e.com/",
    "https://example.org./",
  ])("isn't seen in %s, which is a name", (raw) => {
    expect(isNumericHost(new URL(raw))).toBe(false);
    expect(outside(raw)).toBe(raw);
  });
});

describe("HQ's own address, or the service's", () => {
  it.each([
    "https://hq.example.org/",
    "http://hq.example.org/members",
    "https://HQ.Example.ORG/",
    "https://hq.example.org./",
    "https://hq.example.org:80/",
    "https://hq%2Eexample%2Eorg/",
    "https://messages.example.workers.dev/files/1",
    "https://messages.example.workers.dev./",
  ])("is refused as %s", (raw) => {
    expect(outside(raw)).toBeNull();
  });

  it("isn't mistaken for one that only looks like it", () => {
    for (const raw of [
      "https://example.org/",
      "https://nothq.example.org/",
      "https://hq.example.org.example.com/",
      "https://example.com/?from=hq.example.org",
    ]) {
      expect(outside(raw), raw).toBe(raw);
    }
  });

  it("can be given as a host, a host and port, or a whole address", () => {
    const url = new URL("https://hq.example.org/a");
    for (const own of [
      "hq.example.org",
      "HQ.example.org.",
      "hq.example.org:3000",
      "https://hq.example.org",
      "http://hq.example.org:3000/path",
    ]) {
      expect(isOwnHost(url, [own]), own).toBe(true);
    }
  });

  it("stops everything when it's given as something that can't be read", () => {
    const url = new URL("https://example.org/");
    for (const own of ["", "https://", "not a host"]) {
      expect(() => isOwnHost(url, [own]), own).toThrow();
    }
  });
});

describe("a name that can't be a site on the internet", () => {
  it.each([
    "http://localhost/",
    "http://LOCALHOST./",
    "http://intranet/",
    "http://app.localhost/",
    "http://printer.local/",
    "http://metadata.google.internal/",
    "http://metadata.google.internal./",
  ])("is refused as %s", (raw) => {
    expect(outside(raw)).toBeNull();
    expect(outside(raw, "https://example.org/a")).toBeNull();
  });

  it("isn't mistaken for a real one that only has the word in it", () => {
    for (const raw of [
      "https://localhost.example.org/",
      "https://notlocal.example/",
      "https://internal.example.org/",
    ]) {
      expect(outside(raw), raw).toBe(raw);
    }
  });
});

describe("a very long address", () => {
  const long = (length: number) => "https://example.org/".padEnd(length, "a");

  it("is read up to the limit and refused after it", () => {
    expect(outside(long(ADDRESS_MAX))).toBe(long(ADDRESS_MAX));
    expect(outside(long(ADDRESS_MAX + 1))).toBeNull();
  });

  it("is refused when it's sent on to, whole or in part", () => {
    expect(outside(long(ADDRESS_MAX + 1), "https://example.org/a")).toBeNull();
    // Short as it's written, and too long once it has the page's own host.
    const part = `/${"a".repeat(ADDRESS_MAX - 5)}`;
    expect(outside(part, "https://example.org/a")).toBeNull();
  });

  it("is refused before its host is looked at", () => {
    const own = new Proxy(OWN, {
      get() {
        throw new Error("It was looked at.");
      },
    });
    const dots = `https://a${".".repeat(16_000)}/`;
    expect(outsideUrl(dots, own)).toBeNull();
  });
});

describe("being sent on", () => {
  const page = "https://example.org/a";

  it("goes to another site, or another page of the same one", () => {
    expect(outside("/b", page)).toBe("https://example.org/b");
    expect(outside("https://www.example.com/c", page)).toBe(
      "https://www.example.com/c",
    );
  });

  it.each([
    ["a number", "http://169.254.169.254/latest/meta-data/"],
    ["a number without its scheme", "//2130706433/"],
    ["an unusual port", "https://example.org:8443/"],
    ["HQ's own address", "https://hq.example.org/members"],
    ["the service's own address", "//messages.example.workers.dev/"],
    ["something that isn't a web page", "file:///etc/passwd"],
    ["a name and password", "https://me:secret@example.com/"],
  ])("never goes to %s", (_, location) => {
    expect(outside(location, page)).toBeNull();
  });
});

describe("a sign-in page", () => {
  it.each([
    "https://accounts.google.com/v3/anything",
    "https://login.microsoftonline.com/",
    "https://example.org/login",
    "https://example.org/a/Sign-In/b",
    "https://example.org/login.php",
    "https://example.org/ServiceLogin?continue=x",
  ])("is seen in %s", (raw) => {
    expect(isSignInPage(new URL(raw))).toBe(true);
  });

  it.each([
    "https://example.org/",
    "https://example.org/logins-explained",
    "https://example.org/a?next=/login",
    "https://google.com/",
  ])("isn't seen in %s", (raw) => {
    expect(isSignInPage(new URL(raw))).toBe(false);
  });
});
