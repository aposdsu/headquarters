import { Button } from "./button";
import { DialogContent } from "./dialog";

/** Takes a dialog's place when closing it would lose what was changed in it. */
export function DiscardChanges({
  onKeep,
  onDiscard,
}: {
  onKeep: () => void;
  onDiscard: () => void;
}) {
  return (
    <DialogContent
      title="Discard changes?"
      description="Your changes to this won't be saved."
      hideX
      footer={
        <>
          <Button onClick={onKeep}>Keep editing</Button>
          <Button variant="danger" onClick={onDiscard}>
            Discard
          </Button>
        </>
      }
    />
  );
}
