// Tasks officers set for members, and members ticking them off. Only people
// with "Create tasks" make, change or delete them; a member ticks off their
// own, until the task closes. A transition's task belongs to its position, so
// it's changed only through the transition's own actions.

export { createTask, updateTask, deleteTask } from "./tasks/manage-tasks.ts";
export {
  type NotTickable,
  whyNotTickable,
  tickTaskDone,
  markTaskDone,
  markTaskNotDone,
} from "./tasks/tick-tasks.ts";
export { downloadWhosDone } from "./tasks/whos-done-download.ts";
export {
  countAudience,
  viewOwnTasks,
  viewManagedTasks,
  describeAudienceChange,
} from "./tasks/view-tasks.ts";
export { describeFormChange, saveForm } from "./tasks/save-form.ts";
export {
  startTaskUpload,
  discardTaskUpload,
} from "./tasks/task-form-uploads.ts";
export { submitForm } from "./tasks/submit-form.ts";
export {
  approveSubmission,
  sendBackSubmission,
  reopenSubmission,
  downloadSubmissions,
} from "./tasks/review-submissions.ts";
