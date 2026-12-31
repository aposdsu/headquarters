import { getDb } from "../../server/db/index.ts";
import {
  requirements,
  requirementTerms,
  taskAudiences,
  tasks,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { setSwitch, test } from "./feature-switches-page-helpers";
import { makeAccountType, makeMember, tag, THIS_TERM } from "./roster-helpers";
import { click, needsDatabase } from "./shell-helpers";

// The leaderboards' Task filter belongs to the tasks feature. It runs alone
// because it changes feature switch rows the whole chapter shares.

needsDatabase();

// Both sizes: the Filter panel is a popover on desktop and a sheet on phones.
test(
  "Confirm with the tasks switch off and leaderboards on, the Filter panel has no Task field and a task's address shows the requirement's board with no Task chip",
  { tag: "@both" },
  async ({ context, page }) => {
    await setSwitch("leaderboards", "everyone");
    await setSwitch("tasks", "off");
    const t = tag();
    const db = getDb();
    const type = await makeAccountType(`Off type ${t}`);
    const viewer = await makeMember({
      firstName: "Vic",
      lastName: `Viewer${t}`,
      signIn: true,
      typeId: type.id,
    });
    const name = `Board ${t}`;
    const [r] = await db
      .insert(requirements)
      .values({ name, color: "green", kind: "hours" })
      .returning({ id: requirements.id });
    await db
      .insert(requirementTerms)
      .values({ requirementId: r!.id, termId: THIS_TERM });
    const title = `Sign the waiver ${t}`;
    const [task] = await db
      .insert(tasks)
      .values({ title, termId: THIS_TERM, dueOn: "2026-11-20", how: "tick" })
      .returning({ id: tasks.id });
    await db
      .insert(taskAudiences)
      .values({ taskId: task!.id, accountTypeId: type.id });

    await signIn(context, viewer.email);
    await page.goto("/leaderboards");
    const main = page.getByRole("main");
    await expect(
      page.getByRole("heading", { name: /^Leaderboards/ }),
    ).toBeVisible();
    await click(main.getByRole("button", { name: /^Filter/ }));
    await expect(
      page.getByRole("combobox", { name: "PNM class", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Task", exact: true }),
    ).toHaveCount(0);

    await page.goto(`/leaderboards?task=${task!.id}`);
    await expect(
      page.getByRole("heading", { name: /^Leaderboards/ }),
    ).toBeVisible();
    await expect(
      main.getByRole("button", { name: new RegExp(`Task.*${title}`) }),
    ).toHaveCount(0);
    await expect(main).not.toContainText("Done on");
    await expect(main).not.toContainText("Not yet");
  },
);
