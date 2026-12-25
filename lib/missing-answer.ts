// What a required chapter field says when it's left empty. In lib, so the
// browser and the server say the same thing.

type Field = {
  name: string;
  kind: "short-text" | "paragraph" | "date" | "choice";
  key?: string | null;
};

/** "Major" reads "major", but "SDSU ID" keeps its capitals. */
function inSentence(name: string) {
  const first = name.split(/\s/)[0] ?? "";
  return /[A-Z]/.test(first.slice(1))
    ? name
    : name.charAt(0).toLowerCase() + name.slice(1);
}

export function missingAnswer(field: Field) {
  if (field.key === "birthday")
    return "Choose the month and day of your birthday.";
  const verb =
    field.kind === "choice" || field.kind === "date" ? "Choose" : "Enter";
  return `${verb} your ${inSentence(field.name)}.`;
}
