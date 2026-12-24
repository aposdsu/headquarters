import { connectLive } from "@/lib/messages/client";
import type { Connection } from "@/lib/messages/contract";
import { createModel } from "./model";

/**
 * Follows how many chats have something unread, on every page. It shares the
 * tab's one connection, and tells the service whether the tab is on screen and
 * whether it shows Messages.
 */
export function watchCount(me: string, tell: (count: number | null) => void) {
  const model = createModel();
  const connection: Connection = connectLive({
    me,
    onSignedOut: () => tell(null),
    onGone: () => tell(null),
  });
  let messages = false;
  let last: number | null = null;
  const stopWatching = model.subscribe(() => {
    if (model.state.unread === last) return;
    last = model.state.unread;
    tell(last);
  });
  const sayVisible = () =>
    connection.send({
      type: "visible",
      requestId: crypto.randomUUID(),
      visible: document.visibilityState === "visible",
      messages,
    });
  document.addEventListener("visibilitychange", sayVisible);
  model.start(connection);
  sayVisible();
  return {
    showing(now: boolean) {
      if (now === messages) return;
      messages = now;
      sayVisible();
    },
    stop() {
      document.removeEventListener("visibilitychange", sayVisible);
      stopWatching();
      model.stop();
    },
  };
}
