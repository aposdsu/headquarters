import type { Area, Line } from "../line.ts";
import type { World } from "../world.ts";

// Tasks are for the people their audience names: here the first group.

const tick = "80000000-0000-4000-8000-000000000001";
const form = "80000000-0000-4000-8000-000000000002";
const dues = "80000000-0000-4000-8000-000000000003";
const question = "80000000-0000-4000-8000-000000000004";
const upload = "80000000-0000-4000-8000-000000000005";
const tasks = async (w: World) => {
  const task = { title: "A task", termId: w.term, dueOn: "2027-03-20" };
  await w.db.insert(w.tables.tasks).values([
    { ...task, id: tick },
    {
      ...task,
      id: form,
      how: "form",
      approverMemberId: w.only["approve-form-answers"],
    },
    { ...task, id: dues, how: "dues", duesTermId: w.term },
  ]);
  await w.db
    .insert(w.tables.taskAudiences)
    .values([tick, form, dues].map((taskId) => ({ taskId, groupId: w.group })));
  await w.db.insert(w.tables.taskQuestions).values({
    id: question,
    taskId: form,
    position: 0,
    kind: "file",
    label: "A file",
  });
};
const forWhom = (input: Line["input"], rest: Partial<Line> = {}): Line => ({
  who: "whoever the task is for",
  given: tasks,
  input,
  allowed: ["inGroup"],
  refused: ["plain", "inOtherGroup", "admin"],
  ...rest,
});
const changed = {
  title: "A task",
  dueOn: "2027-03-20",
};

export default {
  "tasks.markTaskDone": forWhom(() => ({ id: tick })),
  "tasks.markTaskNotDone": forWhom(() => ({ id: tick })),
  "tasks.submitForm": forWhom(() => ({ taskId: form, answers: {} })),
  "tasks.startTaskUpload": forWhom(() => ({
    taskId: form,
    contentType: "image/webp",
    size: 1,
  })),
  "tasks.discardTaskUpload": {
    who: "the member who uploaded it",
    given: (w) =>
      w.db.insert(w.tables.storedFiles).values({
        id: upload,
        key: "task-upload/made-up",
        bucket: "hq-test-private",
        kind: "task-upload",
        size: 1,
        contentType: "image/webp",
        uploadedBy: w.people.inGroup,
        belongsToType: "task-submission",
        belongsToId: `${form}:${w.people.inGroup}`,
      }),
    input: () => ({ fileId: upload }),
    allowed: ["inGroup"],
    refused: ["plain", "admin"],
  },
  "tasks.viewOwnTasks": { who: "everyone" },
  "tasks.viewManagedTasks": {
    who: "Create tasks, and Approve form answers",
    input: (w) => ({ termId: w.term }),
    allowed: ["only:create-tasks", "only:approve-form-answers", "admin"],
    refused: ["plain", "only:set-requirements"],
  },
  "tasks.updateTask": {
    who: "but not a dues task, which HQ makes",
    given: tasks,
    input: (w) => ({
      id: tick,
      ...changed,
      termId: w.term,
      audience: { groupIds: [w.group] },
    }),
    allowed: ["only:create-tasks", "admin"],
    refused: [
      "plain",
      {
        as: "only:create-tasks",
        input: (w) => ({
          id: dues,
          ...changed,
          termId: w.term,
          audience: { groupIds: [w.group] },
        }),
      },
    ],
  },
  "tasks.deleteTask": {
    who: "but not a dues task, which HQ makes",
    given: tasks,
    input: () => ({ id: tick }),
    allowed: ["only:create-tasks", "admin"],
    refused: [
      "plain",
      { as: "only:create-tasks", input: () => ({ id: dues }) },
    ],
  },
  "tasks.downloadWhosDone": {
    who: "with Create tasks too",
    given: tasks,
    input: () => ({ taskId: tick }),
    allowed: ["all-but:manage-the-ledger", "admin"],
    refused: ["plain", "only:download-csvs", "all-but:create-tasks"],
  },
  "tasks.downloadSubmissions": {
    who: "Approve form answers, with Download CSVs or as the form's own approver",
    given: tasks,
    input: () => ({ taskId: form }),
    allowed: [
      "only:approve-form-answers",
      "all-but:manage-the-ledger",
      "admin",
    ],
    refused: [
      "plain",
      "only:download-csvs",
      // Someone else is this form's approver.
      "all-but:download-csvs",
    ],
  },
  "GET /tasks/[id]/files/[fileId]": {
    who: "the member who sent the file, and whoever approves the form's answers",
    given: async (w) => {
      await tasks(w);
      await w.db.insert(w.tables.storedFiles).values({
        id: upload,
        key: "task-upload/made-up",
        bucket: "hq-test-private",
        kind: "task-upload",
        size: 1,
        contentType: "image/webp",
        uploadedBy: w.people.inGroup,
        confirmedAt: w.hours(-1),
        belongsToType: "task-submission",
        belongsToId: `${form}:${w.people.inGroup}`,
      });
      await w.db.insert(w.tables.taskSubmissions).values({
        taskId: form,
        memberId: w.people.inGroup,
        answers: { [question]: { fileId: upload, name: "A file" } },
      });
    },
    input: () => ({ params: { id: form, fileId: upload } }),
    allowed: ["inGroup", "only:approve-form-answers", "admin"],
    refused: [
      "plain",
      "inOtherGroup",
      "all-but:approve-form-answers",
      {
        as: "inGroup",
        input: () => ({ params: { id: tick, fileId: upload } }),
      },
    ],
  },
} satisfies Area;
