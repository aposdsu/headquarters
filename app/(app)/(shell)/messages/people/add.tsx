"use client";

import { useDeferredValue, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { useMessages, useModel } from "../context";
import {
  Chosen,
  PeopleList,
  Problem,
  samePeople,
  SameChat,
} from "../new-message";
import { DIDNT_SAVE } from "./use-change";

/** "Add people", for a group. */
export function AddPeople({ chatId }: { chatId: string }) {
  const { me, nav, people, service } = useMessages();
  const chats = useModel((state) => state.chats);
  const inChat = useModel((state) => state.rooms[chatId]?.people);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [typed, setTyped] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** The group HQ says has these people already. */
  const [existing, setExisting] = useState<string | null>(null);
  const search = useDeferredValue(typed.trim());

  const here = new Set(inChat?.map((p) => p.memberId));
  const others = [...here].filter((id) => id !== me);
  const known =
    chosen.length > 0 ? samePeople(chats, [...others, ...chosen]) : null;
  const sameId = known?.chatId ?? existing;
  const picked = chosen.flatMap((id) => people?.get(id) ?? []);

  const toggle = (id: string) => {
    setFailed(null);
    setExisting(null);
    setChosen((some) =>
      some.includes(id) ? some.filter((one) => one !== id) : [...some, id],
    );
  };
  async function add() {
    setFailed(null);
    setAdding(true);
    const answer = await service
      ?.addPeople(chatId, [...chosen])
      .catch(() => null);
    setAdding(false);
    if (answer?.existing) return setExisting(answer.existing);
    if (!answer?.ok) return setFailed(answer?.words ?? DIDNT_SAVE);
    nav.closeSheet();
    toast.success(
      picked.length === 1
        ? `Added ${picked[0]!.name}.`
        : `${chosen.length} people added.`,
    );
  }

  const count = chosen.length;
  return (
    <DialogContent
      title="Add people"
      changed={count > 0}
      bodyClassName="flex flex-col"
      className="md:max-h-[min(82dvh,calc(100dvh-var(--toast-room,0px)-8px))]"
      footer={
        <Button
          variant="primary"
          disabled={count === 0}
          busy={adding}
          onClick={() =>
            sameId ? nav.go({ chatId: sameId, about: false }) : void add()
          }
        >
          {sameId
            ? "Open that chat"
            : count === 0
              ? "Add people"
              : `Add ${count} ${count === 1 ? "person" : "people"}`}
        </Button>
      }
    >
      <Chosen people={picked} onRemove={toggle} />
      <p className={cn("mb-2 text-fg-muted", TYPE.small)}>
        They see messages from now on, not earlier ones.
      </p>
      {sameId && <SameChat chat={chats[sameId]} />}
      {failed && <Problem>{failed}</Problem>}
      <SearchField
        label="Search members"
        className="mb-2"
        autoComplete="off"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
      />
      <PeopleList
        me={me}
        search={search}
        chosen={chosen}
        starting={adding ? chosen : null}
        offSays={(id) => (here.has(id) ? "Already in the group" : null)}
        onChoose={toggle}
      />
    </DialogContent>
  );
}
