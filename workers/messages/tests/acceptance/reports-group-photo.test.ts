// Reporting a group copies the photo HQ lists in the report. HQ says which
// photo that is, because only HQ knows when it was set: someone who has since
// left still reports the photo they were shown, and no other photo is ever
// copied.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callPath, readAnswer } from "../../../../lib/messages/contract.ts";
import { connect, person, signed, uuid, type Person } from "./service.ts";
import {
  begin,
  chatOf,
  end,
  newChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
} from "./helpers.ts";
import {
  days,
  expectShows,
  keyOf,
  keys,
  photo,
  upload,
  type Upload,
} from "./uploading.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

const [ana, ben, me] = [
  person("Made Up Ana"),
  person("Made Up Ben"),
  person("Made Up Reporter"),
];

type Seats = { reporterIn: boolean };

/** HQ's state: Ana and Ben, and the reporter in the chat or gone from it. */
const state = (
  version: number,
  photoId: string | null,
  { reporterIn }: Seats,
) =>
  chatOf(
    [
      seat(ana),
      seat(ben),
      seat(
        me,
        reporterIn
          ? {}
          : {
              inChat: false,
              leftHow: "left",
              periods: [{ from: 1_000, until: Date.now() }],
            },
      ),
    ],
    { version, photo: photoId },
  );

/** A group with the photo uploaded and named by HQ, the reporter in it. */
async function groupWithPhoto() {
  const chatId = await newChat([ana, ben, me]);
  const a = await connect(ana);
  const shown = photo();
  // A group is only known of once someone has written in it.
  await say(a, chatId, "Something was written");
  await upload(a, chatId, [shown], { chatPhoto: true });
  tick();
  await putChat(chatId, state(2, shown.id, { reporterIn: true }));
  return { chatId, a, shown };
}

/** A signed call that has to be answered, and its answer. */
async function answered(path: string, body: unknown): Promise<unknown> {
  const response = await signed("POST", path, body);
  const text = await response.text();
  expect(response.status, `${path}: ${text}`).toBe(200);
  return JSON.parse(text);
}

function reportGroup(
  chatId: string,
  reporter: Person,
  photoId: string | null,
  reportId = uuid(),
) {
  return answered(callPath("report", chatId), {
    reportId,
    messageId: null,
    reporterId: reporter.memberId,
    photoId,
  }).then((answer) => {
    expect(answer).toEqual({ found: true, messages: [] });
    return reportId;
  });
}

type Links = {
  files: {
    id: string;
    addresses: { full: string; small: string | null } | null;
  }[];
};

async function linksOf(reportId: string, fileId: string) {
  const answer = await answered(callPath("report-links", reportId), {
    fileIds: [fileId],
  });
  expect(readAnswer("report-links", JSON.stringify(answer)).ok).toBe(true);
  return (answer as Links).files.find((f) => f.id === fileId)!.addresses;
}

async function expectCopyOf(reportId: string, one: Upload) {
  const addresses = await linksOf(reportId, one.id);
  expect(addresses, "an address for the report's copy").not.toBeNull();
  expect(keyOf(addresses!.full)).toBe(`r/${reportId}/${one.id}`);
  await expectShows(addresses!.full, one.bytes);
  if (one.small) await expectShows(addresses!.small!, one.small);
  return addresses!;
}

describe("A reported group's photo", () => {
  it("Confirm a group report by someone still in it copies the photo HQ names, gives it an address, and keeps it after the group's photo is changed and the old one erased", async () => {
    const { chatId, shown } = await groupWithPhoto();

    const reportId = await reportGroup(chatId, me, shown.id);
    await expectCopyOf(reportId, shown);

    tick();
    await putChat(chatId, state(3, null, { reporterIn: true }));
    await days(16);
    const left = await keys();
    expect(left, "the group's own photo is erased").toEqual(
      left.filter((key) => key.startsWith(`r/${reportId}/`)),
    );
    expect(left).toContain(`r/${reportId}/${shown.id}`);
    await expectCopyOf(reportId, shown);
  });

  it("Confirm someone who has left a group gets the photo HQ names copied, as it was set before they went", async () => {
    const { chatId, shown } = await groupWithPhoto();
    tick();
    await putChat(chatId, state(3, shown.id, { reporterIn: false }));

    const reportId = await reportGroup(chatId, me, shown.id);

    await expectCopyOf(reportId, shown);
  });

  it("Confirm a photo being replaced but not yet erased is copied when HQ names it", async () => {
    const { chatId, a, shown: first } = await groupWithPhoto();
    const second = photo();
    await upload(a, chatId, [second], { chatPhoto: true });
    tick();
    await putChat(chatId, state(3, second.id, { reporterIn: false }));
    await days(2);

    const reportId = await reportGroup(chatId, me, first.id);

    await expectCopyOf(reportId, first);
  });

  it("Confirm a group report with no photo named copies nothing, though the group has one", async () => {
    const { chatId, shown } = await groupWithPhoto();
    const before = await keys();

    const reportId = await reportGroup(chatId, me, null);

    expect(await linksOf(reportId, shown.id)).toBeNull();
    expect(await keys()).toEqual(before);
  });

  it("Confirm a photo that isn't this group's is never copied into its report", async () => {
    const { chatId, shown } = await groupWithPhoto();
    const elsewhere = await groupWithPhoto();
    const before = await keys();

    const other = await reportGroup(chatId, me, elsewhere.shown.id);
    const nobody = await reportGroup(chatId, me, uuid());

    expect(await linksOf(other, elsewhere.shown.id)).toBeNull();
    expect(await linksOf(nobody, shown.id)).toBeNull();
    expect(await keys()).toEqual(before);
  });

  it("Confirm someone who can't see the group gets no copy of its photo", async () => {
    const { chatId, shown } = await groupWithPhoto();
    const stranger = person("Made Up Stranger");
    await newChat([stranger]);
    const before = await keys();

    const response = await signed("POST", callPath("report", chatId), {
      reportId: uuid(),
      messageId: null,
      reporterId: stranger.memberId,
      photoId: shown.id,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ found: false, messages: [] });
    expect(await keys()).toEqual(before);
  });

  it("Confirm an erased photo isn't copied when HQ names it long after it was replaced", async () => {
    const { chatId, a, shown: first } = await groupWithPhoto();
    const second = photo();
    await upload(a, chatId, [second], { chatPhoto: true });
    tick();
    await putChat(chatId, state(3, second.id, { reporterIn: true }));
    await days(16);

    const reportId = await reportGroup(chatId, me, first.id);

    expect(await linksOf(reportId, first.id)).toBeNull();
  });
});
