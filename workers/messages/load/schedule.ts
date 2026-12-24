// Who sends each message of the evening, and to which chat: all of it worked
// out without a service.

export const MEMBERS = 150;
const SMALL_CHATS = 40;

/**
 * The members of each chat, as their places among everyone. The first chat has
 * everyone in it, and the small ones are from 2 to 12 people.
 */
export const CHATS: readonly (readonly number[])[] = [
  Array.from({ length: MEMBERS }, (_, i) => i),
  ...Array.from({ length: SMALL_CHATS }, (_, i) =>
    Array.from({ length: 2 + (i % 11) }, (_, j) => (i * 7 + j * 13) % MEMBERS),
  ),
];

/**
 * Each message's chat and sender, in the order they're sent: every second one
 * to everyone, the rest to the small chats. Whoever in the chat has been quiet
 * longest sends it, so nobody comes near the service's limit for one person.
 */
export function schedule(count: number): { chat: number; from: number }[] {
  const spoke = Array<number>(MEMBERS).fill(-1);
  return Array.from({ length: count }, (_, i) => {
    const chat = i % 2 === 0 ? 0 : 1 + (i % SMALL_CHATS);
    const from = CHATS[chat].reduce((best, one) =>
      spoke[one] < spoke[best] ? one : best,
    );
    spoke[from] = i;
    return { chat, from };
  });
}
