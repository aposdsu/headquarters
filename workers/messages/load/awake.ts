// Cloudflare puts an object to sleep after 10 idle seconds, which forgets what
// it was counting in memory, and looks the same as a restart.

const EVERY = 3_000;

/** Does the work, asking the object something often enough that it stays up. */
export async function keptAwake<T>(
  ask: () => Promise<unknown>,
  work: () => Promise<T>,
): Promise<T> {
  // One that fails says nothing: whatever is wrong shows in the next reading.
  const asking = setInterval(() => void ask().catch(() => {}), EVERY);
  try {
    return await work();
  } finally {
    clearInterval(asking);
  }
}
