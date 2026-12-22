# HQ's data model: Data and API: #147 Form builder, #148 Sections and branching, #149 Reviewing submissions, #150 File questions (switch `form-builder`)

Part of [HQ's data model](../../../data-model.md).

#### #147 Form builder, #148 Sections and branching, #149 Reviewing submissions, #150 File questions (switch `form-builder`)

- **Tables read:** `tasks`, `task_audiences`, `position_holders`, `stored_files`.
- **Tables added:**
  - `tasks.how` check adds 'form'; `tasks.delete_uploads` text not null default 'after-approval' check in ('after-approval', 'when-task-closes'); `tasks.approver_member_id` → members set null (the one person told of new answers, chosen among those with approve-form-answers).
  - `task_form_sections` (#148): `id`; `task_id` → tasks cascade; `position` smallint; `title` text; `next_section_id` → task_form_sections set null (null: submit).
  - `task_questions`: `id`; `task_id` → tasks cascade; `section_id` → task_form_sections cascade, null; `position` smallint; `kind` check in ('short', 'paragraph', 'choice', 'checkboxes', 'dropdown', 'date', 'file'); `label` text not null; `required` boolean; `options` jsonb `{ help?, choices?: [{ label, goTo? }] }` (the question's help text, which has no column of its own, and its choices; `goTo` is the section a multiple choice or dropdown choice goes to, or `submit`).
  - `task_submissions`: primary key (`task_id` → tasks cascade, `member_id` → members cascade); `answers` jsonb not null (by question id: text, a "yyyy-mm-dd" date, the chosen option's label, or for checkboxes the list of ticked labels; a file answer keeps its stored file id and name, so the name stays after the file is deleted); `state` check in ('submitted', 'approved', 'sent-back'); `submitted_at`; `decided_by_member_id` → members set null; `decided_at`; `note` text.
  - Uploads are `stored_files` with kind task-upload, `belongs_to_type = 'task-submission'`, `belongs_to_id = '<taskId>:<memberId>'`.
- **Server functions** (`tasks.ts`):
  - `tasks.save-form({ taskId, sections, questions })` · create-tasks → replaces the form, also once members have answered: answers to a question that stays are kept by its id, and a removed question's answers go with it; refuses a branch to the same or an earlier section. The caller chooses each section's id. A form without sections sends none.
  - `tasks.submit-form({ taskId, answers })` · any-member, the task is for them, not approved, not closed → validates required questions on the path taken and keeps only its answers (the last answered question in a section that goes somewhere decides what comes next, else the section's `next_section_id`), upserts the one submission, deletes a replaced file, notifies the approver (kind form-to-approve).
  - `tasks.approve-submission({ taskId, memberId })` → `task_completions` row, state approved, deletes the member's uploads when `delete_uploads` is after-approval, notifies (kind form-approved). `tasks.send-back-submission({ taskId, memberId, note })` → state sent-back, notifies (kind form-sent-back). Both · approve-form-answers, whoever the named approver is; `decided_by_member_id` and `decided_at` record who decided.
  - `tasks.download-submissions({ taskId })` · download-csvs.
- **Jobs:** the daily sweep deletes task uploads of closed tasks set to 'when-task-closes'.
- **Queries:** `getTaskForm(db, access, taskId)`, `getOwnSubmission`, `listSubmissions(db, access, taskId)`; upload download links through `getDownloadLink` for the member and the approvers only.
- **Routes:** `/tasks/[id]/form` (builder), `/tasks/[id]/answer` (member), `/tasks/[id]/members` (submissions table and review).
