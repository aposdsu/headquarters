import { DurableObject } from "cloudflare:workers";
import { Due } from "./due.ts";
import { runSteps } from "./steps.ts";
import { tables } from "./tables.ts";

export class ChapterMessages extends DurableObject<Env> {
  private readonly due: Due;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.due = new Due(ctx.storage, new Map());
    void ctx.blockConcurrencyWhile(async () => {
      runSteps(ctx.storage, [tables]);
      await this.due.recover();
    });
  }

  async alarm(): Promise<void> {
    await this.due.run();
  }
}
