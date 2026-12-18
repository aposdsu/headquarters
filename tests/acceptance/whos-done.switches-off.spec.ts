import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { needsDatabase } from "./shell-helpers";
import {
  arrangeTask,
  finish,
  makeAccountType,
  makeMember,
  makeTaskOfficer,
  tag,
} from "./whos-done-helpers";

// With every feature switch off (second server) the table answers not found for a task that exists, even to
// an officer who can open it with the switches on, and nothing of it comes back. The action refusing while
// only the tasks switch is off is in whos-done.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm a task that exists has no Who's done table while the tasks switch is off, and no member or Download CSV comes back", async ({
  context,
}) => {
  const t = tag();
  const type = await makeAccountType(`Task type ${t}`);
  const officer = await makeTaskOfficer(`Officer${t}`);
  const member = await makeMember({ lastName: `Adams${t}`, typeId: type.id });
  const id = await arrangeTask(officer, {
    title: `Sign the waiver ${t}`,
    typeId: type.id,
    dueIn: -3,
  });
  await finish(id, member);

  await signIn(context, officer.email);
  const response = await context.request.get(`/tasks/${id}/members`);
  expect(response.status()).toBe(404);
  const body = await response.text();
  expect(body).not.toContain(`Adams${t}`);
  expect(body).not.toContain("Download CSV");
  expect(body).not.toContain(`Sign the waiver ${t}`);
});
