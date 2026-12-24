import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent } from "@/components/ui/dialog";

/** "Turn on sending for Ryan Cooper?", inside a `Dialog`. */
export function TurnOnDialog({
  who,
  busy,
  onTurnOn,
  onCloseAutoFocus,
}: {
  who: { name: string; firstName: string };
  busy: boolean;
  onTurnOn: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <DialogContent
      title={`Turn on sending for ${who.name}?`}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={busy}>Cancel</Button>
          </DialogClose>
          <Button variant="primary" busy={busy} onClick={onTurnOn}>
            {busy ? "Turning on…" : "Turn on sending"}
          </Button>
        </>
      }
    >
      <p>{`${who.firstName} can write messages again right away.`}</p>
    </DialogContent>
  );
}
