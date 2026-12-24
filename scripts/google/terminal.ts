import { createInterface } from "node:readline";
import { Writable, type Readable } from "node:stream";

// Asking the person at the terminal. Each question opens and closes its own
// reader, so between them Ctrl+C reaches the command itself.

/** It ended, and the person has been told why. */
export class Stopped extends Error {}

export const say = (line = "") => console.log(line);

type Streams = { input: Readable; output: Writable };

/** Exported for its test: a secret must never reach the screen. */
export function question(
  words: string,
  isHidden: boolean,
  { input, output }: Streams = {
    input: process.stdin,
    output: process.stdout,
  },
): Promise<string> {
  output.write(words);
  const reader = createInterface({
    input,
    // The reader repeats what's typed here, unless it's a secret.
    output: new Writable({
      write(chunk: Buffer, _, done) {
        if (!isHidden) output.write(chunk);
        done();
      },
    }),
    terminal: true,
    historySize: 0,
    prompt: "",
  });
  return new Promise<string>((resolve, reject) => {
    reader.once("line", (typed) => {
      resolve(typed.trim());
      reader.close();
    });
    // Ctrl+C, or the window's end.
    reader.once("SIGINT", () => reader.close());
    reader.once("close", () => reject(new Stopped()));
  }).finally(() => {
    if (isHidden) output.write("\n");
  });
}

export const ask = (words: string) => question(words, false);
/** What's typed or pasted doesn't show. */
export const askSecret = (words: string) => question(words, true);

export async function askUntil(
  asking: (words: string) => Promise<string>,
  words: string,
  isRight: (answer: string) => boolean,
  otherwise: string,
): Promise<string> {
  for (;;) {
    const answer = await asking(words);
    if (isRight(answer)) return answer;
    say(otherwise);
  }
}

export const saidYes = async (words: string) =>
  /^y(es)?$/i.test(await ask(words));
