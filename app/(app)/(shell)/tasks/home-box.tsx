import Link from "next/link";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { reportBlockError } from "@/server/home-block-errors";
import { Box } from "../groups/parts";
import { TryAgain } from "../requirements/try-again";
import { ownTaskRows } from "./own-rows";
import { TaskItems } from "./task-list";

const SHOWN = 5;

/** Home's My tasks box: the open tasks, overdue first, the first few of them. */
export async function MyTasksBox() {
  let tasks: Awaited<ReturnType<typeof ownTaskRows>>;
  try {
    tasks = await ownTaskRows();
  } catch (error) {
    reportBlockError(error);
    // Only this box failed: the rest of Home still works.
    return (
      <Box title="My tasks">
        <li className="p-4">
          <Flash variant="danger" action={<TryAgain />}>
            Couldn&rsquo;t load your tasks.
          </Flash>
        </li>
      </Box>
    );
  }
  if (!tasks) return null;
  return (
    <Box
      title="My tasks"
      count={tasks.todo.length}
      aside={
        <Link href="/tasks" className={cn("text-link", TYPE.small)}>
          See all
        </Link>
      }
    >
      <TaskItems rows={tasks.todo.slice(0, SHOWN)} halfWidth />
    </Box>
  );
}
