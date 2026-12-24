/** Timers that go by the service's clock, so moving it on sets them off. */
export class Timers {
  private readonly waiting = new Map<
    object,
    { at: number; run: () => void; timer?: NodeJS.Timeout }
  >();
  readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  after(ms: number, run: () => void): () => void {
    const key = {};
    this.waiting.set(key, { at: this.now() + ms, run });
    this.arm(key);
    return () => {
      clearTimeout(this.waiting.get(key)?.timer);
      this.waiting.delete(key);
    };
  }

  /** The clock was moved on: what has come up goes off, the first of it first. */
  moved(): void {
    const byTime = [...this.waiting].sort(([, a], [, b]) => a.at - b.at);
    for (const [key] of byTime) this.arm(key);
  }

  private arm(key: object): void {
    const one = this.waiting.get(key);
    if (!one) return;
    clearTimeout(one.timer);
    one.timer = setTimeout(
      () => {
        this.waiting.delete(key);
        one.run();
      },
      Math.max(0, one.at - this.now()),
    );
    // A wait of half an hour mustn't keep a finished run from ending.
    one.timer.unref();
  }
}
