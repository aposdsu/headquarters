// Fake QStash for ticket #28's tests (and later tickets'). Not a test file.
// Matches the QStashClient interface the code must provide in
// server/jobs/qstash.ts:
//   publish({ url, body, delaySeconds?, deduplicationId? }): Promise<void>
//   verify(request: Request): Promise<boolean>   (must not consume `request`)
export type Published = {
  url: string;
  body: unknown;
  delaySeconds: number;
  deduplicationId?: string;
};

export const VALID_SIGNATURE = "fake-valid-signature";

export function createFakeQstash() {
  const published: Published[] = [];
  return {
    published,
    async publish(m: {
      url: string;
      body: unknown;
      delaySeconds?: number;
      deduplicationId?: string;
    }) {
      published.push({ delaySeconds: 0, ...m });
    },
    async verify(request: Request) {
      return request.headers.get("upstash-signature") === VALID_SIGNATURE;
    },
  };
}

/** A POST the way QStash would send it. `signed: false` leaves the signature off. */
export function qstashRequest(path: string, body: unknown = {}, signed = true) {
  return new Request(`https://hq.example.test${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(signed ? { "upstash-signature": VALID_SIGNATURE } : {}),
    },
    body: JSON.stringify(body),
  });
}
