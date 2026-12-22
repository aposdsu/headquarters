# Form review

- Reviewing submissions (`acceptance/form-review*`): tests send answers with `submitForm` and decide them with `approveSubmission`, `sendBackSubmission` and `reopenSubmission`, never by writing a submission's state, so the completion and notifications always match it.
- Who approved shows as a label "Approved" with "by <name>" as separate text, so check them separately, and check a name as a viewer other than the approver, who reads "by you".
