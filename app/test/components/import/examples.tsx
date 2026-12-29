"use client";

import { FileUploadField } from "@/components/ui/file-upload-field";
import { StatusLabel } from "@/components/ui/status-label";
import { StepIndicator } from "@/components/ui/step-indicator";

// The step indicator at each step, the file field empty, with a file and
// with a problem, and the preview's result labels.

const noop = () => {};

export function ImportExamples() {
  return (
    <>
      <section data-testid="step-indicator" className="flex flex-col gap-4">
        {[1, 2, 3, 4].map((step) => (
          <StepIndicator key={step} step={step} steps={4} />
        ))}
      </section>
      <section data-testid="file-field-empty">
        <FileUploadField
          id="empty"
          label="Choose a file"
          hint="A CSV file with a column of names and, if you have them, a column of emails."
          accept=".csv"
          file={null}
          onChoose={noop}
          onRemove={noop}
        />
      </section>
      <section data-testid="file-field-chosen">
        <FileUploadField
          id="chosen"
          label="Choose a file"
          hint="A CSV file with a column of names and, if you have them, a column of emails."
          accept=".csv"
          file={{ name: "new-members.csv", detail: "CSV · 200 people" }}
          onChoose={noop}
          onRemove={noop}
        />
      </section>
      <section data-testid="file-field-error">
        <FileUploadField
          id="error"
          label="Choose a file"
          hint="A CSV file with a column of names and, if you have them, a column of emails."
          accept=".csv"
          file={null}
          error="The app can't use this kind of file. Choose a CSV."
          onChoose={noop}
          onRemove={noop}
        />
      </section>
      <section data-testid="import-results" className="flex flex-wrap gap-2">
        <StatusLabel variant="success">Ready</StatusLabel>
        <StatusLabel>No email</StatusLabel>
        <StatusLabel variant="danger">Bad email</StatusLabel>
        <StatusLabel variant="danger">Missing name</StatusLabel>
        <StatusLabel variant="danger">Duplicate</StatusLabel>
      </section>
    </>
  );
}
