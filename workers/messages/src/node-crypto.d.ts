// The two things the service uses of Node's crypto. All of Node's types would
// also change what `setTimeout` and `Buffer` are in the rest of it.
declare module "node:crypto" {
  export function hkdfSync(
    digest: "sha256",
    secret: string,
    salt: string,
    info: string,
    bytes: number,
  ): ArrayBuffer;
  export function createHmac(
    digest: "sha256",
    key: Uint8Array,
  ): {
    update(text: string): { digest(as: "base64url"): string };
  };
}
