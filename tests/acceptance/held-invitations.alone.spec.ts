import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { test } from "./sending-account-helpers";
import {
  INVITATIONS,
  makeInviter,
  makeMember,
  openInvitations,
  showOnly,
  tag,
} from "./invitations-helpers";
import {
  csv,
  csvFile,
  main,
  openImport,
  previewRow,
  queuedKindsFor,
  toPreview,
  memberWithName,
  next,
} from "./people-import-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

// Invitations an import makes are held ("Not invited yet") until an officer
// sends them: the import says nobody is invited, Done opens the Invitations
// tab on those held rows, and Send all invitations asks first and then queues
// the emails. It runs alone because the "Send N invitations" button counts
// every held invitation in the database.

needsDatabase();
test.use({ everyTestNeedsEmail: true });

const HELD = /Not invited yet/;
const heldRow = (page: import("@playwright/test").Page, name: string) =>
  main(page)
    .getByRole("row")
    .or(main(page).getByRole("listitem"))
    .filter({ hasText: name })
    .filter({ hasText: HELD })
    .first();

test(
  "Confirm an import says nobody is invited, Done opens Invitations on Not invited yet with a Send invitation button per row and a Send N invitations button, and sending asks first, then queues the emails",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const officer = await makeInviter(`Holder${t}`);
    const ana = { name: `Ana Held${t}`, email: `ana-${t}@example.test` };
    const nia = { name: `Nia Held${t}`, email: "" };

    await signIn(context, officer.email);
    await openImport(page);
    await toPreview(
      page,
      csvFile(
        csv([
          ["Name", "Email"],
          [ana.name, ana.email],
          [nia.name, nia.email],
        ]),
      ),
    );
    await expect(
      page.getByText(
        "Imported people aren't invited yet. Send their invitations from Membership › Invitations.",
      ),
    ).toBeVisible();
    await expect(
      previewRow(page, ana.name).getByText("Ready", { exact: true }),
    ).toBeVisible();
    await shot(page, testInfo, "held-preview");

    await next(page, "Import 2 people");
    await expect(page.getByText("2 people imported")).toBeVisible();
    await expect(
      page.getByText(
        "They aren't invited yet. Send their invitations from Membership › Invitations.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "held-done");

    const [made] = await memberWithName(ana.name.split(" ")[0]!, `Held${t}`);
    expect(await queuedKindsFor(made!.id)).toEqual([]);

    await click(
      page
        .getByRole("button", { name: "See invitations" })
        .or(page.getByRole("link", { name: "See invitations" }))
        .first(),
    );
    await expect(page).toHaveURL(new RegExp(`${INVITATIONS}\\?show=held$`));
    const show = page.getByRole("combobox", { name: /^Show/ });
    await expect(show).toContainText("Not invited yet");

    await expect(heldRow(page, ana.name)).toBeVisible();
    await expect(
      heldRow(page, ana.name).getByRole("button", { name: "Send invitation" }),
    ).toBeVisible();
    // Someone with no email stays "No email" with "Add email", not "Not invited yet".
    const niaRow = main(page)
      .getByRole("row")
      .or(main(page).getByRole("listitem"))
      .filter({ hasText: nia.name })
      .first();
    await expect(niaRow).toContainText("No email");
    await expect(
      niaRow.getByRole("button", { name: "Add email" }),
    ).toBeVisible();
    await expect(
      niaRow.getByRole("button", { name: "Send invitation" }),
    ).toHaveCount(0);
    await shot(page, testInfo, "held-list");

    // Send all: asks first.
    const sendAll = main(page).getByRole("button", {
      name: /^Send \d+ invitations?$/,
    });
    await expect(sendAll).toBeVisible();
    await click(sendAll);
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: /^Send \d+ invitations?\?$/ }),
    ).toBeVisible();
    await expect(
      dialog.getByText(/\b\d+ more (has|have) no email/),
    ).toBeVisible();
    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
    expect(await queuedKindsFor(made!.id)).toEqual([]);

    await click(sendAll);
    await click(
      page
        .getByRole("dialog")
        .getByRole("button", { name: /^Send \d+ invitations?$/ }),
    );
    await expect(
      page.getByText(
        /^Sending \d+ invitations?\. They go out over the next few minutes\.$/,
      ),
    ).toBeVisible();
    expect(await queuedKindsFor(made!.id)).toEqual(["invite-email-batch"]);
    await shot(page, testInfo, "held-sent");
  },
);

test(
  "Confirm Send invitation on one held row sends just that person, and the send-all button is absent for someone who can't import",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const officer = await makeInviter(`Holder${t}`);
    const ana = {
      name: `Ana Single${t}`,
      email: `ana-single-${t}@example.test`,
    };

    await signIn(context, officer.email);
    await openImport(page);
    await toPreview(
      page,
      csvFile(
        csv([
          ["Name", "Email"],
          [ana.name, ana.email],
        ]),
      ),
    );
    await next(page, "Import 1 person");
    await expect(page.getByText("1 person imported")).toBeVisible();

    await openInvitations(page);
    await showOnly(page, /^Not invited yet/);
    await click(
      heldRow(page, ana.name).getByRole("button", { name: "Send invitation" }),
    );
    await expect(
      page.getByText(`Invitation sent to ${ana.email}.`),
    ).toBeVisible();
    await expect(heldRow(page, ana.name)).toHaveCount(0);
    await shot(page, testInfo, "held-one-sent");

    // Someone who can't import never sees Send all.
    const plain = await makeMember({ lastName: `Plain${t}`, signIn: true });
    await context.clearCookies();
    await signIn(context, plain.email);
    await page.goto(INVITATIONS);
    await expect(
      main(page).getByRole("button", { name: /^Send \d+ invitations?$/ }),
    ).toHaveCount(0);
  },
);
