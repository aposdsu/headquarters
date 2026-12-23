import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { isOn } from "../features/check.ts";
import { FEATURES, type Feature } from "../features/list.ts";
import { ALWAYS_SHOWN, arrangeablePage, movePage } from "../menu.ts";
import { lockMenuSettings, saveMenuSettings } from "../menu-settings.ts";
import { loadAccess } from "../permissions/check.ts";
import { defineAction, InvalidInput, NotFound, type Actor } from "./define.ts";

// Chapter settings › Menu: what everyone's menu holds and in what
// order. Pages move and hide only within their group; the Admin group isn't
// here. Each change saves on its own, under "Change the menu".

const PERMISSION = "change-the-menu";
const FEATURE = "chapter-setup";

const href = z
  .string()
  .trim()
  .max(200)
  .refine(
    (h) => arrangeablePage(h) !== null,
    "That page isn't in the menu's groups.",
  );
const direction = z.enum(["up", "down"]);

const linkFields = {
  name: z
    .string()
    .trim()
    // Only the too-long message has approved wording; the rest is placeholder copy.
    .min(1, "Enter the link's name.")
    .max(30, "Keep the name to 30 characters or fewer."),
  url: z
    .string()
    .trim()
    .max(2000, "Enter an address that starts with https:// or http://.")
    .pipe(
      z.url({
        protocol: /^https?$/,
        error: "Enter an address that starts with https:// or http://.",
      }),
    ),
};

/** The features on for the actor, for which pages the Menu settings list. */
async function featuresOn(
  tx: Database,
  actor: Actor,
): Promise<(f: Feature) => boolean> {
  const access = await loadAccess(tx, actor.memberId);
  const on = new Set<Feature>();
  for (const { name } of FEATURES) {
    if (await isOn(tx, name, access)) on.add(name);
  }
  return (f) => on.has(f);
}

const pageAudit = (summary: string, page: string) => ({
  summary,
  recordType: "menu-page",
  recordId: page,
  recordName: arrangeablePage(page)!.label,
});

/** Shows or hides a page in everyone's menu. */
export const setMenuPageShown = defineAction({
  name: "menu.show-page",
  input: z
    .object({ href, shown: z.boolean() })
    .refine((i) => i.shown || !ALWAYS_SHOWN.has(i.href), {
      path: ["href"],
      message: "This page is always shown.",
    }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const settings = await lockMenuSettings(tx);
    const hidden = settings.hidden.filter((h) => h !== input.href);
    if (!input.shown) hidden.push(input.href);
    await saveMenuSettings(tx, { ...settings, hidden });
    return input.href;
  },
  audit: (input, page) =>
    pageAudit(
      input.shown ? "Showed a page in the menu" : "Hid a page from the menu",
      page,
    ),
});

/** Moves a page one place up or down within its group. */
export const moveMenuPage = defineAction({
  name: "menu.move-page",
  input: z.object({ href, direction }).refine((i) => i.href !== "/", {
    path: ["href"],
    message: "Home is always first.",
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const settings = await lockMenuSettings(tx);
    const order = movePage(
      settings,
      input.href,
      input.direction,
      await featuresOn(tx, actor),
    );
    if (!order) {
      throw new InvalidInput(
        "direction",
        `It's already ${input.direction === "up" ? "first" : "last"} in its group.`,
      );
    }
    await saveMenuSettings(tx, { ...settings, order });
    return input.href;
  },
  audit: (_input, page) => pageAudit("Moved a page in the menu", page),
});

const linkAudit = (summary: string, link: { id: string; name: string }) => ({
  summary,
  recordType: "menu-link",
  recordId: link.id,
  recordName: link.name,
});

/**
 * Adds a link to everyone's menu, under Links. The form sends a new id each
 * time it opens, so sending it twice adds one link.
 */
export const addMenuLink = defineAction({
  name: "menu.add-link",
  input: z.object({ id: z.uuid().optional(), ...linkFields }),
  permission: PERMISSION,
  feature: FEATURE,
  once: (input) => input,
  run: async ({ tx, input }) => {
    const settings = await lockMenuSettings(tx);
    const id = input.id ?? randomUUID();
    const link = { id, name: input.name, url: input.url };
    const already = settings.links.find((l) => l.id === id);
    if (already) return { ...already, added: false };
    await saveMenuSettings(tx, {
      ...settings,
      links: [...settings.links, link],
    });
    return { ...link, added: true };
  },
  audit: (_input, link) =>
    link.added ? linkAudit("Added a link to the menu", link) : null,
});

export const editMenuLink = defineAction({
  name: "menu.edit-link",
  input: z.object({ id: z.uuid(), ...linkFields }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const settings = await lockMenuSettings(tx);
    if (!settings.links.some((l) => l.id === input.id)) {
      throw new NotFound("That link");
    }
    const link = { id: input.id, name: input.name, url: input.url };
    await saveMenuSettings(tx, {
      ...settings,
      links: settings.links.map((l) => (l.id === link.id ? link : l)),
    });
    return link;
  },
  audit: (_input, link) => linkAudit("Changed a link in the menu", link),
});

export const moveMenuLink = defineAction({
  name: "menu.move-link",
  input: z.object({ id: z.uuid(), direction }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const settings = await lockMenuSettings(tx);
    const links = [...settings.links];
    const from = links.findIndex((l) => l.id === input.id);
    if (from === -1) throw new NotFound("That link");
    const to = from + (input.direction === "up" ? -1 : 1);
    if (to < 0 || to >= links.length) {
      throw new InvalidInput(
        "direction",
        `It's already ${input.direction === "up" ? "first" : "last"}.`,
      );
    }
    [links[from], links[to]] = [links[to], links[from]];
    await saveMenuSettings(tx, { ...settings, links });
    return links[to];
  },
  audit: (_input, link) => linkAudit("Moved a link in the menu", link),
});

export const removeMenuLink = defineAction({
  name: "menu.remove-link",
  input: z.object({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const settings = await lockMenuSettings(tx);
    const link = settings.links.find((l) => l.id === input.id);
    if (!link) throw new NotFound("That link");
    await saveMenuSettings(tx, {
      ...settings,
      links: settings.links.filter((l) => l.id !== input.id),
    });
    return link;
  },
  audit: (_input, link) => linkAudit("Removed a link from the menu", link),
});
