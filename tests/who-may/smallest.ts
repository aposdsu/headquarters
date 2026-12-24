import type { z } from "zod";

// The smallest thing an action's schema takes, so a refusal is about who's
// asking and never about what they sent. A rule written as code can't be read
// from the schema: something with one gives its own input in its line.

/** An id nothing has, so whatever it's about isn't there. */
export const NOBODY = "00000000-0000-4000-8000-00000000dead";

type Def = {
  type: string;
  shape?: Record<string, z.ZodType>;
  element?: z.ZodType;
  innerType?: z.ZodType;
  in?: z.ZodType;
  options?: z.ZodType[];
  values?: unknown[];
  entries?: Record<string, unknown>;
  format?: string;
  checks?: { _zod: { def: Record<string, unknown> } }[];
};

const LEAST_TEXT: Record<string, string> = {
  uuid: NOBODY,
  guid: NOBODY,
  email: "someone@example.test",
  url: "https://example.test/",
  date: "2027-03-02",
  datetime: "2027-03-02T18:00:00Z",
};

export function smallest(schema: z.ZodType): unknown {
  const def = schema._zod.def as unknown as Def;
  const rule = (check: string, key: string) =>
    def.checks?.map((c) => c._zod.def).find((c) => c.check === check)?.[key] as
      number | undefined;
  switch (def.type) {
    case "object":
      return Object.fromEntries(
        Object.entries(def.shape!)
          .map(([key, of]) => [key, smallest(of)] as const)
          .filter(([, value]) => value !== undefined),
      );
    case "string": {
      const format =
        def.format ??
        def.checks
          ?.map((c) => c._zod.def.format as string)
          .find((f) => f in LEAST_TEXT);
      if (format && format in LEAST_TEXT) return LEAST_TEXT[format];
      return "a".repeat(
        rule("min_length", "minimum") ?? rule("length_equals", "length") ?? 0,
      );
    }
    case "number":
      return Math.max(0, rule("greater_than", "value") ?? 0);
    case "boolean":
      return false;
    case "date":
      return new Date("2027-03-02T18:00:00Z");
    case "enum":
      return Object.values(def.entries!)[0];
    case "literal":
      return def.values![0];
    case "array":
      return Array.from({ length: rule("min_length", "minimum") ?? 0 }, () =>
        smallest(def.element!),
      );
    case "tuple":
      return [];
    case "record":
      return {};
    case "union":
      return smallest(def.options![0]!);
    case "nullable":
      return null;
    case "optional":
    case "default":
    case "prefault":
    case "undefined":
      return undefined;
    case "pipe":
      return smallest(def.in!);
    case "readonly":
    case "nonoptional":
    case "catch":
      return smallest(def.innerType!);
    default:
      return undefined;
  }
}
